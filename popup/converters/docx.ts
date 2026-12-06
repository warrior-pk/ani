/** DOCX → Markdown via mammoth, then Turndown. Embedded images are OCR'd. */
import { extractDocxHtml, htmlToMarkdown, ocrImage, parseDom } from './engines.js';
import { ConverterError, cleanMd, countWords } from './util.js';
import { cleanOcrText } from './image.js';
import type { ConverterContext, ConverterResult } from './types.js';

export async function convert(file: File, ctx?: ConverterContext): Promise<ConverterResult> {
  const result = await extractDocxHtml(file);

  const warnings: string[] = [];
  const seen = new Set<string>();
  for (const m of result.messages || []) {
    const note = `${m.type}: ${m.message}`;
    if (!seen.has(note) && warnings.length < 12) {
      seen.add(note);
      warnings.push(note);
    }
  }

  let html = result.value;
  if (ctx?.settings?.ocrEnabled) {
    const doc = parseDom(html, 'text/html');
    const images = Array.from(doc.querySelectorAll('img'));
    for (const img of images) {
      const src = img.getAttribute('src') || '';
      const alt = (img.getAttribute('alt') || '').trim();
      try {
        const match = /^data:([^;,]+)?;base64,(.*)$/s.exec(src);
        if (!match) throw new Error('Embedded image data is unavailable');
        const bytes = Uint8Array.from(atob(match[2]), (char) => char.charCodeAt(0));
        const bitmap = await createImageBitmap(new Blob([bytes], { type: match[1] || 'image/png' }));
        const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bitmap.width * scale));
        canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        bitmap.close?.();
        const recognized = await ocrImage(canvas);
        const text = cleanOcrText(recognized.text, recognized.words);
        img.replaceWith(doc.createTextNode(text
          ? `[Embedded image OCR, confidence ${Math.round(recognized.confidence)}%${alt ? `, alt: ${alt}` : ''}]\n${text}`
          : `(embedded image${alt ? `: ${alt}` : ''}; no readable text detected)`));
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        warnings.push(`Embedded image OCR failed${alt ? ` (${alt})` : ''}: ${message}`);
        img.replaceWith(doc.createTextNode(`(embedded image${alt ? `: ${alt}` : ''}; OCR unavailable)`));
      }
    }
    html = doc.body ? doc.body.innerHTML : html;
  }

  const md = htmlToMarkdown(html);
  if (!md.trim()) {
    throw new ConverterError('The document appears to contain no extractable text.', {
      hint: 'It may be fully image-based — export it as PDF and try OCR, or attach the original file.',
    });
  }
  return {
    markdown: cleanMd(md),
    warnings,
    meta: { kind: 'docx', words: countWords(md) },
  };
}

export const extensions = new Set(['docx']);
