/**
 * Merge per-file conversion results into one Markdown bundle. Every file gets
 * an identical section shape — heading, metadata table, warnings, content,
 * end marker — so all formats stay consistent and the model can parse file
 * boundaries mechanically. The table carries the same core fields for every
 * file (name, extension, type, words, characters, OCR status) plus only the
 * extra rows that file kind actually has.
 */
import { cleanMd, truncateText } from './converters/util.js';
import type { ExtensionSettings } from './settings.js';
import type { BatchEntry } from './converters/index.js';

const FILE_KIND_LABELS: Record<string, string> = {
  pdf: 'PDF document',
  docx: 'Word document',
  spreadsheet: 'Spreadsheet',
  slides: 'Slide deck',
  image: 'Image (OCR)',
  svg: 'Vector image',
  csv: 'Table (CSV)',
  json: 'JSON data',
  'json-table': 'JSON records',
  yaml: 'YAML data',
  yml: 'YAML data',
  toml: 'TOML config',
  ini: 'Config file',
  env: 'Environment config',
  xml: 'XML data',
  html: 'Web page',
  epub: 'E-book',
  archive: 'Archive',
  rtf: 'RTF document',
  text: 'Text',
};

interface LabeledResult {
  error?: unknown;
  markdown?: string;
  warnings?: string[];
  meta?: {
    kind?: string;
    pages?: unknown;
    ocrPages?: unknown;
    sheets?: unknown;
    slides?: unknown;
    tables?: unknown;
    chapters?: unknown;
    title?: unknown;
    entries?: unknown;
    total?: unknown;
    rows?: unknown;
    dims?: unknown;
    ocr?: unknown;
    confidence?: unknown;
  };
  stats?: { words?: unknown; chars?: unknown };
  file: { name: string };
}

const kindLabel = (r: LabeledResult): string => FILE_KIND_LABELS[r.meta?.kind || ''] || 'file';

/**
 * File names are rendered inside Markdown code spans, where backslash
 * escapes print literally. Sanitise the one character that would break a
 * span (the backtick) instead of backslash-escaping.
 */
const escapeName = (name: string): string => name.replace(/`/g, "'");

/** Table cells must not contain raw pipes or newlines. */
const cell = (value: string): string =>
  value.replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');

const extOfFile = (name: string): string => {
  const m = /\.([a-z0-9]+)$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
};

const asCount = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const fmtWords = (value: unknown): string => {
  const n = asCount(value);
  return n === null ? '—' : `~${Math.round(n).toLocaleString('en-US')}`;
};

const fmtChars = (value: unknown): string => {
  const n = asCount(value);
  return n === null ? '—' : Math.round(n).toLocaleString('en-US');
};

/**
 * Uniform OCR status for every file: a confidence score when local OCR ran,
 * otherwise an explicit N/A so the field is never ambiguously absent.
 */
function ocrField(r: LabeledResult): string {
  const meta = r.meta || {};
  if (meta.kind === 'image') {
    if (meta.ocr === true) {
      const confidence = asCount(meta.confidence);
      return confidence === null ? 'Yes (local OCR)' : `${Math.round(confidence)}% confidence`;
    }
    return 'N/A';
  }
  if (meta.kind === 'svg' || meta.kind === undefined) return 'N/A';
  const ocrPages = asCount(meta.ocrPages);
  if (ocrPages !== null && ocrPages > 0) {
    const pages = asCount(meta.pages);
    return `${ocrPages.toLocaleString('en-US')} of ${pages === null ? '?' : pages.toLocaleString('en-US')} pages (local OCR)`;
  }
  return 'N/A';
}

/** Extra rows only for the file kinds that actually have them. */
function extraRows(r: LabeledResult): Array<[string, string]> {
  const meta = r.meta || {};
  const rows: Array<[string, string]> = [];
  if (typeof meta.title === 'string' && meta.title.trim()) rows.push(['Title', meta.title.trim()]);
  const pages = asCount(meta.pages);
  if (pages !== null) rows.push(['Pages', pages.toLocaleString('en-US')]);
  const sheets = asCount(meta.sheets);
  if (sheets !== null) rows.push(['Sheets', sheets.toLocaleString('en-US')]);
  const slides = asCount(meta.slides);
  if (slides !== null) rows.push(['Slides', slides.toLocaleString('en-US')]);
  const tables = asCount(meta.tables);
  if (tables !== null) rows.push(['Tables', tables.toLocaleString('en-US')]);
  const chapters = asCount(meta.chapters);
  if (chapters !== null) rows.push(['Chapters', chapters.toLocaleString('en-US')]);
  const csvRows = asCount(meta.rows);
  if (csvRows !== null) rows.push(['Rows', csvRows.toLocaleString('en-US')]);
  if (typeof meta.dims === 'string' && meta.dims.trim()) rows.push(['Dimensions', meta.dims.trim()]);
  const entries = asCount(meta.entries);
  if (entries !== null) {
    const total = asCount(meta.total);
    rows.push([
      'Files inside',
      total !== null && total > entries
        ? `${entries.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}`
        : entries.toLocaleString('en-US'),
    ]);
  }
  return rows;
}

export interface AssembledBundle {
  full: string;
  insertText: string;
  truncated: boolean;
  stats: { files: number; failed: number; words: number; chars: number; tokensEst: number };
}

function fileSection(r: LabeledResult, idx: number, total: number): string {
  const name = r.file.name;
  const ext = extOfFile(name);
  const rows: Array<[string, string]> = [
    ['File name', `\`${escapeName(name)}\``],
    ['Extension', ext ? `\`${ext}\`` : '—'],
    ['Type', kindLabel(r)],
    ['Words', fmtWords(r.stats?.words)],
    ['Characters', fmtChars(r.stats?.chars)],
    ['OCR', ocrField(r)],
    ...extraRows(r),
  ];
  const table = [
    '| Field | Value |',
    '| --- | --- |',
    ...rows.map(([k, v]) => `| ${k} | ${cell(v)} |`),
  ].join('\n');

  const warnings = ((r.warnings || []) as string[])
    .slice(0, 6)
    .map((w: string) => `> **Warning:** ${w}`)
    .join('\n');

  const parts = [
    '---',
    '',
    `## File ${idx + 1} of ${total}: \`${escapeName(name)}\``,
    '',
    table,
  ];
  if (warnings) parts.push('', warnings);
  parts.push('', (r.markdown || '').trim(), '', `*[end of file ${idx + 1} of ${total}]*`);
  return parts.join('\n');
}

export function assemble(
  results: Array<LabeledResult | BatchEntry>,
  settings: Pick<ExtensionSettings, 'insertLimit'>
): AssembledBundle {
  const okResults = results.filter((r) => !r.error && (r as LabeledResult).markdown);
  const failed = results.filter((r) => r.error);

  const headerLines: string[] = [];
  headerLines.push(
    `Below is the content of ${okResults.length} local file${okResults.length === 1 ? '' : 's'}, converted to Markdown by the **ani** browser extension. Original file names and document boundaries are preserved.`
  );
  if (failed.length) {
    headerLines.push('');
    headerLines.push(
      `> **Warning:** ${failed.length} file${failed.length === 1 ? '' : 's'} could not be extracted: ${failed
        .map((r) => `\`${r.file.name}\``)
        .join(', ')} — ask me to attach or re-share those manually if needed.`
    );
  }

  const sections = okResults.map((r, idx) => fileSection(r as LabeledResult, idx, okResults.length));

  const full = cleanMd(headerLines.join('\n') + '\n\n' + sections.join('\n\n')).trim();

  const { text: insertText, truncated } = truncateText(full, settings.insertLimit);

  const chars = full.length;
  return {
    full,
    insertText,
    truncated,
    stats: {
      files: okResults.length,
      failed: failed.length,
      words: okResults.reduce((n, r) => n + (asCount((r.stats as { words?: unknown } | undefined)?.words) || 0), 0),
      chars,
      tokensEst: Math.round(chars / 4),
    },
  };
}
