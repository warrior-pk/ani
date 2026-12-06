/** HTML → Markdown: drop scripts/styles/chrome, keep the readable document. */
import { decodeText, cleanMd, countWords } from './util.js';
import { htmlToMarkdown, parseDom } from './engines.js';

export async function convert(file: File, _ctx?: any) {
  const { text } = decodeText(await file.arrayBuffer());
  const doc = parseDom(text, 'text/html');
  for (const sel of ['script', 'style', 'noscript', 'iframe', 'nav', 'footer', 'aside', 'form', 'link', 'meta']) {
    for (const el of doc.querySelectorAll(sel)) el.remove();
  }
  const title = (doc.title || '').trim();
  let md = '';
  const warnings: string[] = [];
  try {
    md = htmlToMarkdown(doc.body ? doc.body.innerHTML : text);
  } catch (err: any) {
    // Deeply nested pages can exceed a converter's recursion limit. Keep the
    // readable text instead of failing the whole file on formatting alone.
    const message = String(err?.message || err);
    if (!/recursion|stack|maximum call/i.test(message)) throw err;
    md = (doc.body?.innerText || doc.body?.textContent || '').trim();
    warnings.push('HTML nesting exceeded Markdown conversion limits; extracted readable plain text instead.');
  }
  const out = title ? `# ${title}\n\n${md}` : md;
  return {
    markdown: cleanMd(out),
    warnings,
    meta: { kind: 'html', words: countWords(md) },
  };
}

export const extensions = new Set(['html', 'htm', 'xhtml']);
