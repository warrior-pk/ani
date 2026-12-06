#!/usr/bin/env node
/**
 * Reproducible vendor refresh.
 *
 * The extension intentionally has NO build step: `vendor/` contains pinned,
 * prebuilt browser bundles committed to the repo so the extension loads
 * unpacked straight from source. This script re-downloads and re-copies
 * those files when you want to bump a version.
 *
 * Usage:  node tools/update-vendors.mjs
 */
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const stage = '/tmp/opencode/vendor-stage';

// ---- pinned versions -------------------------------------------------------
const PINS = {
  'pdfjs-dist': '5',
  mammoth: '1.9.1',
  xlsx: 'https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz',
  jszip: '3.10.1',
  turndown: '7.2.0',
  'turndown-plugin-gfm': '1.0.2',
  marked: '12.0.0',
  dompurify: '3.1.6',
  'tesseract.js': '5',
  'tesseract.js-core': '5.1.1',
  '@tesseract.js-data/eng': '1.0.0',
};

const npmArgs = Object.entries(PINS)
  .map(([name, v]) => (v.startsWith('https://') ? v : `${name}@${v}`))
  .join(' ');

mkdirSync(stage, { recursive: true });
execSync(`npm init -y >/dev/null 2>&1`, { cwd: stage, stdio: 'inherit' });
execSync(`npm install --no-audit --no-fund --loglevel=error ${npmArgs}`, { cwd: stage, stdio: 'inherit' });

const nm = join(stage, 'node_modules');
const v = (p) => join(root, 'vendor', p);
const copy = (from, to) => {
  mkdirSync(dirname(to), { recursive: true });
  cpSync(join(nm, from), to);
};

// ---- file map ---------------------------------------------------------------
copy('pdfjs-dist/build/pdf.min.mjs', v('pdfjs/pdf.min.mjs'));
copy('pdfjs-dist/build/pdf.worker.min.mjs', v('pdfjs/pdf.worker.min.mjs'));
copy('pdfjs-dist/LICENSE', v('pdfjs/LICENSE'));

copy('mammoth/mammoth.browser.min.js', v('mammoth/mammoth.browser.min.js'));
copy('mammoth/LICENSE', v('mammoth/LICENSE'));

copy('xlsx/dist/xlsx.full.min.js', v('xlsx/xlsx.full.min.js'));
copy('xlsx/LICENSE', v('xlsx/LICENSE'));

copy('jszip/dist/jszip.min.js', v('jszip/jszip.min.js'));
copy('jszip/LICENSE.markdown', v('jszip/LICENSE'));

copy('turndown/dist/turndown.js', v('turndown/turndown.js'));
copy('turndown/LICENSE', v('turndown/LICENSE'));
copy('turndown-plugin-gfm/dist/turndown-plugin-gfm.js', v('turndown/turndown-plugin-gfm.js'));

copy('marked/lib/marked.umd.js', v('markdown/marked.min.js'));
copy('marked/LICENSE.md', v('markdown/marked-LICENSE'));
copy('dompurify/dist/purify.min.js', v('markdown/purify.min.js'));
copy('dompurify/LICENSE', v('markdown/dompurify-LICENSE'));

copy('tesseract.js/dist/tesseract.min.js', v('tesseract/tesseract.min.js'));
copy('tesseract.js/dist/worker.min.js', v('tesseract/worker.min.js'));
copy('tesseract.js/LICENSE.md', v('tesseract/LICENSE'));

for (const f of [
  'tesseract-core.wasm.js',
  'tesseract-core-simd.wasm.js',
  'tesseract-core-lstm.wasm.js',
  'tesseract-core-simd-lstm.wasm.js',
]) {
  copy(`tesseract.js-core/${f}`, v(`tesseract/core/${f}`));
}
copy('tesseract.js-core/LICENSE', v('tesseract/core/LICENSE'));

copy('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', v('tesseract/langs/eng.traineddata.gz'));
copy('@tesseract.js-data/eng/README.md', v('tesseract/langs/README.md'));

// ---- version report ---------------------------------------------------------
const versions = {};
for (const [name] of Object.entries(PINS)) {
  const pj = join(nm, name, 'package.json');
  if (existsSync(pj)) {
    const pkg = JSON.parse(readFileSync(pj, 'utf8'));
    versions[name] = pkg.version;
  }
}
writeFileSync(v('VENDORED.md'), formatReport(versions));
console.log('Vendor refresh complete:\n' + formatReport(versions));
function formatReport(vs) {
  const lines = [
    '# Vendored third-party libraries',
    '',
    'All files in this directory are prebuilt browser bundles pinned at the',
    'versions below, so the extension loads unpacked with zero build steps.',
    'Refresh with `node tools/update-vendors.mjs`.',
    '',
    '| Library | Version | Role | License |',
    '|---|---|---|---|',
    `| pdf.js (pdfjs-dist) | ${vs['pdfjs-dist']} | PDF text + page rendering (for scanned-page OCR) | Apache-2.0 |`,
    `| mammoth | ${vs['mammoth']} | DOCX → HTML | BSD-2-Clause |`,
    `| SheetJS (xlsx) | ${vs['xlsx']} | XLSX/XLS/CSV → structured data | Apache-2.0 |`,
    `| JSZip | ${vs['jszip']} | OOXML/EPUB/ZIP container access | MIT |`,
    `| Turndown | ${vs['turndown']} | HTML → Markdown | MIT |`,
    `| turndown-plugin-gfm | ${vs['turndown-plugin-gfm']} | GFM tables in Turndown | MIT |`,
    `| marked | ${vs['marked']} | Markdown → HTML for the viewer tab | MIT |`,
    `| DOMPurify | ${vs['dompurify']} | Sanitize rendered Markdown HTML | Apache-2.0 / MPL-2.0 |`,
    `| Tesseract.js | ${vs['tesseract.js']} | local OCR for images and scanned pages | Apache-2.0 |`,
    `| tesseract.js-core | ${vs['tesseract.js-core']} | OCR WASM core | Apache-2.0 |`,
    `| @tesseract.js-data/eng | ${vs['@tesseract.js-data/eng']} | English OCR model (LSTM best_int) | Apache-2.0 |`,
    '',
  ];
  return lines.join('\n');
}
