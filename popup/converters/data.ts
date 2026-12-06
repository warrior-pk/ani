/**
 * Structured data: JSON (table for flat record arrays), XML (pretty), and
 * YAML/TOML/INI verbatim in fences.
 */
import { decodeText, cleanMd, fence, countWords } from './util.js';
import { parseDom, serializeXml } from './engines.js';

const cell = (v: unknown) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

function jsonToMarkdown(text: string) {
  let parsed: any;
  try {
    parsed = JSON.parse(text);
  } catch (err: any) {
    return {
      markdown: fence('json', cleanMd(text)),
      warnings: [`File is not valid JSON (${err.message}) — shown verbatim.`],
      meta: { kind: 'json' },
    };
  }

  const warnings: string[] = [];
  const parts: string[] = [];

  // A compact table is far more useful to an LLM than 400 near-identical objects.
  if (Array.isArray(parsed) && parsed.length && parsed.every((r) => r && typeof r === 'object' && !Array.isArray(r))) {
    const keys = [...new Set(parsed.flatMap((r) => Object.keys(r)))];
    const isFlat = parsed.every((r) => keys.every((k) => typeof r[k] !== 'object' || r[k] === null));
    if (isFlat && keys.length && keys.length <= 40) {
      const maxRows = Math.min(parsed.length, 200);
      parts.push(`**${parsed.length.toLocaleString()} records** — columns: ${keys.map((k) => `\`${k}\``).join(', ')}`);
      parts.push('');
      const lines = [
        `| ${keys.join(' | ')} |`,
        `| ${keys.map(() => '---').join(' | ')} |`,
      ];
      for (const row of parsed.slice(0, maxRows)) {
        lines.push(`| ${keys.map((k) => cell(row[k]).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')).join(' | ')} |`);
      }
      parts.push(lines.join('\n'));
      if (parsed.length > maxRows) {
        parts.push('');
        parts.push(`> Showing first ${maxRows} of ${parsed.length.toLocaleString()} records.`);
        warnings.push(`Only the first 200 of ${parsed.length.toLocaleString()} JSON records are shown as a table.`);
      }
      return { markdown: parts.join('\n'), warnings, meta: { kind: 'json-table' } };
    }
  }

  let pretty;
  try {
    pretty = JSON.stringify(parsed, null, 2);
  } catch {
    pretty = text;
  }
  parts.push(fence('json', cleanMd(pretty)));
  return { markdown: parts.join('\n'), warnings, meta: { kind: 'json', words: countWords(pretty) } };
}

function xmlToMarkdown(text: string) {
  const warnings: string[] = [];
  const doc = parseDom(text, 'application/xml');
  if (doc.querySelector('parsererror')) {
    warnings.push('File is not well-formed XML — shown verbatim.');
    return { markdown: fence('xml', cleanMd(text)), warnings, meta: { kind: 'xml' } };
  }
  const pretty = serializeXml(doc.documentElement);
  return { markdown: fence('xml', cleanMd(pretty)), warnings, meta: { kind: 'xml' } };
}

export async function convert(file: File, ctx: any) {
  const ext = ctx.ext;
  const { text } = decodeText(await file.arrayBuffer());
  if (ext === 'json') return jsonToMarkdown(text);
  if (ext === 'xml') return xmlToMarkdown(text);
  // yaml / toml / ini / env are already compact and precise.
  return {
    markdown: fence(ext, cleanMd(text)),
    warnings: [],
    meta: { kind: ext },
  };
}

export const extensions = new Set(['json', 'xml', 'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'properties']);
