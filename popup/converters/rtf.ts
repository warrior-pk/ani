/** RTF → plain text via a small reader (groups, destinations, \uN, \'hh, \par). */
import { ConverterError, cleanMd } from './util.js';

const SKIP_DESTS = new Set([
  'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer',
  'headerf', 'footerf', 'headerl', 'headerr', 'footnote', 'xmlnstbl', 'listtable',
  'listoverridetable', 'rsidtbl', 'generator', 'themedata', 'datastore', 'latentstyles',
  'field', 'shpinst', 'shprslt', 'shptxt',
]);

export async function convert(file: File, _ctx?: any) {
  const src = new TextDecoder('latin1').decode(await file.arrayBuffer());
  if (!/^\s*[{]/.test(src)) {
    throw new ConverterError('This file is not a valid RTF document.');
  }

  const out: string[] = [];
  const stack: Array<{ skip: boolean; star?: boolean }> = [{ skip: false }];
  let skipping = false;
  let i = 0;

  while (i < src.length) {
    const ch = src[i];
    if (ch === '{') {
      stack.push({ skip: skipping, star: false });
      i++;
    } else if (ch === '}') {
      const frame = stack.pop();
      if (frame && frame.star) skipping = frame.skip;
      if (stack.length) skipping = stack[stack.length - 1].skip;
      i++;
    } else if (ch === '\\') {
      i++;
      const c = src[i];
      if (c === '*') {
        // Destination group — skip its content unless it's a known-good one.
        const frame = stack[stack.length - 1];
        frame.star = true;
        const word = readWord(src, i + 1).word;
        if (SKIP_DESTS.has(word)) skipping = true;
        i++;
      } else if (c === '\\' || c === '{' || c === '}') {
        if (!skipping) out.push(c);
        i++;
      } else if (c === "'") {
        const hex = src.substr(i + 1, 2);
        if (!skipping) out.push(cp1252(parseInt(hex, 16)));
        i += 3;
      } else if (c === 'u') {
        const m = src.substr(i + 1).match(/^(-?\d+)\??/);
        if (m) {
          const code = Number(m[1]);
          if (!skipping && code >= 0) out.push(String.fromCharCode(code));
          i += 1 + m[1].length + (m[0].endsWith('?') ? 1 : 0);
        } else i++;
      } else if (c === 'p' && src.substr(i + 1, 2) === 'ar') {
        if (!skipping) out.push('\n\n');
        i += 3;
      } else if (c === 'l' && src.substr(i + 1, 3) === 'ine') {
        if (!skipping) out.push('\n');
        i += 4;
      } else if (c === 't' && src.substr(i + 1, 2) === 'ab') {
        if (!skipping) out.push('\t');
        i += 3;
      } else if (/[a-zA-Z]/.test(c)) {
        const { next } = readWord(src, i);
        i = next;
      } else {
        i++;
      }
    } else {
      if (!skipping && ch !== '\r' && ch !== '\n') out.push(ch);
      i++;
    }
  }

  const text = cleanMd(
    out
      .join('')
      .replace(/[ \t]{3,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );

  if (text.replace(/\s/g, '').length < 20) {
    throw new ConverterError('No readable text found in this RTF.');
  }

  return {
    markdown:
      '> **Warning:** **Best-effort extraction from RTF** — formatting is not preserved.\n\n' + text,
    warnings: ['RTF converted to plain text only; formatting and tables were dropped.'],
    meta: { kind: 'rtf' },
  };
}

function readWord(src: string, i: number) {
  let j = i;
  while (j < src.length && /[a-zA-Z]/.test(src[j])) j++;
  const word = src.slice(i, j);
  if (src[j] === '-' && /\d/.test(src[j + 1] || '')) {
    while (j < src.length && /[-\d]/.test(src[j])) j++;
  } else if (/\d/.test(src[j] || '')) {
    while (j < src.length && /\d/.test(src[j])) j++;
  }
  if (src[j] === ' ') j++; // the space after a control word is consumed
  return { word: word.toLowerCase(), next: j };
}

const CP1252_HIGH: Record<number, string> = {
  0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡',
  0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž',
  0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—',
  0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ',
};

const cp1252 = (b: number) => CP1252_HIGH[b] || String.fromCharCode(b);

export const extensions = new Set(['rtf']);
