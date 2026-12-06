#!/usr/bin/env node
/**
 * Captures real product screenshots of the settings-only popup for the README:
 *   docs/media/popup-ready.png  — settings-only popup (default insert size limit)
 *   docs/media/popup-empty.png  — settings-only popup (baseline state)
 *
 * Serves the project over http, mocks chrome.storage.local, and screenshots
 * via CDP.
 *
 * Usage: node tools/test/capture-screens.mjs
 */
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { extname, join, dirname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const buildRoot = join(root, 'build');
const outDir = join(root, 'docs', 'media');
mkdirSync(outDir, { recursive: true });

const PORT = 8930 + Math.floor(Math.random() * 9);
const CHROME = process.env.CHROME_BIN || 'chromium';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
};

const server = createServer(async (req, res) => {
  try {
    const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const path = normalize(join(buildRoot, url));
    if (!path.startsWith(`${buildRoot}/`)) {
      res.writeHead(403);
      return res.end();
    }
    const body = await readFile(path);
    res.writeHead(200, { 'Content-Type': MIME[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((r) => server.listen(PORT, '127.0.0.1', r));

const proc = spawn(
  CHROME,
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    `--remote-debugging-port=${PORT + 100}`,
    '--user-data-dir=/tmp/opencode/chrome-screens',
    `http://127.0.0.1:${PORT}/popup/popup.html`,
  ],
  { stdio: 'ignore' }
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let target;
for (let i = 0; i < 60 && !target; i++) {
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT + 100}/json/list`)).json();
    target = list.find((t) => t.type === 'page' && t.url.includes('popup.html'));
  } catch {
    /* booting */
  }
  if (!target) await sleep(250);
}
if (!target) {
  console.error('page target never appeared');
  process.exit(1);
}

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((res, rej) => {
  ws.onopen = res;
  ws.onerror = rej;
});
let msgId = 0;
const pending = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id && pending.has(m.id)) {
    pending.get(m.id)(m);
    pending.delete(m.id);
  }
};
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++msgId;
    pending.set(id, res);
    ws.send(JSON.stringify({ id, method, params }));
  });

async function captureScreen(outFile, insertLimit) {
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: `
      window.chrome = {
        storage: {
          local: {
            get: async () => ({ settings: { insertLimit: ${insertLimit} } }),
            set: async () => {},
          },
        },
      };
    `,
  });
  await send('Emulation.setDeviceMetricsOverride', {
    width: 340,
    height: 300,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await send('Page.reload');
  await sleep(800);

  const dims = await send('Runtime.evaluate', {
    expression: 'JSON.stringify({w: document.body.scrollWidth, h: Math.min(document.body.scrollHeight, 400)})',
    returnByValue: true,
  });
  const { w, h } = JSON.parse(dims.result.result.value);
  const res = await send('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, width: Math.min(w, 340), height: Math.max(180, h), scale: 2 },
    captureBeyondViewport: true,
  });
  const buf = Buffer.from(res.result.data, 'base64');
  await writeFile(outFile, buf);
  console.log(`captured ${outFile} (${(buf.length / 1024).toFixed(0)} KB, ${w}x${h})`);
}

// Default settings state (120,000) for the README's "ready" shot, then the
// same popup with the default as the baseline "empty" shot.
await captureScreen(join(outDir, 'popup-ready.png'), 120000);
await captureScreen(join(outDir, 'popup-empty.png'), 120000);

proc.kill('SIGTERM');
server.close();
console.log('screenshots done');
