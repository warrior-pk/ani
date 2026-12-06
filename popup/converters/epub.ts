/** EPUB → Markdown: spine order via container.xml/OPF, chapters via Turndown. */
import { htmlToMarkdown, openZip, parseDom } from './engines.js';
import { ConverterError, cleanMd } from './util.js';

const MAX_ITEMS = 400;

export async function convert(file: File, ctx: any) {
  const zip = await openZip(file, {
    formatLabel: 'EPUB',
    corruptMessage: 'This file is not a readable EPUB.',
  });

  const $ = (xml: string): Document => parseDom(xml, 'application/xml');
  const localAll = (doc: Document | Element, name: string): Element[] =>
    Array.from(doc.getElementsByTagNameNS('*', name));

  // container.xml → OPF path
  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) throw new ConverterError('EPUB container is missing (not a valid EPUB).');
  const containerDoc = $(await containerFile.async('string'));
  const opfPath = localAll(containerDoc, 'rootfile')[0]?.getAttribute('full-path');
  if (!opfPath) throw new ConverterError('Could not locate the EPUB package document.');
  const opfDir = opfPath.includes('/') ? opfPath.replace(/\/[^/]*$/, '/') : '';

  const opfDoc = $(await zip.file(opfPath).async('string'));
  if (opfDoc.querySelector('parsererror')) throw new ConverterError('EPUB package document is malformed.');

  const dc = (name: string) => localAll(opfDoc, name)[0]?.textContent?.trim() || '';
  const bookTitle = dc('title');
  const bookAuthor = dc('creator');
  const metadata = [
    ['Publisher', dc('publisher')],
    ['Language', dc('language')],
    ['Published', dc('date')],
    ['Description', dc('description')],
    ['Identifier', dc('identifier')],
  ].filter(([, value]) => value);

  // manifest id → {href, type}
  const manifest = new Map<string | null, { href: string; type: string }>();
  for (const item of localAll(opfDoc, 'item')) {
    manifest.set(item.getAttribute('id'), {
      href: decodeURIComponent(item.getAttribute('href') || ''),
      type: item.getAttribute('media-type') || '',
    });
  }

  // spine order
  const spineRefs = localAll(opfDoc, 'itemref').map((ir) => ir.getAttribute('idref')).filter(Boolean);
  if (!spineRefs.length) throw new ConverterError('EPUB spine is empty.');

  const warnings: string[] = [];
  const out: string[] = [];
  if (bookTitle) out.push(`# ${bookTitle}`);
  if (bookAuthor) out.push(`*by ${bookAuthor}*`);
  if (metadata.length) out.push(metadata.map(([label, value]) => `**${label}:** ${value}`).join('  \n'));

  let processed = 0;
  for (const idref of spineRefs.slice(0, MAX_ITEMS)) {
    const item = manifest.get(idref);
    if (!item || !/xhtml|html|xml/.test(item.type)) continue;
    const path = opfDir + item.href;
    const f = zip.file(path) || zip.file(item.href); // some books use absolute-ish hrefs
    if (!f) continue;

    ctx.onProgress?.(processed / spineRefs.length, `Chapter ${processed + 1}`);
    let doc;
    try {
      doc = parseDom(await f.async('string'), 'text/html');
    } catch {
      continue;
    }
    for (const el of doc.querySelectorAll('script, style, nav *[hidden]')) el.remove();
    const chapterMd = htmlToMarkdown(doc.body ? doc.body.innerHTML : '');
    if (!chapterMd.trim()) continue;

    processed++;
    // If the chapter carries its own heading, that heading *is* the boundary —
    // don't synthesise a second one. Only label heading-less chapters.
    const hasOwnHeading = /^[#]{1,3}\s/m.test(chapterMd.trimStart().slice(0, 200));
    if (hasOwnHeading) {
      out.push(chapterMd);
    } else {
      const title = (doc.querySelector('h1, h2, title')?.textContent || '').trim();
      out.push(`## ${title || `Chapter ${processed}`}\n\n${chapterMd}`);
    }
  }

  if (spineRefs.length > MAX_ITEMS) {
    warnings.push(`EPUB has ${spineRefs.length} spine items; the first ${MAX_ITEMS} were processed.`);
  }
  if (!processed) throw new ConverterError('No readable chapters found in this EPUB.');

  return {
    markdown: cleanMd(out.join('\n\n---\n\n')),
    warnings,
    meta: { kind: 'epub', chapters: processed, title: bookTitle },
  };
}

export const extensions = new Set(['epub']);
