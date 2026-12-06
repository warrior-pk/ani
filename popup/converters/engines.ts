/**
 * Shared conversion engines (pdf.js, Turndown, Tesseract OCR). Vendored
 * libraries load once with bundled URLs — no network at runtime. Converters
 * reach them through task-oriented entries here rather than touching vendor
 * globals; raw engine handles stay internal to this module.
 *
 * The one exception is the DOM: `parseDom` / `serializeXml` adapt whatever
 * DOM the host provides (browser document in prod, jsdom in Node tests), so
 * they remain part of the interface — two adapters justify the seam.
 */
import { ConverterError } from './util.js';
import { mdTable } from './util.js';
import type { OcrResult, OcrWord } from './types.js';

/** Resolve a project-root asset path for the extension or the test harness. */
const V = (p: string) => {
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getURL) {
    return chrome.runtime.getURL(p);
  }
  // engines.js lives two levels below the project root.
  return new URL(`../../${p}`, import.meta.url).href;
};

const registeredEngines: Record<string, any> = {
  XLSX: null,
  JSZip: null,
  mammoth: null,
  TurndownService: null,
  turndownPluginGfm: null,
  DOMParser: null,
  XMLSerializer: null,
  Tesseract: null,
  createCanvas: null,
};

/** Register or override vendor adapters (used by the Node test runner). */
export function registerEngines(
  overrides: {
    XLSX?: any;
    JSZip?: any;
    mammoth?: any;
    TurndownService?: any;
    turndownPluginGfm?: any;
    DOMParser?: any;
    XMLSerializer?: any;
    Tesseract?: any;
    createCanvas?: ((width: number, height: number) => HTMLCanvasElement) | null;
  } = {}
) {
  Object.assign(registeredEngines, overrides);
  if (overrides.TurndownService || overrides.turndownPluginGfm) {
    turndownService = null;
  }
  if (overrides.Tesseract) {
    ocrWorkerPromise = null;
  }
}

function getXlsx() {
  const XLSX =
    registeredEngines.XLSX ||
    (typeof window !== 'undefined' && window.XLSX) ||
    (globalThis as any).XLSX;
  if (!XLSX) throw new ConverterError('Spreadsheet engine (SheetJS) failed to load.');
  return XLSX;
}

function getJsZip() {
  const JSZip =
    registeredEngines.JSZip ||
    (typeof window !== 'undefined' && window.JSZip) ||
    (globalThis as any).JSZip;
  if (!JSZip) throw new ConverterError('Archive engine (JSZip) failed to load.');
  return JSZip;
}

function getMammoth() {
  const mammoth =
    registeredEngines.mammoth ||
    (typeof window !== 'undefined' && window.mammoth) ||
    (globalThis as any).mammoth;
  if (!mammoth) throw new ConverterError('DOCX engine (mammoth) failed to load.');
  return mammoth;
}

export function parseDom(str: string, mimeType = 'text/html'): Document {
  const Parser =
    registeredEngines.DOMParser ||
    (typeof DOMParser !== 'undefined' && DOMParser) ||
    (typeof window !== 'undefined' && window.DOMParser);
  if (!Parser) throw new ConverterError('DOMParser is not available in this environment.');
  return new Parser().parseFromString(str, mimeType as DOMParserSupportedType);
}

export function serializeXml(node: Node) {
  const Serializer =
    registeredEngines.XMLSerializer ||
    (typeof XMLSerializer !== 'undefined' && XMLSerializer) ||
    (typeof window !== 'undefined' && window.XMLSerializer);
  if (!Serializer) throw new ConverterError('XMLSerializer is not available in this environment.');
  return new Serializer().serializeToString(node);
}

/** Open a ZIP/OOXML/EPUB archive with consistent error classification. */
export async function openZip(
  file: File,
  {
    formatLabel = 'ZIP archive',
    corruptMessage,
    corruptHint,
  }: { formatLabel?: string; corruptMessage?: string; corruptHint?: string } = {}
) {
  const JSZip = getJsZip();
  try {
    return await JSZip.loadAsync(await file.arrayBuffer());
  } catch (err) {
    if (/encrypted|password/i.test(String(err))) {
      throw new ConverterError(`This ${formatLabel} is password-protected.`);
    }
    throw new ConverterError(
      corruptMessage || `This file is not a readable ${formatLabel}.`,
      corruptHint ? { hint: corruptHint } : {}
    );
  }
}

/** Central-directory entry names for format identification. Null when the file is not a readable ZIP. */
export async function zipEntryNames(file: File): Promise<string[] | null> {
  try {
    const JSZip = getJsZip();
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    return Object.keys(zip.files);
  } catch {
    return null;
  }
}

/** Read a spreadsheet workbook via SheetJS with password/error classification. */
export async function readWorkbook(file: File, opts: Record<string, any> = { type: 'array', cellDates: true }) {
  const XLSX = getXlsx();
  const buf = await file.arrayBuffer();
  try {
    return { XLSX, wb: XLSX.read(buf, opts) };
  } catch (err: any) {
    const msg = String((err && err.message) || err);
    if (/password|encrypted/i.test(msg)) {
      throw new ConverterError('This workbook is password-protected.', {
        hint: 'Re-save it without a password and upload again.',
      });
    }
    throw new ConverterError(`Could not read this spreadsheet: ${msg.slice(0, 140)}`);
  }
}

/** Extract HTML from a .docx buffer via mammoth with password/corrupt detection. */
export async function extractDocxHtml(file: File) {
  const mammoth = getMammoth();
  const buf = await file.arrayBuffer();
  try {
    return await mammoth.convertToHtml(
      { arrayBuffer: buf },
      {
        styleMap: [
          "p[style-name='Title'] => h1:fresh",
          "p[style-name='Subtitle'] => h2:fresh",
          "p[style-name='Quote'] => blockquote:fresh",
          "p[style-name='Intense Quote'] => blockquote:fresh",
          "p[style-name='Caption'] => p.caption:fresh",
          "r[style-name='Code'] => code",
          "r[style-name='Intense Emphasis'] => strong > em",
        ],
        includeEmbeddedStyleMap: true,
      }
    );
  } catch (err: any) {
    const msg = String((err && err.message) || err);
    if (/password|encrypted/i.test(msg)) {
      throw new ConverterError('This document is password-protected.', {
        hint: 'Re-save it without password protection and upload again.',
      });
    }
    if (/zip|corrupt|end of central directory/i.test(msg)) {
      throw new ConverterError('This file is not a readable .docx (it may be a renamed legacy .doc).', {
        hint: 'Try renaming it to .doc, or re-save as .docx from Word/LibreOffice.',
      });
    }
    throw new ConverterError(`Could not read this DOCX: ${msg.slice(0, 140)}`);
  }
}

/* pdf.js */

let pdfjsPromise: Promise<any> | null = null;

export function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const pdfjs = await import(V('vendor/pdfjs/pdf.min.mjs'));
      pdfjs.GlobalWorkerOptions.workerSrc = V('vendor/pdfjs/pdf.worker.min.mjs');
      return pdfjs;
    })();
  }
  return pdfjsPromise;
}

/* Turndown (HTML → Markdown) */

let turndownService: any = null;

function getTurndown() {
  if (turndownService) return turndownService;
  const TurndownService =
    registeredEngines.TurndownService ||
    (typeof window !== 'undefined' && window.TurndownService) ||
    (globalThis as any).TurndownService;
  if (!TurndownService) {
    throw new ConverterError('Turndown library failed to load.');
  }
  const td = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    br: '  \n',
  });
  const gfmPlugin =
    registeredEngines.turndownPluginGfm ||
    (typeof window !== 'undefined' && window.turndownPluginGfm) ||
    (globalThis as any).turndownPluginGfm;
  if (gfmPlugin) {
    td.use(gfmPlugin.gfm); // tables + strikethrough
  }
  // Never emit raw HTML in output.
  for (const tag of ['style', 'script', 'noscript', 'iframe', 'canvas', 'svg', 'audio', 'video']) {
    td.remove(tag);
  }
  turndownService = td;
  return td;
}

/**
 * Convert HTML to Markdown. Tables and images are swapped for tokens and
 * substituted back: Turndown's table rule needs <th> headers mammoth never
 * emits, and base64 image payloads would swamp the output.
 */
export function htmlToMarkdown(html: string, { imageNote = true } = {}) {
  const td = getTurndown();
  const doc = parseDom(html, 'text/html');

  const tables: string[] = [];
  for (const table of Array.from(doc.querySelectorAll('table'))) {
    const rows = Array.from(table.rows).map((tr) => Array.from(tr.cells).map((c) => (c.textContent || '').trim()));
    const { markdown } = mdTable(rows, { maxRows: 400, maxCols: 30 });
    tables.push(markdown);
    table.replaceWith(doc.createTextNode(`XATCTABLE${tables.length - 1}X`));
  }

  const images: string[] = [];
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    const alt = (img.getAttribute('alt') || '').trim();
    images.push(`(embedded image${alt ? `: ${alt}` : ''})`);
    img.replaceWith(doc.createTextNode(`XATCIMG${images.length - 1}X`));
  }

  let md = td.turndown(doc.body);

  for (let i = 0; i < tables.length; i++) {
    md = md.replaceAll(`XATCTABLE${i}X`, `\n\n${tables[i]}\n\n`);
  }
  for (let i = 0; i < images.length; i++) {
    md = md.replaceAll(`XATCIMG${i}X`, imageNote ? images[i] : '');
  }

  return md
    .replace(/\n{3,}\n/g, '\n\n\n')
    .replace(/(\n\n\n)+/g, '\n\n\n')
    .trim();
}

/* Tesseract OCR */

let ocrWorkerPromise: Promise<TesseractWorker> | null = null;

/** Minimal shape of the vendored Tesseract worker (avoids `any` leakage). */
export interface TesseractWorker {
  recognize: (image: unknown) => Promise<{
    data: {
      text?: string;
      confidence?: number;
      words?: Array<{ text?: string | null; confidence?: number | null }>;
    };
  }>;
}

/** Lazily create one OCR worker; the English model is bundled. */
export function getOcrEngine(onProgress: (progress: number, label: string) => void = () => {}): Promise<TesseractWorker> {
  if (!ocrWorkerPromise) {
    ocrWorkerPromise = (async () => {
      const T =
        registeredEngines.Tesseract ||
        (typeof window !== 'undefined' && (window as any).Tesseract) ||
        (globalThis as any).Tesseract;
      if (!T) throw new ConverterError('OCR engine (Tesseract.js) failed to load.');
      const worker = await T.createWorker('eng', T.OEM ? T.OEM.LSTM_ONLY : 1, {
        workerPath: V('vendor/tesseract/worker.min.js'),
        corePath: V('vendor/tesseract/core'),
        langPath: V('vendor/tesseract/langs'),
        workerBlobURL: false, // blob workers violate extension CSP
        cacheMethod: 'none', // model is bundled; no IndexedDB duplication
        logger: (m: { progress?: unknown; status?: unknown }) => {
          if (m && typeof m.progress === 'number') {
            onProgress(m.progress, ocrLabel(typeof m.status === 'string' ? m.status : ''));
          }
        },
      });
      return worker;
    })().catch((err) => {
      ocrWorkerPromise = null; // allow retry after a failed init
      throw err;
    });
  }
  return ocrWorkerPromise;
}

function ocrLabel(status: string) {
  switch (status) {
    case 'loading tesseract core':
      return 'Starting OCR engine';
    case 'initializing tesseract':
      return 'Initialising OCR engine';
    case 'loading language traineddata':
      return 'Loading OCR model (bundled)';
    case 'initializing api':
      return 'Preparing OCR';
    case 'recognizing text':
      return 'Reading text (OCR)';
    default:
      return status || 'OCR';
  }
}

export async function ocrImage(imageLike: unknown): Promise<OcrResult> {
  const worker = await getOcrEngine();
  const { data } = await worker.recognize(imageLike);
  const words: OcrWord[] = Array.isArray(data.words)
    ? data.words
        .map((w) => ({
          text: String(w.text ?? '').trim(),
          confidence: typeof w.confidence === 'number' && Number.isFinite(w.confidence) ? w.confidence : 0,
        }))
        .filter((w) => w.text.length > 0)
    : [];
  const text = (data.text || '').trim();
  const confidence = words.length
    ? words.reduce((sum, w) => sum + w.confidence, 0) / words.length
    : (typeof data.confidence === 'number' && Number.isFinite(data.confidence) ? data.confidence : 0);
  return { text, confidence, words };
}

/** Render a PDF page to a canvas for OCR. */
export function renderToCanvas(pagePromise: any, scale = 2) {
  return (async () => {
    const page = await pagePromise;
    const viewport = page.getViewport({ scale });
    const width = Math.ceil(viewport.width);
    const height = Math.ceil(viewport.height);
    const canvas = registeredEngines.createCanvas
      ? registeredEngines.createCanvas(width, height)
      : document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: ctx, viewport }).promise;
    return canvas;
  })();
}
