/**
 * PPTX → Markdown from the OOXML package: slide text, titles, speaker notes,
 * tables, and cached chart data.
 */
import { openZip, parseDom } from './engines.js';
import { ConverterError, cleanMd, mdTable } from './util.js';

const MAX_SLIDES = 300;

const $all = (node: Document | Element, local: string): Element[] =>
  Array.from(node.getElementsByTagNameNS('*', local));
const textOf = (node: Document | Element) =>
  $all(node, 't')
    .map((t) => (t.textContent || '').trim())
    .filter(Boolean)
    .join('');

const slideNum = (name: string) => Number((name.match(/(\d+)\.xml$/) || [0, 0])[1]);

function normalizeZipPath(path: string) {
  const parts: string[] = [];
  for (const part of path.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

function visualPosition(node: Element) {
  let shape: Element | null = node;
  while (shape && !['sp', 'graphicFrame', 'cxnSp', 'pic', 'grpSp'].includes(shape.localName)) shape = shape.parentElement;
  const off = shape ? $all(shape, 'off')[0] : undefined;
  return { x: Number(off?.getAttribute('x') || 0), y: Number(off?.getAttribute('y') || 0) };
}

function chartPoints(node: Element | undefined) {
  if (!node) return [];
  const cache = $all(node, 'strCache')[0] || $all(node, 'numCache')[0];
  const points = cache ? $all(cache, 'pt') : [];
  return points.map((point) => {
    const value = $all(point, 'v')[0]?.textContent?.trim() || '';
    return { index: Number(point.getAttribute('idx') || 0), value };
  }).sort((a, b) => a.index - b.index);
}

function extractChartTable(chartDoc: Document) {
  const rows: string[][] = [['Category', 'Series', 'Value']];
  for (const series of $all(chartDoc, 'ser')) {
    const titleNode = $all(series, 'tx')[0];
    const title = $all(titleNode || chartDoc, 'v')[0]?.textContent?.trim() || `Series ${rows.length}`;
    const categoriesNode = $all(series, 'cat')[0];
    const valuesNode = $all(series, 'val')[0];
    const categories = chartPoints(categoriesNode);
    const values = chartPoints(valuesNode);
    const categoryByIndex = new Map(categories.map((point) => [point.index, point.value]));
    for (const point of values) {
      rows.push([categoryByIndex.get(point.index) || String(point.index + 1), title, point.value]);
    }
  }
  return rows.length > 1 ? rows : [];
}

export async function convert(file: File, ctx: any) {
  const zip = await openZip(file, {
    formatLabel: '.pptx',
    corruptMessage: 'This file is not a readable .pptx (it may be a renamed legacy .ppt).',
    corruptHint: 'Try renaming it to .ppt, or re-save as .pptx from PowerPoint/Keynote.',
  });

  const warnings: string[] = [];
  const slideFiles = Object.keys(zip.files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => slideNum(a) - slideNum(b));

  if (!slideFiles.length) {
    throw new ConverterError('No slides found — this does not look like a PowerPoint file.');
  }
  if (slideFiles.length > MAX_SLIDES) {
    warnings.push(`Deck has ${slideFiles.length} slides; the first ${MAX_SLIDES} were processed.`);
  }

  const out: string[] = [];
  let tableCount = 0;

  for (let i = 0; i < Math.min(slideFiles.length, MAX_SLIDES); i++) {
    const name = slideFiles[i];
    ctx.onProgress?.(i / slideFiles.length, `Slide ${i + 1} of ${slideFiles.length}`);
    const xml = await zip.file(name).async('string');
    const doc = parseDom(xml, 'application/xml');
    if (doc.querySelector('parsererror')) continue;

    // Title: the run inside a title/center-title placeholder shape.
    let title = '';
    for (const ph of $all(doc, 'ph')) {
      const type = (ph.getAttribute('type') || '').toLowerCase();
      if (type === 'title' || type === 'ctrtitle') {
        let sp: Element | null = ph;
        while (sp && sp.localName !== 'sp') sp = sp.parentElement;
        if (sp) title = textOf(sp);
        if (title) break;
      }
    }

    // Body: every drawing paragraph, in document order.
    const bodyBlocks: Array<{ text: string; x: number; y: number; order: number }> = [];
    let blockOrder = 0;
    for (const p of $all(doc, 'p')) {
      // Table cell paragraphs are emitted below as a structured Markdown table.
      let parent: Element | null = p.parentElement;
      let inTable = false;
      while (parent && parent !== doc.documentElement) {
        if (parent.localName === 'tbl') {
          inTable = true;
          break;
        }
        parent = parent.parentElement;
      }
      if (inTable) continue;

      // Skip paragraphs inside the title shape (already reported).
      let sp: Element | null = p;
      while (sp && sp.localName !== 'sp') sp = sp.parentElement;
      if (sp) {
        const phEl = $all(sp, 'ph').find((e) => {
          const t = (e.getAttribute('type') || '').toLowerCase();
          return t === 'title' || t === 'ctrtitle';
        });
        if (phEl) continue;
      }
      const line = $all(p, 't').map((t) => (t.textContent || '').trim()).filter(Boolean).join(' ');
      if (line) bodyBlocks.push({ text: line, ...visualPosition(sp || p), order: blockOrder++ });
    }

    const tableBlocks: Array<{ text: string; x: number; y: number; order: number }> = [];
    for (const table of $all(doc, 'tbl')) {
      const rows = $all(table, 'tr').map((row) =>
        $all(row, 'tc').map((cell) =>
          $all(cell, 'p')
            .map((p) => $all(p, 't').map((t) => (t.textContent || '').trim()).filter(Boolean).join(' '))
            .filter(Boolean)
            .join('<br>')
        )
      );
      if (!rows.length) continue;
      const { markdown, warnings: tableWarnings } = mdTable(rows, { maxRows: 200, maxCols: 30 });
      tableCount++;
      tableBlocks.push({ text: `**Table ${tableCount}**\n\n${markdown}`, ...visualPosition(table), order: blockOrder++ });
      warnings.push(...tableWarnings.map((warning: string) => `Slide ${i + 1}, table ${tableCount}: ${warning}`));
    }

    const chartBlocks: Array<{ text: string; x: number; y: number; order: number }> = [];
    const relsPath = `ppt/slides/_rels/slide${i + 1}.xml.rels`;
    const relsFile = zip.file(relsPath);
    if (relsFile) {
      try {
        const relsDoc = parseDom(await relsFile.async('string'), 'application/xml');
        const relTargets = new Map<string, string>();
        for (const relation of $all(relsDoc, 'Relationship')) {
          const id = relation.getAttribute('Id');
          const target = relation.getAttribute('Target');
          if (id && target && target.includes('/charts/')) {
            relTargets.set(id, normalizeZipPath(`ppt/slides/${target}`));
          }
        }
        for (const chartRef of $all(doc, 'chart')) {
          const relId = chartRef.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id') || chartRef.getAttribute('r:id');
          const chartPath = relId ? relTargets.get(relId) : undefined;
          const chartFile = chartPath ? zip.file(chartPath) : null;
          if (!chartFile) continue;
          const chartDoc = parseDom(await chartFile.async('string'), 'application/xml');
          const rows = extractChartTable(chartDoc);
          if (!rows.length) {
            warnings.push(`Slide ${i + 1}: a chart was present, but it had no embedded data cache to extract.`);
            continue;
          }
          const { markdown, warnings: chartWarnings } = mdTable(rows, { maxRows: 500, maxCols: 3 });
          tableCount++;
          chartBlocks.push({ text: `**Chart ${tableCount} data**\n\n${markdown}`, ...visualPosition(chartRef), order: blockOrder++ });
          warnings.push(...chartWarnings.map((warning: string) => `Slide ${i + 1}, chart: ${warning}`));
        }
      } catch {
        warnings.push(`Slide ${i + 1}: chart relationships could not be read.`);
      }
    }

    // Speaker notes for this slide.
    let notes = '';
    const notesName = name.replace('ppt/slides/slide', 'ppt/notesSlides/notesSlide');
    const notesFile = zip.file(notesName);
    if (notesFile) {
      try {
        const notesDoc = parseDom(await notesFile.async('string'), 'application/xml');
        const noteLines: string[] = [];
        for (const p of $all(notesDoc, 'p')) {
          let sp: Element | null = p;
          while (sp && sp.localName !== 'sp') sp = sp.parentElement;
          if (sp) {
            const phEl = $all(sp, 'ph').find((e) => (e.getAttribute('type') || '') === 'sldNum');
            if (phEl) continue; // slide-number placeholder, not real notes
          }
          const line = $all(p, 't').map((t) => (t.textContent || '').trim()).filter(Boolean).join(' ');
          if (line) noteLines.push(line);
        }
        notes = noteLines.join(' ');
      } catch {
        /* notes are optional */
      }
    }

    const block = [`## Slide ${i + 1}${title ? ` — ${title}` : ''}`];
    const ordered = [...bodyBlocks, ...tableBlocks, ...chartBlocks]
      .sort((a, b) => a.y - b.y || a.x - b.x || a.order - b.order)
      .map((item) => item.text);
    if (ordered.length) block.push(...ordered);
    else block.push('_(no text on this slide)_');
    if (notes) block.push(`> **Notes:** ${notes}`);
    out.push(block.join('\n\n'));
  }

  return {
    markdown: cleanMd(out.join('\n\n---\n\n')),
    warnings,
    meta: { kind: 'slides', slides: slideFiles.length, tables: tableCount },
  };
}

export const extensions = new Set(['pptx']);
