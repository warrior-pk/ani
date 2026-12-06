#!/usr/bin/env node
/**
 * Node test-suite for the conversion pipeline.
 *
 * Runs the real converter modules (the same files the extension loads)
 * against generated fixtures, using Node builds of the same engines where
 * they are runtime-agnostic (JSZip, SheetJS, mammoth, Turndown) and a jsdom
 * DOM for parsing. Browser-only paths (pdf.js worker, Tesseract OCR) are
 * covered by tools/test/harness.html under headless Chromium instead.
 *
 * Usage: node tools/test/run-tests.mjs
 * Run from the repo root with access to /tmp/opencode/vendor-stage
 * (see tools/update-vendors.mjs to recreate it).
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const root = join(projectRoot, 'build');

/* ------------------------------------------------------------------ */
/* Environment: register Node vendor adapters through engines.js seam  */
/* ------------------------------------------------------------------ */

const requireRoot = createRequire(join(projectRoot, 'package.json'));
const { JSDOM } = requireRoot('jsdom');
const dom = new JSDOM('<!doctype html><html><body></body></html>');

// Evaluate the committed browser UMD bundles in the current V8 realm so
// `ArrayBuffer` / `Uint8Array` / `Promise` instances share prototypes, while
// restoring `globalThis` afterwards so no `window.*` globals leak.
const loadUmdExport = (relPath, globalKey) => {
  const prevWindow = globalThis.window;
  const prevSelf = globalThis.self;
  const sandbox = Object.create(globalThis);
  globalThis.window = sandbox;
  globalThis.self = sandbox;
  try {
    const fn = new Function(
      'window',
      'self',
      'global',
      `${readFileSync(join(root, relPath), 'utf8')}\n;return typeof ${globalKey} !== 'undefined' ? ${globalKey} : (window[${JSON.stringify(globalKey)}] || globalThis[${JSON.stringify(globalKey)}]);`
    );
    return fn(sandbox, sandbox, sandbox);
  } finally {
    delete globalThis[globalKey];
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
    if (prevSelf === undefined) delete globalThis.self;
    else globalThis.self = prevSelf;
  }
};

const XLSX = loadUmdExport('vendor/xlsx/xlsx.full.min.js', 'XLSX');
const JSZip = loadUmdExport('vendor/jszip/jszip.min.js', 'JSZip');
const mammoth = loadUmdExport('vendor/mammoth/mammoth.browser.min.js', 'mammoth');
const TurndownService = loadUmdExport('vendor/turndown/turndown.js', 'TurndownService');
const turndownPluginGfm = loadUmdExport('vendor/turndown/turndown-plugin-gfm.js', 'turndownPluginGfm');

const { registerEngines, ocrImage, renderToCanvas } = await import(join(root, 'popup', 'converters', 'engines.js'));
registerEngines({
  XLSX,
  JSZip,
  mammoth,
  TurndownService,
  turndownPluginGfm,
  DOMParser: dom.window.DOMParser,
  XMLSerializer: dom.window.XMLSerializer,
});

/* ------------------------------------------------------------------ */
/* Imports                                                             */
/* ------------------------------------------------------------------ */

const util = await import(join(root, 'popup', 'converters', 'util.js'));
const textConv = await import(join(root, 'popup', 'converters', 'text.js'));
const dataConv = await import(join(root, 'popup', 'converters', 'data.js'));
const csvConv = await import(join(root, 'popup', 'converters', 'csv.js'));
const xlsxConv = await import(join(root, 'popup', 'converters', 'xlsx.js'));
const docxConv = await import(join(root, 'popup', 'converters', 'docx.js'));
const pptxConv = await import(join(root, 'popup', 'converters', 'pptx.js'));
const epubConv = await import(join(root, 'popup', 'converters', 'epub.js'));
const zipConv = await import(join(root, 'popup', 'converters', 'zip.js'));
const rtfConv = await import(join(root, 'popup', 'converters', 'rtf.js'));
const imageConv = await import(join(root, 'popup', 'converters', 'image.js'));
const { convertFile, convertBatch } = await import(join(root, 'popup', 'converters', 'index.js'));
const { assemble } = await import(join(root, 'popup', 'assemble.js'));
const { encodeBatchChunks, createChunkStore } = await import(join(root, 'popup', 'chunk-codec.js'));

const { ConverterError, mdTable, fence, decodeText, truncateText } = util;

/* ------------------------------------------------------------------ */
/* Tiny test framework                                                 */
/* ------------------------------------------------------------------ */

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed++;
    failures.push([name, err]);
    console.log(`  FAIL ${name}\n      ${err.message.split('\n')[0]}`);
  }
}

const assert = (cond, msg) => {
  if (!cond) throw new Error(msg || 'assertion failed');
};
const eq = (actual, expected, msg) => {
  if (actual !== expected) {
    throw new Error(`${msg || 'mismatch'}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
};
const includes = (hay, needle, msg) => {
  if (!hay.includes(needle)) {
    throw new Error(`${msg || 'missing'}: expected to include ${JSON.stringify(needle)}\n---\n${String(hay).slice(0, 400)}`);
  }
};

console.log('\n— conversion history —');

const historyStorage = { conversionHistory: {}, settings: {} };
globalThis.chrome = {
  storage: {
    local: {
      async get(key) {
        return { [key]: historyStorage[key] };
      },
      async set(values) {
        Object.assign(historyStorage, values);
      },
    },
  },
};
const history = await import(join(root, 'popup', 'history.js'));
const settingsApi = await import(join(root, 'popup', 'settings.js'));

await test('site settings resolve global defaults and per-site overrides', async () => {
  const globalOnly = settingsApi.resolveSettingsForSite(settingsApi.DEFAULT_SETTINGS, 'chatgpt');
  eq(globalOnly.insertLimit, 120000);

  const overridden = settingsApi.resolveSettingsForSite({
    ...settingsApi.DEFAULT_SETTINGS,
    insertLimit: 250000,
    insertLimitBySite: { gemini: 50000 },
  }, 'gemini');
  eq(overridden.insertLimit, 50000);
  const otherSite = settingsApi.resolveSettingsForSite({
    ...settingsApi.DEFAULT_SETTINGS,
    insertLimit: 250000,
    insertLimitBySite: { gemini: 50000 },
  }, 'claude');
  eq(otherSite.insertLimit, 250000);
});

await test('legacy manual theme settings no longer affect automatic appearance', async () => {
  await settingsApi.saveSettings({ ...settingsApi.DEFAULT_SETTINGS, themeMode: 'dark', themeModeBySite: { gemini: 'light' } });
  const settings = await settingsApi.loadSettings();
  eq(Object.hasOwn(settings, 'themeMode'), false);
  eq(Object.hasOwn(settings, 'themeModeBySite'), false);
  await settingsApi.saveSettings(settingsApi.DEFAULT_SETTINGS);
});

await test('saving conversion history retains only versioned Markdown entries per site', async () => {
  await history.clearHistory('chatgpt');
  const entry = await history.saveHistoryEntry('chatgpt', '# Notes', 1234);
  eq(entry.schemaVersion, 1);
  eq(entry.createdAt, 1234);
  eq(entry.siteId, 'chatgpt');
  eq(entry.md, '# Notes');
  eq((await history.loadHistory('chatgpt')).length, 1);
});

await test('conversion history keeps the newest ten entries for each site', async () => {
  await history.clearHistory('chatgpt');
  for (let i = 0; i < 11; i++) await history.saveHistoryEntry('chatgpt', `entry ${i}`, i + 1);
  const entries = await history.loadHistory('chatgpt');
  eq(entries.length, 10);
  eq(entries[0].md, 'entry 10');
  eq(entries[9].md, 'entry 1');
});

await test('conversion history uses global limits and per-site overrides', async () => {
  await settingsApi.saveSettings({
    ...settingsApi.DEFAULT_SETTINGS,
    historyLimit: 5,
    historyLimitBySite: { gemini: 1 },
  });
  try {
    await history.clearHistory('chatgpt');
    await history.clearHistory('gemini');
    for (let i = 0; i < 7; i++) {
      await history.saveHistoryEntry('chatgpt', `global ${i}`, i + 1);
      await history.saveHistoryEntry('gemini', `override ${i}`, i + 1);
    }
    const globalEntries = await history.loadHistory('chatgpt');
    const siteEntries = await history.loadHistory('gemini');
    eq(globalEntries.length, 5);
    eq(globalEntries[0].md, 'global 6');
    eq(globalEntries[4].md, 'global 2');
    eq(siteEntries.length, 1);
    eq(siteEntries[0].md, 'override 6');
    await settingsApi.saveSettings({
      ...settingsApi.DEFAULT_SETTINGS,
      historyLimit: 1,
      historyLimitBySite: { gemini: 1 },
    });
    await history.pruneHistoryToLimits();
    eq((await history.loadHistory('chatgpt')).length, 1);
    eq((await history.loadHistory('chatgpt'))[0].md, 'global 6');
  } finally {
    await settingsApi.saveSettings(settingsApi.DEFAULT_SETTINGS);
    await history.clearHistory('chatgpt');
    await history.clearHistory('gemini');
  }
});

await test('history entries record source filenames for the popup list', async () => {
  await history.clearHistory('chatgpt');
  const entry = await history.saveHistoryEntry('chatgpt', '## File 1 of 1: `a.pdf`\n\nbody', 100, ['a.pdf']);
  eq(entry && entry.files && entry.files.join(','), 'a.pdf');
  const multi = await history.saveHistoryEntry('chatgpt', 'bundle', 101, ['a.pdf', 'b.csv']);
  eq(multi && multi.files && multi.files.join(','), 'a.pdf,b.csv');
  const loaded = await history.loadHistory('chatgpt');
  eq(loaded[0].files && loaded[0].files.join(','), 'a.pdf,b.csv');
});

await test('historyFiles prefers stored names, parses headings, falls back empty', () => {
  eq(history.historyFiles({ md: 'x', files: ['a.pdf', 'b.csv'] }).join(','), 'a.pdf,b.csv');
  eq(history.historyFiles({ md: '## File 1 of 2: `a.pdf`\n\n## File 2 of 2: `b.csv`' }).join(','), 'a.pdf,b.csv');
  eq(history.historyFiles({ md: 'Below is the content of 1 local file' }).length, 0);
  eq(history.historyFiles({ md: '# Notes' }).length, 0);
});

await test('history filenames are sanitized and old entries still load', async () => {
  await history.clearHistory('gemini');
  const dirty = await history.saveHistoryEntry('gemini', 'Hello', 50, ['ok.txt', '', 42, '  spaced.txt  ']);
  eq(dirty && dirty.files && dirty.files.join(','), 'ok.txt,spaced.txt');
  const plain = await history.saveHistoryEntry('gemini', '# Notes', 51);
  eq(plain && plain.files, undefined);
  const loaded = await history.loadHistory('gemini');
  eq(loaded.length, 2);
  await history.clearHistory('gemini');
});

await test('history entries carry stable ids and load by id', async () => {
  await history.clearHistory('chatgpt');
  const entry = await history.saveHistoryEntry('chatgpt', '# Titled', 200, ['report.pdf']);
  assert(typeof entry.id === 'string' && entry.id.length > 0, 'entry should have an id');
  const found = await history.loadHistoryEntryById(entry.id);
  eq(found && found.md, '# Titled');
  eq(await history.loadHistoryEntryById('missing-id'), null);
});

await test('history titles and filenames derive from files and date', async () => {
  const titled = history.historyTitle({ createdAt: 0, md: '# x', files: ['report.pdf'] });
  includes(titled, 'report.pdf');
  const untitled = history.historyTitle({ createdAt: 0, md: '# x' });
  includes(untitled, 'Markdown');
  eq(history.historyFilename({ createdAt: 0, md: '# x', files: ['dir/report.pdf'] }), 'report.md');
  eq(history.historyFilename({ createdAt: 0, md: '# x' }), 'markdown.md');
});

await test('legacy history entries without ids are backfilled', async () => {
  await history.clearHistory('gemini');
  historyStorage.conversionHistory = {
    chatgpt: [],
    gemini: [{ schemaVersion: 1, createdAt: 5, siteId: 'gemini', md: 'legacy body' }],
    claude: [],
  };
  const loaded = await history.loadHistory('gemini');
  eq(loaded.length, 1);
  assert(typeof loaded[0].id === 'string' && loaded[0].id.length > 0, 'legacy entry should gain an id');
  const stored = historyStorage.conversionHistory.gemini;
  assert(typeof stored[0].id === 'string' && stored[0].id.length > 0, 'backfilled id should persist');
  await history.clearHistory('gemini');
});

await test('markdown viewer renders sanitized HTML with fallback', async () => {
  const markdown = await import(join(root, 'popup', 'markdown.js'));
  const fallback = markdown.renderMarkdown('# Title <script>alert(1)</script>');
  includes(fallback, '<pre>');
  assert(!fallback.includes('<script>'), 'fallback must escape raw HTML');
  markdown.registerMarkdownEngines({
    marked: { parse: (md) => `<h1>${md}</h1>` },
    purify: { sanitize: (html) => html.replace(/<script[\s\S]*?<\/script>/g, '') },
  });
  try {
    eq(markdown.renderMarkdown('# Hi'), '<h1># Hi</h1>');
    eq(markdown.renderMarkdown('x<script>alert(1)</script>y'), '<h1>xy</h1>');
  } finally {
    markdown.registerMarkdownEngines({ marked: null, purify: null });
  }
});
await test('clearing one site leaves other sites and empty Markdown is not saved', async () => {
  await history.saveHistoryEntry('claude', 'Claude notes', 20);
  await history.clearHistory('chatgpt');
  await history.saveHistoryEntry('gemini', '', 21);
  const entries = await history.loadHistory('all');
  eq(entries.length, 1);
  eq(entries[0].siteId, 'claude');
  eq((await history.loadHistory('chatgpt')).length, 0);
});

const file = (name, content, type = 'application/octet-stream') => {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  return new File([bytes], name, { type });
};

const CTX = (ext, settings = { ocrEnabled: false }) => ({ ext, mime: '', settings, onProgress: () => {}, depth: 0 });

console.log('\n— util.js —');

await test('mdTable renders header + rows, escapes pipes', () => {
  const { markdown, rowCount } = mdTable([['Name', 'Note'], ['A|B', 'line1\nline2'], ['C', 'D']]);
  includes(markdown, '| Name | Note |');
  includes(markdown, '| A\\|B | line1 <br> line2 |');
  eq(rowCount, 2);
});

await test('mdTable caps rows/cols with warnings', () => {
  const rows = [['h']];
  for (let i = 0; i < 600; i++) rows.push(Array.from({ length: 50 }, () => `v${i}`));
  const { markdown, warnings } = mdTable(rows, { maxRows: 10, maxCols: 5 });
  eq(markdown.split('\n').length, 11); // header + separator + 9 data rows
  eq(warnings.length, 2);
});

await test('fence survives embedded triple backticks', () => {
  const out = fence('', 'code\n```\nmore');
  eq(out.split('````').length - 1, 2);
});

await test('decodeText handles BOM + UTF-16LE', () => {
  const utf16 = new Uint8Array([0xff, 0xfe, ...[...'héllo'].flatMap((c) => [c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8])]);
  eq(decodeText(utf16).text, 'héllo');
  eq(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 104, 105])).text, 'hi');
});

await test('truncateText marks truncation honestly', () => {
  const { text, truncated } = truncateText('a'.repeat(200), 100);
  eq(truncated, true);
  includes(text, 'Truncated');
  includes(text, '200');
});

console.log('\n— text.js —');

await test('plain text converts verbatim', async () => {
  const r = await textConv.convert(file('notes.txt', 'Line one\nLine two'), CTX('txt'));
  includes(r.markdown, 'Line one');
  eq(r.warnings.length, 0);
});

console.log('\n— data.js —');

await test('JSON array of records → table + column list', async () => {
  const json = JSON.stringify([{ name: 'Ada', role: 'engineer' }, { name: 'Grace', role: 'admiral' }]);
  const r = await dataConv.convert(file('people.json', json), CTX('json'));
  includes(r.markdown, '2 records');
  includes(r.markdown, '`name`');
  includes(r.markdown, '| Ada | engineer |');
});

await test('JSON object → fenced pretty JSON', async () => {
  const r = await dataConv.convert(file('cfg.json', '{"a":1}'), CTX('json'));
  includes(r.markdown, '```json');
  includes(r.markdown, '"a": 1');
});

await test('invalid JSON → verbatim + warning', async () => {
  const r = await dataConv.convert(file('broken.json', '{oops'), CTX('json'));
  eq(r.warnings.length, 1);
  includes(r.markdown, '{oops');
});

await test('valid XML → pretty-fenced', async () => {
  const r = await dataConv.convert(file('s.xml', '<root><a>1</a></root>'), CTX('xml'));
  includes(r.markdown, '```xml');
  eq(r.warnings.length, 0);
});

console.log('\n— csv.js —');

await test('CSV handles quotes and pipes', async () => {
  const csv = 'name,note\n"Smith, John","he said | wow"\n"Jane","ok"';
  const r = await csvConv.convert(file('t.csv', csv), CTX('csv'));
  includes(r.markdown, '| Smith, John | he said \\| wow |');
  includes(r.markdown, '| Jane | ok |');
});

console.log('\n— xlsx.js —');

await test('multi-sheet workbook → per-sheet tables', async () => {
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet([['Item', 'Qty'], ['Widget', 10], ['Gadget', 5]]);
  const ws2 = XLSX.utils.aoa_to_sheet([['Score'], [99]]);
  XLSX.utils.book_append_sheet(wb, ws1, 'Inventory');
  XLSX.utils.book_append_sheet(wb, ws2, 'Scores');
  const bytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  const r = await xlsxConv.convert(file('book.xlsx', bytes), CTX('xlsx'));
  includes(r.markdown, '### Sheet: Inventory');
  includes(r.markdown, '| Widget | 10 |');
  includes(r.markdown, '### Sheet: Scores');
});

console.log('\n— docx.js —');

const MINIMAL_DOCX = () => {
  const zip = new JSZip();
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`
  );
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
<w:body>
<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Quarterly Report</w:t></w:r></w:p>
<w:p><w:r><w:t>Revenue is up 40%.</w:t></w:r></w:p>
<w:tbl>
<w:tr><w:tc><w:p><w:r><w:t>Region</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Sales</w:t></w:r></w:p></w:tc></w:tr>
<w:tr><w:tc><w:p><w:r><w:t>EU</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>120</w:t></w:r></w:p></w:tc></w:tr>
</w:tbl>
</w:body>
</w:document>`
  );
  return zip.generateAsync({ type: 'arraybuffer' });
};

await test('DOCX → headings, paragraphs and GFM table', async () => {
  const bytes = await MINIMAL_DOCX();
  const r = await docxConv.convert(file('report.docx', bytes), CTX('docx'));
  includes(r.markdown, '# Quarterly Report', 'heading1 becomes h1');
  includes(r.markdown, 'Revenue is up 40%.');
  includes(r.markdown, '| Region | Sales |');
  includes(r.markdown, '| EU | 120 |');
});

console.log('\n— pptx.js —');

const MINIMAL_PPTX = async () => {
  const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const zip = new JSZip();
  zip.file(
    'ppt/slides/slide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld ${NS}>
<p:cSld><p:spTree>
<p:sp><p:nvSpPr><p:cNvPr id="1" name=""/><p:cNvSpPr/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
<p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Company Update</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="2" name=""/><p:cNvSpPr/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
<p:spPr/><p:txBody><a:bodyPr/>
<a:p><a:r><a:t>We shipped v2.</a:t></a:r></a:p>
<a:p><a:r><a:t>More soon.</a:t></a:r></a:p>
</p:txBody></p:sp>
</p:spTree></p:cSld></p:sld>`
  );
  zip.file(
    'ppt/slides/slide2.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld ${NS}>
<p:cSld><p:spTree>
<p:sp><p:nvSpPr><p:cNvPr id="3" name=""/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Roadmap slide without placeholders</a:t></a:r></a:p></p:txBody></p:sp>
</p:spTree></p:cSld></p:sld>`
  );
  zip.file(
    'ppt/notesSlides/notesSlide1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes ${NS}>
<p:cSld><p:spTree>
<p:sp><p:nvSpPr><p:cNvPr id="4" name=""/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum"/></p:nvPr></p:nvSpPr>
<p:spPr/><p:txBody><a:p><a:r><a:t>1</a:t></a:r></a:p></p:txBody></p:sp>
<p:sp><p:nvSpPr><p:cNvPr id="5" name=""/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
<p:spPr/><p:txBody><a:bodyPr/><a:p><a:r><a:t>Mention shipping velocity.</a:t></a:r></a:p></p:txBody></p:sp>
</p:spTree></p:cSld></p:notes>`
  );
  return zip.generateAsync({ type: 'arraybuffer' });
};

await test('PPTX → slides with titles, body, speaker notes', async () => {
  const bytes = await MINIMAL_PPTX();
  const r = await pptxConv.convert(file('deck.pptx', bytes), CTX('pptx'));
  includes(r.markdown, '## Slide 1 — Company Update');
  includes(r.markdown, 'We shipped v2.');
  includes(r.markdown, '> **Notes:** Mention shipping velocity.');
  includes(r.markdown, '## Slide 2'); // no-title slide
  eq(r.meta.slides, 2);
});

console.log('\n— epub.js —');

const MINIMAL_EPUB = async () => {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip');
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:title>Test Book</dc:title><dc:creator>Author X</dc:creator>
</metadata>
<manifest>
<item id="c1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
<item id="c2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
</manifest>
<spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>`
  );
  zip.file(
    'OEBPS/ch1.xhtml',
    `<html><head><title>Chapter One</title></head><body><h1>Beginnings</h1><p>It started quietly.</p></body></html>`
  );
  zip.file(
    'OEBPS/ch2.xhtml',
    `<html><head><title>Chapter Two</title></head><body><h1>Later</h1><p>Then it grew.</p></body></html>`
  );
  return zip.generateAsync({ type: 'arraybuffer' });
};

await test('EPUB → title, author, chapters in spine order', async () => {
  const bytes = await MINIMAL_EPUB();
  const r = await epubConv.convert(file('book.epub', bytes), CTX('epub'));
  includes(r.markdown, '# Test Book');
  includes(r.markdown, '*by Author X*');
  includes(r.markdown, '# Beginnings'); // chapter's own heading is the boundary
  includes(r.markdown, 'It started quietly.');
  includes(r.markdown, '# Later');
  eq(r.meta.chapters, 2);
});

console.log('\n— zip.js —');

await test('ZIP → converts contained files recursively', async () => {
  const inner = new JSZip();
  inner.file('hello.txt', 'Hello from inside');
  inner.file('data.csv', 'a,b\n1,2');
  const bytes = await inner.generateAsync({ type: 'arraybuffer' });
  const ctx = CTX('zip');
  ctx.convertEntry = async (name, buf) => {
    const { convertFile: cf } = await import(join(root, 'popup', 'converters', 'index.js'));
    return cf(new File([buf], name), ctx.settings, () => {}, 1);
  };
  const r = await zipConv.convert(file('bundle.zip', bytes), ctx);
  includes(r.markdown, '### hello.txt');
  includes(r.markdown, 'Hello from inside');
  includes(r.markdown, '| a | b |');
});

console.log('\n— rtf.js —');

await test('RTF → text with paragraphs and unicode', async () => {
  const rtf = String.raw`{\rtf1\ansi Hello \u233 ?world.\par Second \'e9 paragraph \b bold\b0  end}`;
  const r = await rtfConv.convert(file('doc.rtf', rtf), CTX('rtf'));
  includes(r.markdown, 'Hello');
  includes(r.markdown, 'é');
  includes(r.markdown, 'Second');
  includes(r.markdown, 'Best-effort');
});

console.log('\n— image.js OCR cleanup —');

await test('OCR cleanup: dialog keeps content, drops icon/button/background noise', () => {
  const raw = [
    'Bh',
    "'Create new database object with PostgreDatabaseManager' has",
    'encountered a problem.',
    '',
    'Cannot create a database when multi-database mode is disabled.',
    'Enable \'Show all databases’ option in the connection settings.',
    '<< Details OK',
    '. py',
  ].join('\n');
  const hi = (text) => ({ text, confidence: 92 });
  const words = [
    'Create', 'new', 'database', 'object', 'with', 'PostgreDatabaseManager', 'has',
    'encountered', 'a', 'problem', 'Cannot', 'create', 'database', 'when',
    'multi-database', 'mode', 'is', 'disabled', 'Enable', 'Show', 'all',
    'databases', 'option', 'in', 'the', 'connection', 'settings',
  ].map(hi).concat([
    { text: 'Bh', confidence: 48 },
    { text: '<<', confidence: 90 },
    { text: 'Details', confidence: 90 },
    { text: 'OK', confidence: 88 },
    { text: '.', confidence: 70 },
    { text: 'py', confidence: 35 },
  ]);
  const out = imageConv.cleanOcrText(raw, words);
  includes(out, "'Create new database object with PostgreDatabaseManager' has encountered a problem.");
  includes(out, 'Cannot create a database when multi-database mode is disabled.');
  includes(out, 'connection settings.');
  assert(!out.includes('Bh'), 'icon misread should be filtered');
  assert(!out.includes('Details'), 'dialog button chrome should be filtered');
  assert(!out.includes('. py'), 'background scrap should be filtered');
  eq(out.split('\n\n').length, 3, 'should reflow to three paragraphs');
});

await test('OCR cleanup: crisp short content survives, button-only lines drop', () => {
  const words = ['THE', 'ANSWER', 'IS', '42'].map((text) => ({ text, confidence: 95 }));
  const out = imageConv.cleanOcrText('THE ANSWER IS 42\n<< Details OK', words);
  includes(out, 'THE ANSWER IS 42');
  assert(!out.includes('Details'), 'button line should be filtered');
});

await test('OCR cleanup works without confidence data (drops only clear garbage)', () => {
  const out = imageConv.cleanOcrText('Bh\nReal heading here\n. py');
  includes(out, 'Real heading here');
  assert(!out.includes('Bh'), 'icon fragment should be filtered');
  assert(!out.includes('. py'), 'symbol scrap should be filtered');
});

await test('OCR engine substitutes via registerEngines (no window.Tesseract)', async () => {
  registerEngines({
    Tesseract: {
      createWorker: async () => ({
        recognize: async () => ({
          data: {
            text: 'INJECTED 42',
            confidence: 88,
            words: [
              { text: 'INJECTED', confidence: 90 },
              { text: '42', confidence: 86 },
            ],
          },
        }),
      }),
    },
    createCanvas: (width, height) => ({ width, height, getContext: () => ({}) }),
  });
  const ocr = await ocrImage({ fake: 'canvas' });
  eq(ocr.text, 'INJECTED 42');
  eq(Math.round(ocr.confidence), 88);
  const canvas = await renderToCanvas(
    {
      getViewport: ({ scale }) => ({ width: 100 * scale, height: 50 * scale }),
      render: () => ({ promise: Promise.resolve() }),
    },
    2
  );
  eq(canvas.width, 200);
  eq(canvas.height, 100);
});

await test('bundle: filenames with underscores render without backslash noise', () => {
  const b = assemble(
    [{ file: { name: 'screenshot-2026-10-14_02-04-29.png' }, ok: true, markdown: 'Hello', warnings: [], meta: { kind: 'image' }, stats: { words: 1 } }],
    { insertLimit: 120000 }
  );
  includes(b.full, '`screenshot-2026-10-14_02-04-29.png`');
  assert(!b.full.includes('\\_'), 'no backslash escapes inside code spans');
});

await test('bundle: every file kind gets the same core metadata rows', () => {
  const kinds = [
    [{ name: 'a.pdf' }, { kind: 'pdf', pages: 12, ocrPages: 3 }, '| OCR | 3 of 12 pages (local OCR) |', '| Pages | 12 |'],
    [{ name: 'a.docx' }, { kind: 'docx' }, '| OCR | N/A |', '| Type | Word document |'],
    [{ name: 'a.xlsx' }, { kind: 'spreadsheet', sheets: 2 }, '| Sheets | 2 |'],
    [{ name: 'a.pptx' }, { kind: 'slides', slides: 5, tables: 1 }, '| Slides | 5 |', '| Tables | 1 |'],
    [{ name: 'a.png' }, { kind: 'image', ocr: true, dims: '710×223px', confidence: 96 }, '| OCR | 96% confidence |', '| Dimensions | 710×223px |'],
    [{ name: 'blank.png' }, { kind: 'image', ocr: false, dims: '10×10px' }, '| OCR | N/A |'],
    [{ name: 'a.svg' }, { kind: 'svg' }, '| OCR | N/A |', '| Type | Vector image |'],
    [{ name: 'a.csv' }, { kind: 'csv', rows: 4 }, '| Rows | 4 |'],
    [{ name: 'a.json' }, { kind: 'json' }, '| Type | JSON data |'],
    [{ name: 'a.yaml' }, { kind: 'yaml' }, '| Type | YAML data |'],
    [{ name: 'a.xml' }, { kind: 'xml' }, '| Type | XML data |'],
    [{ name: 'a.html' }, { kind: 'html' }, '| Type | Web page |'],
    [{ name: 'a.epub' }, { kind: 'epub', chapters: 7, title: 'Great Book' }, '| Chapters | 7 |', '| Title | Great Book |'],
    [{ name: 'a.zip' }, { kind: 'archive', entries: 3, total: 9 }, '| Files inside | 3 of 9 |'],
    [{ name: 'a.rtf' }, { kind: 'rtf' }, '| Type | RTF document |'],
    [{ name: 'a.txt' }, { kind: 'text' }, '| Type | Text |'],
  ];
  for (const [file, meta, ...expected] of kinds) {
    const b = assemble(
      [{ file, ok: true, markdown: 'Some content here', warnings: [], meta, stats: { words: 3, chars: 18 } }],
      { insertLimit: 120000 }
    );
    for (const row of ['| File name |', '| Extension |', '| Type |', '| Words |', '| Characters |', '| OCR |', ...expected]) {
      includes(b.full, row, `${file.name} (${meta.kind}) should carry row ${row}`);
    }
  }
});

await test('bundle: filename appears once in heading and once in table, nowhere else', () => {
  const b = assemble(
    [{ file: { name: 'notes.txt' }, ok: true, markdown: 'Hi', warnings: [], meta: { kind: 'text' }, stats: { words: 1, chars: 2 } }],
    { insertLimit: 120000 }
  );
  eq(b.full.split('notes.txt').length - 1, 2, 'filename should occur exactly twice (heading + metadata row)');
  assert(!b.full.includes('Files included'), 'per-file tables replace the header index');
  includes(b.full, '| OCR | N/A |\n\nHi', 'blank line separates table from content');
});

console.log('\n— dispatcher (convertFile) —');

await test('dispatches by extension and returns honest stats', async () => {
  const r = await convertFile(file('readme.md', '# Title\n\nBody'), { ocrEnabled: false });
  assert(r.ok);
  eq(r.meta.kind, 'text');
  eq(r.stats.words, 2); // "Title" + "Body"
});

await test('mp3 → clear ConverterError with reasoning', async () => {
  let err = null;
  try {
    await convertFile(file('song.mp3', new Uint8Array(64)), { ocrEnabled: false });
  } catch (e) {
    err = e;
  }
  assert(err instanceof ConverterError, 'should throw ConverterError');
  includes(err.message, 'not supported');
  includes(err.hint, 'outside the current supported file scope');
});

await test('unknown binary → clear error with supported list', async () => {
  let err = null;
  try {
    const bytes = new Uint8Array(4096);
    for (let i = 0; i < bytes.length; i += 7) bytes[i] = 0x7f; // non-text noise
    await convertFile(file('mystery.xyz', bytes), { ocrEnabled: false });
  } catch (e) {
    err = e;
  }
  assert(err instanceof ConverterError);
  includes(err.message, 'not supported');
});

await test('unknown extension with text content → treats as text + warns', async () => {
  const r = await convertFile(file('notes.custom', 'just plain text inside'), { ocrEnabled: false });
  assert(r.ok);
  includes(r.markdown, 'just plain text inside');
  eq(r.warnings.length, 1);
});

await test('empty file → honest error', async () => {
  let err = null;
  try {
    await convertFile(file('zero.txt', ''), { ocrEnabled: false });
  } catch (e) {
    err = e;
  }
  includes(err.message, 'empty');
});

console.log('\n— assemble.js —');

await test('bundle: boundaries, numbering, sizes, end markers', () => {
  const results = [
    {
      file: { name: 'report.pdf' },
      ok: true,
      markdown: 'PDF text here',
      warnings: [],
      meta: { kind: 'pdf', pages: 12 },
      stats: { words: 4200 },
    },
    {
      file: { name: 'data.csv' },
      ok: true,
      markdown: '| a |\n| --- |\n| 1 |',
      warnings: ['one warning'],
      meta: { kind: 'csv' },
      stats: { words: 5 },
    },
    {
      file: { name: 'bad.docx' },
      ok: false,
      error: { message: 'corrupt' },
    },
  ];
  const b = assemble(results, { insertLimit: 120000 });
  includes(b.full, '## File 1 of 2: `report.pdf`');
  includes(b.full, '| File name | `report.pdf` |');
  includes(b.full, '| Extension | `pdf` |');
  includes(b.full, '| Type | PDF document |');
  includes(b.full, '| Words | ~4,200 |');
  includes(b.full, '| OCR | N/A |');
  includes(b.full, '| Pages | 12 |');
  includes(b.full, '## File 2 of 2: `data.csv`');
  includes(b.full, '| Type | Table (CSV) |');
  includes(b.full, '*[end of file 1 of 2]*');
  includes(b.full, 'could not be extracted: `bad.docx`');
  includes(b.full, '> **Warning:** one warning');
  eq(b.stats.files, 2);
  eq(b.stats.failed, 1);
  eq(b.truncated, false);
});

await test('bundle: insert limit produces marked truncation', () => {
  const body = 'x'.repeat(300);
  const results = [
    { file: { name: 'big.txt' }, ok: true, markdown: body, warnings: [], meta: { kind: 'text' }, stats: { words: 1 } },
  ];
  const b = assemble(results, { insertLimit: 100 });
  eq(b.truncated, true);
  assert(b.insertText.length < b.full.length, 'insert variant should be shorter than full');
  includes(b.insertText, 'Truncated');
  includes(b.full, body); // full variant is never cut
  assert(!b.full.includes('Truncated'), 'full variant carries no truncation marker');
});

console.log('\n— convertBatch & chunk-codec —');

await test('convertBatch converts multiple files and assembles bundle behind one interface', async () => {
  const snapshots = [];
  const res = await convertBatch(
    [file('a.txt', 'Alpha content'), file('b.json', '{"hello":"world"}'), file('bad.mp3', new Uint8Array(16))],
    { ocrEnabled: false, insertLimit: 120000 },
    { onProgress: (snap) => snapshots.push(snap.message) }
  );
  eq(res.ok, true);
  eq(res.results.length, 3);
  eq(res.bundle.stats.files, 2);
  eq(res.bundle.stats.failed, 1);
  includes(res.bundle.full, 'Alpha content');
  includes(res.bundle.full, '"hello": "world"');
  includes(res.bundle.full, '`bad.mp3`');
  assert(snapshots.length >= 3, 'emits progress snapshots');
});

await test('chunk-codec round-trips multi-chunk files and preserves duplicate filenames', async () => {
  const store = createChunkStore();
  const chunks = await encodeBatchChunks(
    'batch-dup',
    [
      { name: 'notes.txt', mime: 'text/plain', content: 'First folder notes' },
      { name: 'notes.txt', mime: 'text/plain', content: 'Second folder notes' },
    ],
    8 // tiny 8-byte chunks to force multi-chunk framing
  );
  assert(chunks.length > 4, 'sliced into multiple 8-byte chunks');
  for (const c of chunks) store.storeChunk(c);
  const files = store.takeFiles('batch-dup');
  eq(files.length, 2);
  eq(await files[0].text(), 'First folder notes');
  eq(await files[1].text(), 'Second folder notes');
});

console.log(`\n${passed} passed, ${failed} failed${failed ? '\n' + failures.map(([n, e]) => `  FAIL ${n}: ${e.message}`).join('\n') : ''}`);
process.exit(failed ? 1 : 0);
