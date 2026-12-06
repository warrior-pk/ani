/**
 * Shared converter utilities. Every converter exports `convert(file, ctx)` and
 * returns `{ markdown, warnings, meta }` or throws `ConverterError`; `ctx`
 * carries settings, progress, and shared engines.
 */

export class ConverterError extends Error {
  hint: string;

  constructor(message: string, opts: { hint?: string } = {}) {
    super(message);
    this.name = 'ConverterError';
    this.hint = opts.hint || '';
  }
}

export const MAX_FILE_BYTES = 150 * 1024 * 1024; // hard safety valve

export function decodeText(buffer: ArrayBuffer | Uint8Array) {
  const u8 = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
    return { text: new TextDecoder('utf-8').decode(u8.subarray(3)), encoding: 'UTF-8' };
  }
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
    return { text: new TextDecoder('utf-16le').decode(u8.subarray(2)), encoding: 'UTF-16LE' };
  }
  if (u8.length >= 2 && u8[0] === 0xfe && u8[1] === 0xff) {
    return { text: new TextDecoder('utf-16be').decode(u8.subarray(2)), encoding: 'UTF-16BE' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(u8), encoding: 'UTF-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(u8), encoding: 'Windows-1252 (assumed)' };
  }
}

export function fmtBytes(n: number) {
  if (!Number.isFinite(n)) return '?';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function countWords(text: string) {
  const m = text.trim().match(/[\p{L}\p{N}'’-]+/gu);
  return m ? m.length : 0;
}

/** Normalise whitespace without losing content. */
export function cleanMd(md: string) {
  return md
    .split('\n')
    .map((l: string) => l.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{4,}/g, '\n\n\n');
}

/** Wrap text in a fenced code block that survives embedded backticks. */
export function fence(lang: string, text: string) {
  const ticks = '```';
  let open = ticks;
  while (new RegExp(`(^|\\n)${open}`).test(text) || text.includes(open)) {
    open += '`';
  }
  return `${open}${lang}\n${text}\n${open}`;
}

const escapeCell = (v: unknown) =>
  String(v ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\r?\n/g, ' <br> ')
    .trim();

/** Render rows as a GFM table, capped by rows and columns. */
export function mdTable(rows: unknown[][], { maxRows = 500, maxCols = 40 } = {}) {
  const warnings: string[] = [];
  // Drop trailing all-empty rows/cols.
  while (rows.length && rows[rows.length - 1].every((c: unknown) => !String(c ?? '').trim())) rows.pop();
  if (!rows.length) return { markdown: '_(empty table)_', warnings, rowCount: 0 };

  let width = Math.max(...rows.map((r: unknown[]) => r.length));
  if (width > maxCols) {
    warnings.push(`Table had ${width} columns; showing the first ${maxCols}.`);
    width = maxCols;
  }

  const total = rows.length - 1; // exclude header
  let shown = rows;
  if (rows.length > maxRows) {
    shown = rows.slice(0, maxRows);
    warnings.push(`Table had ${total} data rows; showing the first ${maxRows - 1}.`);
  }

  const header = shown[0].slice(0, width).map((c: unknown, i: number) => escapeCell(c) || `Column ${i + 1}`);
  const body = shown.slice(1).map((r: unknown[]) => {
    const cells: string[] = [];
    for (let i = 0; i < width; i++) cells.push(escapeCell(r[i]));
    return cells;
  });

  const lines = [
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...body.map((r: string[]) => `| ${r.join(' | ')} |`),
  ];
  return { markdown: lines.join('\n'), warnings, rowCount: total };
}

/** Hard truncation with an explicit, honest marker. */
export function truncateText(text: string, limit: number) {
  const max = Number(limit) || Infinity;
  if (text.length <= max) return { text, truncated: false };
  const cut = text.slice(0, max);
  // Try not to cut mid-line.
  const lastBreak = cut.lastIndexOf('\n');
  const safeCut = lastBreak > max * 0.9 ? cut.slice(0, lastBreak) : cut;
  return {
    text:
      safeCut +
      `\n\n> **Warning:** *[Truncated to fit the chat input: showing ${safeCut.length.toLocaleString()} of ${text.length.toLocaleString()} characters. The full version is in your clipboard if you use Copy Markdown.]*`,
    truncated: true,
  };
}
