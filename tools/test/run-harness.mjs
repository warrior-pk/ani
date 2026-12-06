#!/usr/bin/env node
/**
 * Runs tools/test/harness.html in headless Chromium over CDP:
 *   1. serves the project root on a local port,
 *   2. launches Chromium with the harness URL,
 *   3. drives window.runHarness() via Runtime.evaluate,
 *   4. prints results and exits non-zero on failure.
 *
 * Usage: node tools/test/run-harness.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const buildRoot = join(root, 'build');
const PORT = 8974;
const CHROME = process.env.CHROME_BIN || 'chromium';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.pdf': 'application/pdf',
  '.gz': 'application/gzip',
  '.json': 'application/json',
};

/* ---------------------------- static server ---------------------------- */

const server = createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(new URL(req.url, `http://x`).pathname);
    const base = url.startsWith('/tools/test/') ? root : buildRoot;
    const path = normalize(join(base, url));
    if (!path.startsWith(`${base}/`)) { res.writeHead(403); return res.end(); }
    const body = await readFile(path);
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));
console.log(`serving project at http://127.0.0.1:${PORT}`);

/* ---------------------------- chromium + CDP ---------------------------- */

const proc = spawn(CHROME, [
  '--headless=new',
  '--no-sandbox',
  '--disable-gpu',
  '--remote-debugging-port=8975',
  '--user-data-dir=/tmp/opencode/chrome-profile',
  `http://127.0.0.1:${PORT}/tools/test/harness.html`,
], { stdio: 'ignore' });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function findPageTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await (await fetch('http://127.0.0.1:8975/json/list')).json();
      const page = list.find((t) => t.type === 'page' && t.url.includes('harness.html'));
      if (page) return page;
    } catch { /* not up yet */ }
    await sleep(250);
  }
  throw new Error('Chromium page target never appeared');
}

const target = await findPageTarget();
console.log(`attached to: ${target.url}`);

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let msgId = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg);
    pending.delete(msg.id);
  }
};
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++msgId;
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });

// Give the page a moment to finish loading its scripts.
await sleep(1500);

// Surface page-side errors into our output.
const pageErrors = [];
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.method === 'Runtime.exceptionThrown') {
    pageErrors.push(JSON.stringify(msg.params.exceptionDetails).slice(0, 500));
  }
  if (msg.method === 'Runtime.consoleAPICalled') {
    const text = msg.params.args.map((a) => a.value ?? a.description ?? '').join(' ');
    if (msg.params.type === 'error') pageErrors.push(text.slice(0, 500));
  }
});
await send('Runtime.enable');

const probe = await send('Runtime.evaluate', {
  expression: 'typeof window.runHarness',
  returnByValue: true,
});
console.log('probe:', JSON.stringify(probe));
if (probe.error) {
  console.error('CDP error:', JSON.stringify(probe.error));
  proc.kill('SIGTERM'); server.close(); process.exit(1);
}

const resp = await send('Runtime.evaluate', {
  expression: 'window.__harnessPromise',
  awaitPromise: true,
  returnByValue: true,
});

console.log('raw evaluate response:', JSON.stringify(resp).slice(0, 2000));
if (pageErrors.length) console.log('page errors:', pageErrors.slice(0, 10));

proc.kill('SIGTERM');
server.close();

if (resp.error || (resp.result && resp.result.exceptionDetails)) {
  console.error(
    'HARNESS FAILURE:',
    resp.error ? JSON.stringify(resp.error) : JSON.stringify(resp.result.exceptionDetails, null, 2)
  );
  process.exit(1);
}

const value = resp.result && resp.result.result && resp.result.result.value;
if (!value || typeof value.passed !== 'number') {
  console.error('HARNESS did not return a result object.');
  process.exit(1);
}
const { passed, failed, results } = value;
console.log('\nBrowser E2E results:');
for (const r of results) {
  console.log(`  ${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.ok && r.detail ? ` — ${r.detail}` : ''}`);
  if (!r.ok) console.log(`      ${r.detail}`);
}
console.log(`\n${passed} passed, ${failed} failed (headless Chromium)`);
process.exit(failed ? 1 : 0);
