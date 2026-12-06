/**
 * Format dispatcher: one entry point that routes a File to its converter and
 * assembles batches into Markdown. All work runs locally in the browser.
 */
import { ConverterError, countWords, MAX_FILE_BYTES, fmtBytes } from './util.js';
import { assemble } from '../assemble.js';
import { getJsZip } from './engines.js';
import type { ExtensionSettings } from '../settings.js';
import type {
  ArchiveBudget,
  ConvertedFile,
  ConverterContext,
  ConverterMeta,
  ConverterModule,
  ConverterResult,
  ProgressCallback,
} from './types.js';
import * as textConv from './text.js';
import * as dataConv from './data.js';
import * as csvConv from './csv.js';
import * as htmlConv from './html.js';
import * as pdfConv from './pdf.js';
import * as docxConv from './docx.js';
import * as xlsxConv from './xlsx.js';
import * as pptxConv from './pptx.js';
import * as epubConv from './epub.js';
import * as zipConv from './zip.js';
import * as rtfConv from './rtf.js';
import * as imageConv from './image.js';

/** ext → converter module */
const BY_EXT = new Map<string, ConverterModule>();
function register(mod: ConverterModule) {
  for (const ext of mod.extensions || []) BY_EXT.set(ext, mod);
}
register(textConv);
register(dataConv);
register(csvConv);
register(htmlConv);
register(pdfConv);
register(docxConv);
register(xlsxConv);
register(pptxConv);
register(epubConv);
register(zipConv);
register(rtfConv);
register(imageConv);

// PDF has no `extensions` export (context-driven format).
BY_EXT.set('pdf', pdfConv);

/** Formats with a deliberate, explained "no" rather than a silent skip. */
const UNSUPPORTED = {
  legacyOffice: ['doc', 'ppt'],
  excluded: ['ipynb', 'msg'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'wma'],
  video: ['mp4', 'mov', 'avi', 'mkv', 'webm', 'wmv', 'flv'],
  archive: ['7z', 'rar', 'tar', 'gz', 'bz2', 'xz', 'tgz'],
  binary: ['exe', 'dll', 'so', 'dylib', 'bin', 'iso', 'dmg', 'img', 'class', 'jar', 'psd', 'ai', 'indd', 'sketch', 'dwg', 'db', 'sqlite', 'woff', 'woff2', 'ttf', 'otf', 'eot'],
};
const UNSUPPORTED_BY_EXT = new Map(
  Object.entries(UNSUPPORTED).flatMap(([kind, exts]) =>
    exts.map((ext) => [ext, { kind, message: unsupportedMessage(kind) }])
  )
);

function unsupportedMessage(kind: string) {
  switch (kind) {
    case 'legacyOffice':
      return 'Legacy .doc and .ppt files are not supported. Re-save as .docx or .pptx, or export as PDF, then try again.';
    case 'excluded':
      return 'This format is outside the current supported file scope.';
    case 'audio':
      return 'Audio files are outside the current supported file scope.';
    case 'video':
      return 'Video files are outside the current supported file scope.';
    case 'archive':
      return 'This archive format is not supported. ZIP archives work — re-pack it as .zip and upload again.';
    default:
      return 'This binary format has no useful text to extract in a local, offline pipeline.';
  }
}

export const extOf = (name: string) => {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
};

const SIGNATURE_FORMATS: Array<{ ext: string; test: (bytes: Uint8Array) => boolean }> = [
  { ext: 'pdf', test: (b) => ascii(b, 0, '%PDF-') },
  { ext: 'png', test: (b) => b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 'PNG\r\n\x1a\n') },
  { ext: 'jpg', test: (b) => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  { ext: 'gif', test: (b) => ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a') },
  { ext: 'bmp', test: (b) => ascii(b, 0, 'BM') },
  { ext: 'tiff', test: (b) => ascii(b, 0, 'II*\0') || ascii(b, 0, 'MM\0*') },
  { ext: 'webp', test: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP') },
  { ext: 'wav', test: (b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE') },
  { ext: 'ogg', test: (b) => ascii(b, 0, 'OggS') },
  { ext: 'mp4', test: (b) => ascii(b, 4, 'ftyp') },
];

function ascii(bytes: Uint8Array, offset: number, value: string): boolean {
  if (bytes.length < offset + value.length) return false;
  for (let i = 0; i < value.length; i++) {
    if (bytes[offset + i] !== value.charCodeAt(i)) return false;
  }
  return true;
}

function isZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08));
}

/** Identify binary formats from bytes when the filename or browser MIME is wrong. */
async function detectFormat(file: File, originalExt: string): Promise<string> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const signature = SIGNATURE_FORMATS.find(({ test }) => test(head));
  if (signature) return signature.ext;
  if (!isZip(head)) return '';
  if (originalExt && originalExt !== 'zip' && BY_EXT.has(originalExt)) return originalExt;

  // Office Open XML and EPUB are ZIP containers. Inspect the central directory
  // names so a generic .zip/.bin name can still reach the right converter.
  try {
    const JSZip = getJsZip();
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const names = Object.keys(zip.files);
    if (names.includes('word/document.xml')) return 'docx';
    if (names.includes('ppt/presentation.xml')) return 'pptx';
    if (names.includes('xl/workbook.xml')) return 'xlsx';
    if (names.includes('META-INF/container.xml') && names.includes('mimetype')) return 'epub';
  } catch {
    // A corrupt ZIP is left for the selected extension's converter to report.
  }
  return originalExt === 'zip' ? 'zip' : '';
}

function extensionForMime(mime: string): string {
  const normalized = mime.toLowerCase().split(';')[0].trim();
  if (normalized === 'application/pdf') return 'pdf';
  if (normalized === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') return 'docx';
  if (normalized === 'application/vnd.openxmlformats-officedocument.presentationml.presentation') return 'pptx';
  if (normalized === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return 'xlsx';
  if (normalized === 'application/epub+zip') return 'epub';
  if (normalized === 'text/html' || normalized === 'application/xhtml+xml') return 'html';
  if (normalized === 'text/tab-separated-values') return 'tsv';
  if (normalized === 'image/svg+xml') return 'svg';
  if (normalized.startsWith('image/')) return normalized.slice('image/'.length).replace('jpeg', 'jpg');
  return '';
}

/** Converts one file. Throws ConverterError with `.message` and `.hint`. */
export async function convertFile(
  file: File,
  settings: ExtensionSettings,
  onProgress: ProgressCallback = () => {},
  depth = 0,
  archiveBudget: ArchiveBudget = { remainingEntries: 200, remainingBytes: 300 * 1024 * 1024 }
): Promise<ConvertedFile> {
  if (file.size > MAX_FILE_BYTES) {
    throw new ConverterError(
      `File is ${fmtBytes(file.size)} — over the ${fmtBytes(MAX_FILE_BYTES)} in-browser limit.`
    );
  }
  if (file.size === 0) {
    throw new ConverterError('File is empty (0 bytes).');
  }

  const fileExt = extOf(file.name);
  const detectedExt = await detectFormat(file, fileExt);
  let ext = detectedExt || fileExt;
  let mod = BY_EXT.get(ext);
  const routeWarnings: string[] = [];

  if (detectedExt && detectedExt !== fileExt && BY_EXT.has(detectedExt)) {
    routeWarnings.push(`The file content looks like .${detectedExt}, but its name ends in .${fileExt || '(no extension)'}. Converted using the detected content type.`);
  }

  // Fall back to MIME type when the extension is missing or unknown.
  if (!mod) {
    const mimeExt = extensionForMime(file.type || '');
    if (mimeExt && BY_EXT.has(mimeExt)) {
      ext = mimeExt;
      mod = BY_EXT.get(mimeExt);
    }
  }
  if (!mod && file.type && file.type.startsWith('text/')) mod = textConv;
  if (!mod && file.type === 'application/json') mod = dataConv;
  if (!mod && /image\//.test(file.type || '')) mod = imageConv;
  if (!mod && ext === '') mod = textConv; // no extension: give text a shot

  if (!mod) {
    const known = UNSUPPORTED_BY_EXT.get(ext);
    if (known) {
      throw new ConverterError(`.${ext} files are not supported.`, { hint: known.message });
    }
    // Unknown extension — probe: is it actually plain text?
    const probe = await sniffText(file);
    if (probe.isText) {
      mod = textConv;
      onProgress(0.5, 'Decoding text file');
      const result = await mod.convert(file, makeCtx(ext, file.type, settings, onProgress, depth, archiveBudget));
      result.warnings.push(...routeWarnings,
        `Unknown file type “.${ext}” — decoded as ${probe.encoding} plain text. Verify that this looks right.`
      );
      return finish(result, file);
    }
    throw new ConverterError(
      `The “.${ext}” format is not supported by the local conversion pipeline.`,
      { hint: 'Supported: PDF, DOCX, PPTX, spreadsheets, images, local HTML, text/data files, EPUB and ZIP. For anything else, open the file and copy the relevant parts.' }
    );
  }

  const ctx = makeCtx(ext, file.type, settings, onProgress, depth, archiveBudget);
  const result = await mod.convert(file, ctx);
  result.warnings = [...routeWarnings, ...(result.warnings || [])];
  return finish(result, file);
}

function makeCtx(
  ext: string,
  mime: string,
  settings: ExtensionSettings,
  onProgress: ProgressCallback,
  depth: number,
  archiveBudget: ArchiveBudget
): ConverterContext {
  return {
    ext,
    mime,
    settings,
    onProgress,
    depth,
    archiveBudget,
    /** Used by zip.js to convert nested entries. */
    convertEntry: (name: string, buf: ArrayBuffer, entrySettings: ExtensionSettings) => {
      const sub = new File([buf], name, { type: 'application/octet-stream' });
      return convertFile(sub, entrySettings, () => {}, depth + 1, archiveBudget);
    },
  };
}

function finish(result: ConverterResult, file: File): ConvertedFile {
  const markdown = result.markdown || '';
  return {
    ok: true,
    markdown,
    warnings: result.warnings || [],
    meta: result.meta || {},
    stats: {
      words: countWords(markdown),
      chars: markdown.length,
      bytes: file.size,
    },
  };
}

/** Quick check whether unknown bytes look like human-readable text. */
async function sniffText(file: File): Promise<{ isText: boolean; encoding: string }> {
  const head = new Uint8Array(await file.slice(0, 64 * 1024).arrayBuffer());
  let text = '';
  let encoding = 'UTF-8';
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(head);
  } catch {
    return { isText: false, encoding };
  }
  let printable = 0;
  for (const ch of text) {
    const c = ch.codePointAt(0) ?? 0;
    if (c === 9 || c === 10 || c === 13 || (c >= 32 && c !== 127)) printable++;
  }
  return { isText: printable / Math.max(1, text.length) > 0.9, encoding };
}

export interface BatchFileState {
  name: string;
  state: 'pending' | 'working' | 'done' | 'error';
  words?: number;
  note?: string;
}

export interface BatchProgressSnapshot {
  phase: 'converting';
  files: BatchFileState[];
  message: string;
}

export interface BatchEntry {
  key: string;
  file: File;
  status: 'working' | 'done' | 'error';
  ok: boolean;
  markdown?: string;
  warnings?: string[];
  meta?: ConverterMeta;
  stats?: { words: number; chars: number; bytes: number };
  error?: { message: string; hint: string };
}

/** Converts a batch and assembles the successful results into one bundle. */
export async function convertBatch(
  files: File[],
  settings: ExtensionSettings,
  {
    onProgress,
  }: {
    onProgress?: (snapshot: BatchProgressSnapshot, throttled?: boolean) => Promise<void> | void;
  } = {}
) {
  const view: BatchFileState[] = files.map((file) => ({
    name: file.name,
    state: 'pending',
  }));
  const results: BatchEntry[] = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const fileView = view[i];
    fileView.state = 'working';
    if (onProgress) {
      await onProgress({ phase: 'converting', files: view, message: `Converting ${file.name}…` }, false);
    }

    const entry: BatchEntry = { key: `${i}::${file.name}::${file.size}`, file, status: 'working', ok: false };
    results.push(entry);

    try {
      const res = await convertFile(file, settings, (_frac, label) => {
        if (onProgress) {
          onProgress({ phase: 'converting', files: view, message: label }, true);
        }
      });
      Object.assign(entry, {
        status: 'done',
        ok: true,
        markdown: res.markdown,
        warnings: res.warnings,
        meta: res.meta,
        stats: res.stats,
      });
      fileView.state = 'done';
      fileView.words = res.stats.words || 0;
      if (onProgress) {
        await onProgress({ phase: 'converting', files: view, message: `${file.name} done` }, false);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const hint = err instanceof ConverterError ? err.hint : '';
      Object.assign(entry, {
        status: 'error',
        ok: false,
        error: { message, hint },
      });
      fileView.state = 'error';
      fileView.note = message;
      if (onProgress) {
        await onProgress({ phase: 'converting', files: view, message: `${file.name} failed` }, false);
      }
    }
  }

  const okResults = results.filter((r) => r.ok && r.markdown);
  const bundle = okResults.length ? assemble(results, settings) : null;
  const firstErr = results.find((r) => !r.ok && r.error)?.error;
  const error = okResults.length ? null : (firstErr ? firstErr.message : 'no file could be converted');

  return {
    ok: okResults.length > 0,
    results,
    view,
    bundle,
    error,
  };
}
