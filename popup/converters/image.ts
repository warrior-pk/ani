/**
 * Images → text via local Tesseract OCR. SVG text is read from the XML directly;
 * SVGs without text elements are rasterised and OCR'd.
 *
 * Raw OCR is never emitted verbatim: `cleanOcrText` strips low-confidence
 * fragments (icon misreads, faint background UI, dialog button chrome) and
 * reflows wrapped lines, so the Markdown holds the relevant content with
 * minimal noise.
 */
import { ocrImage, parseDom } from './engines.js';
import { ConverterError, decodeText, cleanMd } from './util.js';
import type { ConverterContext, ConverterResult, OcrWord } from './types.js';

const MAX_OCR_DIM = 2400; // bound OCR time on huge photos

/** Individual tokens below this confidence are clear misreads — drop them. */
const WORD_CONFIDENCE_FLOOR = 20;
/** Lines below this mean confidence are faint background, not content. */
const LINE_CONFIDENCE_FLOOR = 30;
/** Short fragments (no word ≥3 chars) survive only above this confidence. */
const FRAGMENT_CONFIDENCE_KEEP = 60;

/** Tokens that make up dialog button chrome, e.g. "<< Details OK". */
const BUTTON_TOKENS = new Set([
  'details', 'ok', 'cancel', 'yes', 'no', 'retry', 'close',
  'abort', 'ignore', 'help', 'apply', 'back', 'next', 'finish', 'save',
]);

/** 1–2 letter lines worth keeping even without confidence data. */
const SHORT_TOKEN_ALLOWLIST = new Set(['ok', 'no', 'on', 'off', 'am', 'pm']);

export async function convert(file: File, ctx: ConverterContext): Promise<ConverterResult> {
  if (ctx.ext === 'svg') return convertSvg(file, ctx);
  return convertRaster(file, ctx);
}

async function convertRaster(file: File, ctx: ConverterContext): Promise<ConverterResult> {
  if (!ctx.settings.ocrEnabled) {
    throw new ConverterError(
      'Image OCR is currently disabled in the extension settings, so no text could be read from this image.',
      { hint: 'Enable OCR in settings and upload again, or attach the image to the chat directly — vision-capable models accept it as a real file.' }
    );
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new ConverterError('This image format cannot be decoded in the browser.', {
      hint: 'Convert it to PNG or JPG and upload again.',
    });
  }

  const { canvas, width, height } = rasterize(bitmap);
  bitmap.close?.();

  ctx.onProgress(0.05, 'Running local OCR');
  let result;
  try {
    result = await ocrImage(canvas);
  } catch (err: unknown) {
    throw new ConverterError(`OCR failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const dims = `${width}×${height}px`;
  const cleaned = cleanOcrText(result.text, result.words);

  if (cleaned.replace(/\s/g, '').length < 3) {
    return {
      markdown: '_(no readable text found in this image)_',
      warnings: [
        rawHadContent(result.text)
          ? 'OCR picked up only low-confidence fragments (icons, buttons, or background text), which were filtered out. If this is a photo, screenshot of UI, or diagram, vision-capable models can understand it if you attach the original image file directly in the chat instead.'
          : 'No text was detected. If this is a photo, screenshot of UI, or diagram, vision-capable models can understand it if you attach the original image file directly in the chat instead.',
      ],
      meta: { kind: 'image', ocr: false, dims },
    };
  }

  const keptConfidence = meanConfidenceOf(cleaned, result.words, result.confidence);
  return {
    markdown: cleanMd(cleaned),
    warnings:
      keptConfidence < 70
        ? [`OCR confidence is low (${Math.round(keptConfidence)}%) — some words may be misread.`]
        : [],
    meta: { kind: 'image', ocr: true, dims, confidence: keptConfidence },
  };
}

/**
 * Strip OCR noise and reflow wrapped lines into paragraphs.
 *
 * Drops, in order: dialog button chrome ("<< Details OK"), low-confidence
 * tokens, short fragments without a real word (icon misreads like "Bh",
 * background scraps like ". py"), and faint-background lines. Remaining
 * wrapped lines are merged into paragraphs; blank lines stay as boundaries.
 * Pure function — safe to unit test with recorded Tesseract output.
 */
export function cleanOcrText(text: string, words: OcrWord[] = []): string {
  const confByToken = new Map<string, number>();
  for (const w of words) {
    const key = w.text.toLowerCase();
    const prev = confByToken.get(key);
    if (prev === undefined || w.confidence > prev) confByToken.set(key, w.confidence);
  }
  const confOf = (token: string): number | null => {
    const hit = confByToken.get(stripPunct(token).toLowerCase());
    return hit === undefined ? null : hit;
  };

  const blocks = text.split(/\n\s*\n/);
  const cleanedBlocks: string[] = [];
  for (const block of blocks) {
    const keptLines: string[] = [];
    for (const rawLine of block.split('\n')) {
      const line = rawLine.replace(/[ \t]+/g, ' ').trim();
      if (!line) continue;
      if (isButtonChrome(line)) continue;
      const tokens = line.split(' ').filter(Boolean);
      const keptTokens = tokens.filter((t) => {
        const c = confOf(t);
        return c === null || c >= WORD_CONFIDENCE_FLOOR;
      });
      if (!keptTokens.length) continue;
      const rebuilt = keptTokens.join(' ');
      if (isButtonChrome(rebuilt)) continue;
      const avg = averageConf(keptTokens.map(confOf));
      if (isNoiseFragment(rebuilt, avg)) continue;
      if (avg !== null && avg < LINE_CONFIDENCE_FLOOR && !hasStrongWord(rebuilt)) continue;
      keptLines.push(rebuilt);
    }
    if (keptLines.length) cleanedBlocks.push(reflowLines(keptLines));
  }
  return cleanedBlocks.join('\n\n');
}

/** A line made only of dialog buttons, e.g. "<< Details OK" or "Cancel". */
function isButtonChrome(line: string): boolean {
  const toks = line
    .split(/\s+/)
    .map((t) => t.replace(/[<>:]/g, '').toLowerCase())
    .filter(Boolean);
  if (!toks.length) return true; // pure symbols
  if (toks.length > 4 || !toks.every((t) => BUTTON_TOKENS.has(t))) return false;
  return toks.includes('details') || toks.includes('cancel') || /<<|>>/.test(line);
}

/**
 * A line with no real word in it: icon misreads ("Bh"), background scraps
 * (". py"), stray symbols. Short fragments survive only on high confidence
 * (a crisp "42" or "OK"); allowlisted 1–2 letter tokens always survive.
 */
function isNoiseFragment(line: string, avgConf: number | null): boolean {
  if (hasWordOfLength(line, 3)) return false;
  const toks = line.split(/\s+/).filter(Boolean);
  if (
    toks.length === 1 &&
    /^[A-Za-z]{1,2}$/.test(stripPunct(toks[0])) &&
    SHORT_TOKEN_ALLOWLIST.has(stripPunct(toks[0]).toLowerCase())
  ) {
    return false;
  }
  if (avgConf === null) return isGarbageShape(line);
  return avgConf < FRAGMENT_CONFIDENCE_KEEP;
}

/** No-confidence-data fallback: only drop lines with no readable content. */
function isGarbageShape(line: string): boolean {
  if (!/[A-Za-z0-9]/.test(line)) return true;
  const toks = line.split(/\s+/).filter(Boolean);
  return toks.length > 0 && toks.every((t) => stripPunct(t).length <= 2);
}

function hasStrongWord(line: string): boolean {
  return hasWordOfLength(line, 5);
}

function hasWordOfLength(line: string, min: number): boolean {
  return line.split(/\s+/).some((t) => stripPunct(t).length >= min);
}

function stripPunct(token: string): string {
  return token.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
}

/** Merge wrapped lines: a line without terminal punctuation continues below. */
function reflowLines(lines: string[]): string {
  const paras: string[] = [];
  let cur = '';
  for (const line of lines) {
    if (!cur) {
      cur = line;
      continue;
    }
    if (/^(?:[-*•]|\d+[.)])\s/.test(line) || /[.!?…:;»"')\]]$/.test(cur)) {
      paras.push(cur);
      cur = line;
    } else if (cur.endsWith('-') && /^[a-z]/.test(line)) {
      cur = cur.slice(0, -1) + line; // dehyphenate
    } else {
      cur += ` ${line}`;
    }
  }
  if (cur) paras.push(cur);
  return paras.join('\n\n');
}

function averageConf(values: Array<number | null>): number | null {
  const known = values.filter((v): v is number => v !== null);
  if (!known.length) return null;
  return known.reduce((sum, v) => sum + v, 0) / known.length;
}

/** Mean confidence of the words that survived into the cleaned text. */
function meanConfidenceOf(cleaned: string, words: OcrWord[], fallback: number): number {
  if (!words.length) return fallback;
  const best = new Map<string, number>();
  for (const w of words) {
    const key = w.text.toLowerCase();
    const prev = best.get(key);
    if (prev === undefined || w.confidence > prev) best.set(key, w.confidence);
  }
  const hits: number[] = [];
  for (const t of cleaned.split(/\s+/)) {
    const c = best.get(stripPunct(t).toLowerCase());
    if (c !== undefined) hits.push(c);
  }
  if (!hits.length) return fallback;
  return hits.reduce((sum, v) => sum + v, 0) / hits.length;
}

function rawHadContent(text: string): boolean {
  return text.replace(/\s/g, '').length >= 3;
}

function rasterize(bitmap: ImageBitmap | HTMLImageElement): { canvas: HTMLCanvasElement; width: number; height: number } {
  let width = bitmap.width;
  let height = bitmap.height;
  const scale = Math.min(1, MAX_OCR_DIM / Math.max(width, height));
  width = Math.max(1, Math.round(width * scale));
  height = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const g = canvas.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bitmap, 0, 0, width, height);
  return { canvas, width, height };
}

async function convertSvg(file: File, ctx: ConverterContext): Promise<ConverterResult> {
  const { text } = decodeText(await file.arrayBuffer());
  const doc = parseDom(text, 'image/svg+xml');
  if (doc.querySelector('parsererror')) {
    throw new ConverterError('This SVG file is malformed.');
  }

  const textEls = Array.from(doc.getElementsByTagNameNS('*', 'text'));
  const lines = textEls
    .map((t) => {
      const tspans = Array.from(t.getElementsByTagNameNS('*', 'tspan'));
      const own = tspans.length ? '' : (t.textContent || '').trim();
      const sub = tspans.map((ts) => (ts.textContent || '').trim()).filter(Boolean).join(' ');
      return (own || sub).trim();
    })
    .filter(Boolean);

  if (lines.length) {
    return {
      markdown: cleanMd(lines.join('\n')),
      warnings: [],
      meta: { kind: 'svg' },
    };
  }

  // No text elements → rasterise for OCR.
  if (!ctx.settings.ocrEnabled) {
    throw new ConverterError('This SVG contains no text elements, and OCR is disabled.', {
      hint: 'Enable OCR in settings to attempt reading rasterised SVG content.',
    });
  }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new ConverterError('Could not render this SVG.'));
      el.src = url;
    });
    const { canvas, width, height } = rasterize(img);
    const result = await ocrImage(canvas);
    const cleaned = cleanOcrText(result.text, result.words);
    return {
      markdown: cleaned || '_(no text found)_',
      warnings: [],
      meta: { kind: 'image', ocr: cleaned.length > 0, dims: `${width}×${height}px`, confidence: result.confidence },
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const extensions = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'tif', 'tiff']);
