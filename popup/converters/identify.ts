/**
 * Format identification: given a file and the known converter registry,
 * decide which converter owns it. Extension, MIME fallback, magic-byte
 * sniffing, ZIP container inspection, and unknown-extension text probing all
 * live behind this one interface, so the dispatcher only routes and runs.
 */
import { ConverterError } from './util.js';
import { zipEntryNames } from './engines.js';
import type { ConverterModule } from './types.js';
import * as textConv from './text.js';
import * as dataConv from './data.js';
import * as imageConv from './image.js';

export const extOf = (name: string) => {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
};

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
async function detectFormat(file: File, originalExt: string, known: (ext: string) => boolean): Promise<string> {
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const signature = SIGNATURE_FORMATS.find(({ test }) => test(head));
  if (signature) return signature.ext;
  if (!isZip(head)) return '';
  if (originalExt && originalExt !== 'zip' && known(originalExt)) return originalExt;

  // Office Open XML and EPUB are ZIP containers. Inspect the central directory
  // names so a generic .zip/.bin name can still reach the right converter.
  // A corrupt ZIP yields no names and is left for the selected extension's
  // converter to report.
  const names = await zipEntryNames(file);
  if (names) {
    if (names.includes('word/document.xml')) return 'docx';
    if (names.includes('ppt/presentation.xml')) return 'pptx';
    if (names.includes('xl/workbook.xml')) return 'xlsx';
    if (names.includes('META-INF/container.xml') && names.includes('mimetype')) return 'epub';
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

export interface IdentifiedFormat {
  mod: ConverterModule;
  ext: string;
  warnings: string[];
}

/**
 * Decide which converter owns `file`. Returns the module plus the extension
 * it was identified as (which can differ from the filename) and any routing
 * warnings for the bundle. Throws ConverterError for deliberate, explained
 * rejections — the dispatcher never second-guesses this decision.
 */
export async function identifyFormat(
  file: File,
  registry: Map<string, ConverterModule>,
  onProgress: (frac: number, label: string) => void = () => {}
): Promise<IdentifiedFormat> {
  const fileExt = extOf(file.name);
  const detectedExt = await detectFormat(file, fileExt, (e) => registry.has(e));
  let ext = detectedExt || fileExt;
  let mod = registry.get(ext);
  const warnings: string[] = [];

  if (detectedExt && detectedExt !== fileExt && registry.has(detectedExt)) {
    warnings.push(`The file content looks like .${detectedExt}, but its name ends in .${fileExt || '(no extension)'}. Converted using the detected content type.`);
  }

  // Fall back to MIME type when the extension is missing or unknown.
  if (!mod) {
    const mimeExt = extensionForMime(file.type || '');
    if (mimeExt && registry.has(mimeExt)) {
      ext = mimeExt;
      mod = registry.get(mimeExt);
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
      onProgress(0.5, 'Decoding text file');
      return {
        mod: textConv,
        ext,
        warnings: [
          ...warnings,
          `Unknown file type “.${ext}” — decoded as ${probe.encoding} plain text. Verify that this looks right.`,
        ],
      };
    }
    throw new ConverterError(
      `The “.${ext}” format is not supported by the local conversion pipeline.`,
      { hint: 'Supported: PDF, DOCX, PPTX, spreadsheets, images, local HTML, text/data files, EPUB and ZIP. For anything else, open the file and copy the relevant parts.' }
    );
  }

  return { mod, ext, warnings };
}
