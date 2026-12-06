#!/usr/bin/env node
/**
 * Packaging integrity: every file the extension references must exist, and
 * the manifest must be internally consistent. This is the class of failure
 * "Load unpacked" complains about.
 *
 * Usage: node tools/test/packaging.mjs
 */
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'build');
const read = (p) => readFileSync(join(root, p), 'utf8');

let failures = 0;
const ok = (name, cond, detail = '') => {
  if (cond) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

console.log('\n— manifest consistency —');
const manifest = JSON.parse(read('manifest.json'));
ok('manifest v3', manifest.manifest_version === 3);
ok('permissions are minimal', !manifest.permissions.includes('tabs') && !manifest.permissions.includes('downloads'),
  manifest.permissions.join(', '));
ok('CSP allows wasm for OCR', /wasm-unsafe-eval/.test(manifest.content_security_policy.extension_pages));
ok('CSP forbids remote code', !/https?|unsafe-eval[^']/.test(manifest.content_security_policy.extension_pages.replace('wasm-unsafe-eval', '')));

for (const [size, rel] of Object.entries(manifest.icons)) {
  ok(`icon ${size}px exists`, existsSync(join(root, rel)), rel);
}
ok('popup html exists', existsSync(join(root, manifest.action.default_popup)));
ok('service worker exists', existsSync(join(root, manifest.background.service_worker)));

const hosts = manifest.host_permissions;
ok('host permissions cover exactly the supported platforms', hosts.length === 4, hosts.join(' '));

// Content scripts: each entry's files exist, and its matches ⊂ host permissions.
for (const [i, cs] of (manifest.content_scripts || []).entries()) {
  const allExist = cs.js.every((f) => existsSync(join(root, f)));
  ok(`content_scripts[${i}] files exist`, allExist, cs.js.join(' + '));
  const covered = cs.matches.every((m) => hosts.some((h) => m === h || m.startsWith(h.replace(/\*$/, ''))));
  ok(`content_scripts[${i}] matches are host-permitted`, covered, cs.matches.join(', '));
}

// Every content-script bundle must include the bridge (the adapter runtime)
// and the in-page surfaces + picker, in dependency order.
for (const [i, cs] of (manifest.content_scripts || []).entries()) {
  const before = (a, b) => cs.js.indexOf(a) < cs.js.indexOf(b);
  ok(`content_scripts[${i}] includes bridge + insert + appearance + attach + toast + transfer + picker`,
    cs.js.includes('content/bridge.js') && cs.js.includes('content/insert.js') &&
    cs.js.includes('content/appearance.js') && cs.js.includes('content/attach.js') &&
    cs.js.includes('content/toast.js') && cs.js.includes('content/transfer.js') &&
    cs.js.includes('content/picker.js'));
  ok(`content_scripts[${i}] loads in dependency order`,
    before('content/insert.js', 'content/bridge.js') &&
    before('content/bridge.js', 'content/appearance.js') &&
    before('content/appearance.js', 'content/attach.js') &&
    before('content/attach.js', 'content/toast.js') &&
    before('content/toast.js', 'content/transfer.js') &&
    before('content/transfer.js', 'content/picker.js') &&
    cs.js[cs.js.length - 1].startsWith('content/platforms/'));
}

console.log('\n— offscreen conversion document —');
ok('offscreen permission declared', manifest.permissions.includes('offscreen'));
ok('offscreen html exists', existsSync(join(root, 'offscreen/offscreen.html')));
ok('offscreen js exists', existsSync(join(root, 'offscreen/offscreen.js')));
const offHtml = read('offscreen/offscreen.html');
const offSrcs = [...offHtml.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)].map((m) => m[1]);
ok('offscreen loads its module entry', offHtml.includes('type="module" src="offscreen.js"'));
for (const src of offSrcs) {
  ok(`offscreen script exists: ${src}`, existsSync(join(root, 'offscreen', src)), src);
}

console.log('\n— popup page references —');
const popupHtml = read('popup/popup.html');
const scriptSrcs = [...popupHtml.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)].map((m) => m[1]);
ok('popup loads only popup.js (no conversion engines in popup)', scriptSrcs.length === 1 && scriptSrcs[0] === 'popup.js', scriptSrcs.join(', '));
ok('popup is settings-only (no dropzone or file input)', !popupHtml.includes('dropzone') && !popupHtml.includes('type="file"'));
for (const src of scriptSrcs) {
  const rel = join('popup', src).replace(/\.\.\//g, '');
  ok(`popup script exists: ${src}`, existsSync(join(root, rel)));
}

console.log('\n— viewer page references —');
ok('viewer html exists', existsSync(join(root, 'popup/viewer.html')));
ok('viewer js exists', existsSync(join(root, 'popup/viewer.js')));
ok('viewer css exists', existsSync(join(root, 'popup/viewer.css')));
const viewerHtml = read('popup/viewer.html');
ok('viewer loads only local markdown engines + viewer.js (no conversion engines)',
  viewerHtml.includes('viewer.js') && !viewerHtml.includes('turndown') && !viewerHtml.includes('tesseract'),
  [...viewerHtml.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)].map((m) => m[1]).join(', '));
ok('viewer references no remote code', !/https?:\/\//.test(viewerHtml.replace(/https:\/\/github\.com\/cure53\/DOMPurify[^"]*/g, '')));
for (const src of [...viewerHtml.matchAll(/<script[^>]*src="([^"]+)"[^>]*>/g)].map((m) => m[1])) {
  ok(`viewer script exists: ${src}`, existsSync(join(root, 'popup', src)));
}
ok('markdown renderer bundled', existsSync(join(root, 'vendor/markdown/marked.min.js')));
ok('markdown sanitizer bundled', existsSync(join(root, 'vendor/markdown/purify.min.js')));

console.log('\n— engine paths referenced in code —');
const engines = read('popup/converters/engines.js');
const enginePaths = [...engines.matchAll(/V\('([^']+)'\)/g)].map((m) => m[1]);
ok('engines reference vendored assets', enginePaths.length === 5, enginePaths.join(', '));
for (const p of enginePaths) {
  const base = p.replace(/\/$/, '');
  const candidates = [base, `${base}.js`, `${base}.mjs`, base.replace(/langs$/, 'langs/eng.traineddata.gz')];
  ok(`engine asset exists: ${p}`, candidates.some((c) => existsSync(join(root, 'vendor', c.replace(/^vendor\//, '')))) || existsSync(join(root, base)));
}

console.log('\n— tesseract offline bundle —');
ok('OCR core (lstm) bundled', existsSync(join(root, 'vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js')));
ok('OCR core (no-simd lstm) bundled', existsSync(join(root, 'vendor/tesseract/core/tesseract-core-lstm.wasm.js')));
ok('English model bundled', existsSync(join(root, 'vendor/tesseract/langs/eng.traineddata.gz')));
ok('engines pin workerBlobURL: false (CSP-safe)', /workerBlobURL:\s*false/.test(engines));

console.log(`\n${failures ? `${failures} packaging failure(s)` : 'packaging integrity OK'}`);
process.exit(failures ? 1 : 0);
