/**
 * PDF → Markdown via pdf.js. Text is rebuilt from glyph positions; pages with
 * no text layer are OCR'd locally. `[page N]` markers are kept for citations.
 */
import { getPdfjs, ocrImage, renderToCanvas } from './engines.js';
import { ConverterError, cleanMd, mdTable } from './util.js';
import { cleanOcrText } from './image.js';
import type { ConverterContext, ConverterResult } from './types.js';

const MAX_PAGES = 400;
const MIN_TEXT_FOR_OCR = 30; // chars on a page below this → treat as scanned

export async function convert(file: File, ctx: ConverterContext): Promise<ConverterResult> {
  const pdfjs = await getPdfjs();
  const buf = await file.arrayBuffer();

  let doc;
  try {
    doc = await pdfjs.getDocument({
      data: new Uint8Array(buf),
      isEvalSupported: false,
      useSystemFonts: true,
    }).promise;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    const name = err instanceof Error ? err.name : '';
    if (name === 'PasswordException' || /password/i.test(message)) {
      throw new ConverterError('This PDF is password-protected.', {
        hint: 'Open it in a PDF viewer, save an unprotected copy, and upload that instead.',
      });
    }
    if (/Invalid PDF/i.test(message)) {
      throw new ConverterError('This file is not a valid PDF.');
    }
    throw err;
  }

  const warnings: string[] = [];
  const meta = await doc.getMetadata().catch(() => null);
  const title = meta && meta.info && meta.info.Title ? String(meta.info.Title).trim() : '';

  const total = Math.min(doc.numPages, MAX_PAGES);
  if (doc.numPages > MAX_PAGES) {
    warnings.push(`PDF has ${doc.numPages} pages; the first ${MAX_PAGES} were processed.`);
  }

  const out: string[] = [];
  let ocrPages = 0;

  for (let i = 1; i <= total; i++) {
    ctx.onProgress?.((i - 1) / total, `Page ${i} of ${total}`);
    const page = await doc.getPage(i);
    const content = await page.getTextContent();
    let text = buildPageText(content.items);

    if (text.replace(/\s/g, '').length < MIN_TEXT_FOR_OCR) {
      // Scanned or fully graphical page → local OCR.
      if (ctx.settings.ocrEnabled) {
        try {
          const canvas = await renderToCanvas(page, 2);
          const { text: ocrText, confidence, words } = await ocrImage(canvas);
          const cleanedOcr = cleanOcrText(ocrText, words);
          if (cleanedOcr.replace(/\s/g, '').length > text.replace(/\s/g, '').length) {
            text = cleanedOcr;
            ocrPages++;
            out.push(`**[page ${i}]** *(scanned page — OCR, confidence ${Math.round(confidence)}%)*`);
          }
        } catch (err: unknown) {
          warnings.push(`Page ${i}: OCR failed (${err instanceof Error ? err.message : String(err)}).`);
        }
      } else if (!text.replace(/\s/g, '').length) {
        warnings.push(
          `Page ${i} has no extractable text (likely a scanned image) and OCR is disabled in settings.`
        );
      }
    } else {
      out.push(`**[page ${i}]**`);
    }
    if (text.trim()) out.push(cleanTextBlock(text));
  }

  await doc.destroy();

  const markdown = (title ? `**Title:** ${title}\n\n` : '') + out.join('\n\n');
  if (ocrPages) warnings.push(`${ocrPages} scanned page(s) were read via local OCR.`);
  if (!markdown.trim()) {
    throw new ConverterError('No text could be extracted from this PDF.', {
      hint: 'It may be a pure image scan. Enable OCR in the extension settings and try again.',
    });
  }
  return {
    markdown: cleanMd(markdown),
    warnings,
    meta: { kind: 'pdf', pages: doc.numPages, ocrPages },
  };
}

/** Rebuild lines/paragraphs from positioned glyph runs. */
function buildPageText(items: Array<{ str?: unknown; transform?: unknown; width?: unknown }>) {
  if (!items.length) return '';
  const lines: Array<{ y: number; x: number; parts: Array<{ x: number; str: string; w: number; h: number }> }> = [];
  let current: { y: number; x: number; parts: Array<{ x: number; str: string; w: number; h: number }> } | null = null;

  for (const it of items) {
    if (typeof it.str !== 'string' || !Array.isArray(it.transform)) continue;
    const nums = it.transform.map(Number);
    if (nums.some((n) => !Number.isFinite(n)) || nums.length < 6) continue;
    const x = nums[4];
    const y = nums[5];
    const h = Math.abs(nums[3]) || 10;
    const w = typeof it.width === 'number' && Number.isFinite(it.width) ? it.width : 0;

    if (!current || Math.abs(current.y - y) > Math.max(2, h * 0.5)) {
      if (current) lines.push(current);
      current = { y, x: x, parts: [{ x, str: it.str, w, h }] };
    } else {
      current.parts.push({ x, str: it.str, w, h });
    }
  }
  if (current) lines.push(current);

  // pdf.js y-axis is bottom-up → sort top-down.
  lines.sort((a, b) => b.y - a.y);

  const lineCells = lines.map((line) => {
    line.parts.sort((a, b) => a.x - b.x);
    const cells: string[] = [];
    const starts: number[] = [];
    let cell = '';
    let cellStart = line.x;
    let prevEnd: number | null = null;
    for (const p of line.parts) {
      if (prevEnd !== null) {
        const gap = p.x - prevEnd;
        if (gap > Math.max(20, p.h * 1.35) && cell.trim()) {
          cells.push(cell.trim());
          starts.push(cellStart);
          cell = '';
          cellStart = p.x;
        } else if (gap > Math.max(1.2, p.h * 0.22) && !/\s$/.test(cell) && !/^\s/.test(p.str)) {
          cell += ' ';
        }
      }
      cell += p.str;
      prevEnd = p.x + p.w;
    }
    if (cell.trim()) {
      cells.push(cell.trim());
      starts.push(cellStart);
    }
    return { cells, starts };
  });

  // Repeated, aligned gaps are a strong signal for a table/form. Require at
  // least three rows with consistent columns so prose spacing is not promoted.
  const tableAt = new Map<number, { end: number; markdown: string }>();
  for (let start = 0; start < lineCells.length;) {
    const row = lineCells[start];
    const cells = row.cells;
    if (cells.length < 2 || cells.length > 10 || cells.some((c) => c.length > 80)) {
      start++;
      continue;
    }
    let end = start + 1;
    while (end < lineCells.length && lineCells[end].cells.length === cells.length &&
      lineCells[end].cells.every((c) => c.length <= 80) &&
      lineCells[end].starts.every((x, column) => Math.abs(x - row.starts[column]) < 24)) end++;
    if (end - start >= 3) {
      const rows = lineCells.slice(start, end).map((item) => item.cells);
      const { markdown } = mdTable(rows, { maxRows: 200, maxCols: 10 });
      tableAt.set(start, { end, markdown });
      start = end;
    } else start++;
  }

  const lineTexts = lineCells.map((row) => row.cells.join(' '));

  // Merge lines into paragraphs.
  const paras: string[] = [];
  let para = '';
  for (let i = 0; i < lineTexts.length; i++) {
    const table = tableAt.get(i);
    if (table) {
      if (para) paras.push(para);
      para = '';
      paras.push(`**[Detected table/form]**\n\n${table.markdown}`);
      i = table.end - 1;
      continue;
    }
    const line = lineTexts[i];
    if (!line.trim()) {
      if (para) paras.push(para);
      para = '';
      continue;
    }
    if (!para) {
      para = line;
      continue;
    }
    if (/[\u00AD-]$/.test(para)) {
      para = para.replace(/[\u00AD-]$/, '') + line; // dehyphenate
    } else if (/^(?:[-*•]|\d+[.)])\s/.test(line) || /^(?:[-*•]|\d+[.)])\s/.test(para)) {
      paras.push(para);
      para = line; // list item boundary
    } else {
      para += `\n${line}`;
    }
  }
  if (para) paras.push(para);
  return paras.join('\n\n');
}

const cleanTextBlock = (t: string) => t.replace(/\u00AD/g, '').replace(/[ \t]{2,}/g, ' ');
