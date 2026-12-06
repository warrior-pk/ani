# Privacy

ani is built privacy-first because the files people feed to AI
assistants are exactly the files they would not want leaking anywhere else.

## The short version

**Your files are processed on your device, in memory, and the only place their
content goes is the chat box you explicitly chose.**

## Details

- **No uploads.** All conversion (PDF, Office, OCR, spreadsheets, archives)
  runs inside a hidden offscreen document owned by the extension itself on
  your machine. There is no backend.
- **No network calls at runtime.** The extension makes zero HTTP requests.
  Even the OCR engine and the English OCR model ship inside the extension —
  there is no CDN fetch, ever. This is enforced structurally: the MV3
  content security policy only allows `script-src 'self'` (plus
  `'wasm-unsafe-eval'` for the bundled WASM OCR core), and host permissions
  cover only the three chat platforms.
- **No persistence of file bytes.** File contents live in memory during a
  batch (plus the completion toast's in-memory Copy/Download fallback until
  the toast closes) and are discarded afterwards. Original file bytes are
  never written to `chrome.storage`, IndexedDB, or the filesystem. What is
  written to `chrome.storage.local` is settings (`insertLimit` +
  `insertLimitBySite`, `historyLimit` + `historyLimitBySite`) and bounded
  local conversion history — the full generated Markdown of each batch that
  produced Markdown (`schemaVersion`, `id`, `createdAt`, `siteId`, `md`,
  `files`), partitioned by chat site, newest-first, oldest removed at the
  site limit (default 10 per site). Batches with no Markdown save nothing.
  Use the popup's clear-this-site action to remove a site's history.
- **No analytics, telemetry, or crash reporting.** Nothing phones home,
  because there is no home.
- **Permissions are minimal.** `storage` (settings + local Markdown history),
  `clipboardWrite` (the Copy button), `offscreen` (the extension's own hidden
  conversion document — no extra access to anything), and host access to
  `chatgpt.com`, `chat.openai.com`, `claude.ai`, `gemini.google.com` — solely
  to find the chat composer and insert text into it. No `<all_urls>`, no
  `tabs` (no browsing-history access), no `downloads`, no `webRequest`.
- **The insert is visible and manual-send.** The extension places Markdown
  into the composer; it never presses Enter for you. Whatever lands in the
  chat is exactly what you can see and review first.

## What *does* leave your device

Only the content you insert/copy into a chat — which is the entire point —
and it is then governed by that platform's privacy policy, not this one.

## Third-party code

Vendored engines ([pdf.js, mammoth, SheetJS, JSZip, Turndown, Tesseract.js —
see vendor/VENDORED.md](../vendor/VENDORED.md)) run under the same local-only
constraints: they are loaded from the extension package itself, and none of
them make network requests in this configuration (Tesseract's model paths are
pinned to bundled files, `cacheMethod: 'none'`).

## Verifying these claims

- Inspect the CSP in `manifest.json` — remote code is impossible.
- Watch the Network tab of a chat tab while converting files — no requests
  from the extension.
- Read `tools/test/run-extension-load.mjs`, which asserts the CSP forbids
  remote code and that no manifest/CSP errors occur at load.
