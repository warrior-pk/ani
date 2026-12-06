#!/usr/bin/env node
/**
 * Loads the extension the way a user would ("unpacked") into headless
 * Chromium and verifies:
 *   - the manifest parses and the extension registers,
 *   - the MV3 service worker starts,
 *   - the offscreen conversion document can be created from the SW and runs
 *     the real pipeline (pdf.js worker + bundled engines) inside it,
 *   - no manifest/CSP errors are logged at load.
 *
 * Usage: node tools/test/run-extension-load.mjs
 */
import { spawn } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openSync, readFileSync, closeSync, unlinkSync } from 'node:fs';

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const root = join(projectRoot, 'build');
const CHROME = process.env.CHROME_BIN || 'chromium';
const PORT = 8970 + Math.floor(Math.random() * 20);

const stderrLog = `/tmp/opencode/ext-load-stderr.log`;
const fd = openSync(stderrLog, 'w');

const proc = spawn(CHROME, [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu',
  `--remote-debugging-port=${PORT}`,
  '--user-data-dir=/tmp/opencode/chrome-ext-profile',
  `--disable-extensions-except=${root}`,
  `--load-extension=${root}`,
  '--enable-logging=stderr',
  '--v=0',
  'about:blank',
], { stdio: ['ignore', 'ignore', fd] });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function json(path, method = 'GET') {
  const res = await fetch(`http://127.0.0.1:${PORT}${path}`, { method });
  return res.json();
}

let failures = 0;
const ok = (name, cond, detail = '') => {
  if (cond) console.log(`  ok   ${name}${detail ? ` — ${detail}` : ''}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ''}`);
  }
};

/** The real extension SW — never the chrome-extension://invalid placeholder. */
const isOurSW = (t) =>
  t.type === 'service_worker' && t.url.endsWith('/background/service-worker.js') && !t.url.includes('invalid');

try {
  // 1. Service worker target appears → extension loaded with a valid manifest.
  let swTarget = null;
  for (let i = 0; i < 60 && !swTarget; i++) {
    try {
      const list = await json('/json/list');
      swTarget = list.find(isOurSW);
    } catch { /* booting */ }
    if (!swTarget) await sleep(250);
  }
  ok('extension loaded (service worker target present)', !!swTarget, swTarget ? swTarget.url : 'none');

  const extOrigin = swTarget ? new URL(swTarget.url).origin : null;

  if (extOrigin) {
    const evalIn = async (targetWs, expression) => {
      const w = new WebSocket(targetWs);
      await new Promise((res, rej) => { w.onopen = res; w.onerror = rej; });
      return new Promise((res) => {
        w.onmessage = (ev) => {
          const m = JSON.parse(ev.data);
          if (m.id === 1) { res(m); w.close(); }
        };
        w.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true, awaitPromise: true } }));
      });
    };

    const manifestResp = await (async () => {
      // The SW may need a moment after registration before extension APIs
      // are fully injected — retry briefly instead of racing it.
      for (let attempt = 0; attempt < 5; attempt++) {
        const resp = await Promise.race([
          evalIn(swTarget.webSocketDebuggerUrl,
            'JSON.stringify({ v: chrome.runtime.getManifest().version, name: chrome.runtime.getManifest().name, hasPopup: !!chrome.runtime.getManifest().action.default_popup, hasOffscreen: typeof chrome.offscreen !== "undefined" && typeof chrome.offscreen.createDocument })'),
          sleep(3000).then(() => null),
        ]).catch(() => null);
        const val = resp && resp.result && resp.result.result && resp.result.result.value;
        if (val) return resp;
        await sleep(700);
      }
      return null;
    })();
    const manifest = manifestResp ? JSON.parse(manifestResp.result.result.value) : null;
    ok('service worker responds with manifest facts', !!manifest, manifest ? `v${manifest.v} · ${manifest.name}` : 'sw idle (skipped)');
    ok('offscreen API available to the service worker', !!manifest && manifest.hasOffscreen === 'function');

    // Reloading an unpacked extension does not re-inject content scripts into
    // open tabs, so the worker owns a reinjection hook. Headless Chromium
    // disables a command-line extension on reload, so this proves the wiring
    // (token + query + inject path) rather than a real reload.
    const reinject = await evalIn(swTarget.webSocketDebuggerUrl, `(async () => {
      const hook = globalThis.__atcTest;
      if (!hook || typeof hook.reinject !== 'function') return JSON.stringify({ ok: false, why: 'no hook' });
      try {
        await hook.reinject();
        return JSON.stringify({ ok: true, token: typeof hook.token, runs: hook.stats.runs, errors: hook.stats.errors });
      } catch (e) {
        return JSON.stringify({ ok: false, why: String(e && e.message || e) });
      }
    })()`);
    const reinjectVal = reinject && reinject.result && reinject.result.result && reinject.result.result.value;
    const reinjectInfo = reinjectVal ? JSON.parse(reinjectVal) : null;
    ok('worker can re-inject content scripts into open tabs', !!reinjectInfo && reinjectInfo.ok === true,
      reinjectInfo ? JSON.stringify(reinjectInfo) : 'no result');

    /* ---- offscreen conversion document: create it, then convert inside --- */
    const created = await evalIn(swTarget.webSocketDebuggerUrl, `(async () => {
      try {
        await chrome.offscreen.createDocument({
          url: 'offscreen/offscreen.html',
          reasons: [chrome.offscreen.Reason.DOM_PARSER],
          justification: 'smoke test: prove the conversion pipeline runs offscreen',
        });
        return 'created';
      } catch (e) {
        return 'err:' + (e && e.message);
      }
    })()`);
    const createdVal = created && created.result && created.result.result && created.result.result.value;
    ok('offscreen document exists (created at SW startup or on demand)',
      createdVal === 'created' || /single offscreen/i.test(String(createdVal)),
      String(createdVal).slice(0, 120));

    let offTarget = null;
    for (let i = 0; i < 40 && !offTarget; i++) {
      try {
        const list = await json('/json/list');
        offTarget = list.find((t) => t.url.endsWith('/offscreen/offscreen.html'));
      } catch { /* retry */ }
      if (!offTarget) await sleep(250);
    }
    ok('offscreen document reachable as a CDP target', !!offTarget, offTarget ? offTarget.url : 'not listed');

    if (offTarget) {
      // Wait for the offscreen module to boot (vendor engines + pipeline).
      let ready = false;
      for (let i = 0; i < 30 && !ready; i++) {
        const probe = await evalIn(offTarget.webSocketDebuggerUrl, 'typeof window.__offscreenTest').catch(() => null);
        ready = probe && probe.result && probe.result.result && probe.result.result.value === 'function';
        if (!ready) await sleep(300);
      }
      ok('offscreen pipeline booted (__offscreenTest present)', ready);

      if (ready) {
        // The real proof: sample.pdf → pdf.js worker → Markdown, inside the
        // offscreen document, exactly as the attach button flow does it.
        const pdfB64 = readFileSync(join(projectRoot, 'tools/test/fixtures/sample.pdf')).toString('base64');
        const runResp = await evalIn(offTarget.webSocketDebuggerUrl,
          `window.__offscreenTest([{ name: 'sample.pdf', mime: 'application/pdf', bytes: Uint8Array.from(atob('${pdfB64}'), c => c.charCodeAt(0)) }], 'chatgpt')`);
        const r = runResp && runResp.result && runResp.result.result && runResp.result.result.value;
        const good = r && r.ok === true && /ani test document/.test(r.bundle || '');
        ok('offscreen pipeline converts sample.pdf (pdf.js worker works offscreen)', !!good,
          r ? (good ? (r.bundle || '').slice(0, 60) : JSON.stringify(r).slice(0, 160)) : 'no result');
        ok('offscreen pipeline saves full Markdown to local site history', !!(r && r.historySaved));

        // The image path is the other heavyweight engine: draw text on a
        // canvas, hand the PNG to the offscreen pipeline, and require both OCR
        // output and a history entry for the originating site.
        const ocrResp = await evalIn(offTarget.webSocketDebuggerUrl, `(async () => {
          const canvas = document.createElement('canvas');
          canvas.width = 480;
          canvas.height = 140;
          const ctx = canvas.getContext('2d');
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.fillStyle = '#000000';
          ctx.font = 'bold 48px sans-serif';
          ctx.fillText('Hello OCR', 24, 88);
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
          const bytes = new Uint8Array(await blob.arrayBuffer());
          return window.__offscreenTest([{ name: 'ocr.png', mime: 'image/png', bytes }], 'gemini');
        })()`);
        const ocr = ocrResp && ocrResp.result && ocrResp.result.result && ocrResp.result.result.value;
        const ocrGood = ocr && ocr.ok === true && /hello/i.test(ocr.bundle || '') && ocr.historySaved;
        ok('offscreen pipeline runs OCR and saves Gemini history', !!ocrGood,
          ocr ? (ocrGood ? (ocr.bundle || '').slice(0, 60) : JSON.stringify(ocr).slice(0, 200)) : 'no result');
      }
    }
  }

  // Note: the popup page itself is exercised end-to-end (same code, same
  // vendored bundles) by tools/test/harness.html; headless CDP cannot open
  // chrome-extension:// pages as tabs, which is a Chromium limitation, not
  // an extension issue.

  // 4. No manifest/CSP errors in chromium's stderr.
  await sleep(500);
  closeSync(fd);
  const stderr = readFileSync(stderrLog, 'utf8');
  const bad = stderr
    .split('\n')
    .filter((l) => /manifest|csp|content_security|cannot load|failed to load/i.test(l))
    .filter((l) => !/HeadlessChrome|dbus|DBus|bluez|ozone|vaapi/i.test(l))
    .slice(0, 8);
  ok('no manifest/CSP load errors in chromium log', bad.length === 0, bad.join(' | ').slice(0, 300));
} finally {
  try { closeSync(fd); } catch {}
  try { unlinkSync(stderrLog); } catch {}
  proc.kill('SIGTERM');
}

console.log(failures ? `\n${failures} failure(s)` : '\nExtension load smoke test passed.');
process.exit(failures ? 1 : 0);
