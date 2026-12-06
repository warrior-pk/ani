# Architecture

This document explains how the extension is built and how to extend it.

## The one-paragraph version

A Chrome MV3 extension built from TypeScript. `npm run build` compiles the
source and stages a complete unpacked extension in `build/`. File intake happens inside the chat page itself: a
content-script **attach button** anchored just above the
chat's own composer opens the native file dialog (a real user gesture, so
nothing closes), and the picked files are streamed to an invisible
**offscreen document** that runs the full converter pipeline (pdf.js, mammoth,
SheetJS, JSZip, Turndown, Tesseract — all bundled). The result auto-inserts into
the composer through a verification-backed strategy chain, with a live status
toast in the page that also offers **Copy Markdown** (never truncated) and
**.md** download. The toolbar popup provides insert size, conversion history,
and global and per-site history retention settings.

```
┌─ chat page (content scripts) ─────────────────────────────┐
│  attach + toast: arc above composer + status toast         │
│    │ click (real gesture → native picker allowed)          │
│    ▼                                                       │
│  picker.js: readiness handshake (ATC_OFFSCREEN_ENSURE)     │
│    + File → base64 chunks (ATC_CHUNK, ~1.5MB) → ATC_RUN    │
└──────┼────────────────────────────────────────────────────┘
       │  chrome.runtime.sendMessage
       ▼
┌─ offscreen document (chrome.offscreen) ───────────────────┐
│  converters/index.js ── per-format engines                │
│    (pdf.js · mammoth · SheetJS · JSZip ·                  │
│     Turndown · Tesseract — all bundled)                   │
│      │                                                    │
│      ▼                                                    │
│  assemble.js ── bundle + boundaries + caps                │
│      ├─► progress + Copy/Download payload → ATC_UI (toast)│
│      └─► auto-insert (primary UX)                         │
└──────┼────────────────────────────────────────────────────┘
       │  background worker ATC_TAB_RELAY → chrome.tabs.sendMessage
       ▼
┌─ content/bridge.js + insert.js ────────────────────────────┐
│  adapter (chatgpt / claude / gemini / …) findInput()      │
│  strategy chain:                                          │
│  1. synthetic paste (ProseMirror/Quill)                   │
│  2. execCommand insertText                                │
│  3. direct DOM set + input events                          │
│  + verification: did the text really land?                 │
└───────────────────────────────────────────────────────────┘

  popup: insert-size and history settings + local conversion history
```

## Runtime choices

The extension runs conversion in a browser-local offscreen document. This keeps
file contents on the device and fits the Chrome Manifest V3 runtime, which
supports JavaScript and WebAssembly rather than a bundled Python environment.
Each format is handled by a converter backed by browser-compatible libraries
where useful. PDF, Office documents, spreadsheets, archives, HTML, and OCR are
processed without a conversion service.

PPTX and EPUB readers parse package XML locally with JSZip and DOMParser; ZIP
recursively dispatches archive entries through the local converter map. OCR
runs locally for images and scanned PDF pages. Extraction failures and partial
results are surfaced to users.

## Product boundary

The extension addresses chat attachment type, count, and size restrictions by
converting user-selected local files into one Markdown bundle. It does not
bypass a chat's context or message limits. Supported chat platforms are
ChatGPT, Gemini, and Claude. The user reviews and sends the inserted text.

Conversion makes no runtime network calls. File contents remain in memory for
the current batch and original file bytes are never retained as history or
cache. The generated Markdown bundle for each batch that produces Markdown
is retained as bounded local conversion history (partitioned by chat site,
default 10 per site). Only content the user chooses to copy or insert into
a chat leaves the device.

Current supported families, exclusions, and known limitations are maintained
in [`FORMATS.md`](FORMATS.md) and [`CONVERSION-STATUS.md`](CONVERSION-STATUS.md).

## Module map

### `popup/` — settings & shared converter modules

- **`popup.js`** — site-aware history popup: loads the active site's local
  conversion history, opens entries in the viewer tab, copies Markdown, and
  clears the selected site's history. Hosts the settings panel (global
  insert-size and history limits). No file intake, no vendor scripts loaded
  in the popup.
- **`history.ts`** — bounded local history in `chrome.storage.local`
  (`conversionHistory`): versioned entries (`schemaVersion: 1`, `id`,
  `createdAt`, `siteId`, `md`, `files`), partitioned by `chatgpt`/`gemini`/
  `claude`, newest-first, oldest removed at the effective site limit. `all`
  is a combined newest-first view. Unsupported sites show All Sites.
- **`viewer.ts` + `viewer.html`** — read-only tab for one history entry by
  stable `id` (title and `.md` filename derived from first file + date),
  rendered with bundled Markdown + sanitizer only.
- **`converters/index.js`** — the dispatcher: extension → converter module
  mapping plus the batch pipeline (`convertFile`, `convertBatch`). Format
  identification is delegated to `identify.js`; the 150 MB safety valve
  stays here.
- **`converters/identify.js`** — format identification: extension, MIME
  fallback, magic-byte sniffing, ZIP container inspection, and
  unknown-extension text probing behind one interface, with an explicit
  unsupported-format table carrying *reasoned* error messages. Decides which
  converter owns a file so the dispatcher only routes and runs.
- **`converters/*.js`** — one module per format family, uniform contract:
  `convert(file, ctx) → { markdown, warnings, meta }` or a `ConverterError`
  with a user-facing message + hint. Shared helpers (table builder, fences,
  decoding, truncation) in `converters/util.js`.
- **`converters/engines.js`** — the only module that touches vendored
  libraries (pdf.js, Turndown, Tesseract). Paths resolve via
  `chrome.runtime.getURL` in the extension, or relative URLs in the test
  harness, so the same code runs in both. Raw engine handles stay internal;
  converters use task-oriented entries (`openZip`, `readWorkbook`,
  `extractDocxHtml`, `htmlToMarkdown`, `ocrImage`, `zipEntryNames`) plus the
  DOM adapters (`parseDom`, `serializeXml`). Tesseract and the OCR canvas are
  injectable through `registerEngines`, so Node tests substitute a fake
  worker instead of needing the browser harness.
- **`assemble.js`** — builds the final bundle: intro line, per-file numbered
  sections with kind/stats, inline warnings, end markers, failure notes.
  Produces both `full` (never cut) and `insertText` (capped at the
  configured limit with an explicit truncation marker).
- **`settings.js`** — settings in `chrome.storage.local`: global defaults
  plus optional per-site overrides for insert size (`insertLimit`,
  `insertLimitBySite`) and history retention (`historyLimit`,
  `historyLimitBySite`; default 10 per site). Behaviour constants
  (`ocrEnabled: true`) are forced on load so values stored by earlier
  versions can never resurface. Legacy `themeMode` / `themeModeBySite`
  values are ignored and stripped.

### `content/` — the platform layer

- **`insert.js`** — engine-agnostic DOM insertion. The strategy chain is
  ordered by *fidelity to the platform's own editor*: synthetic paste first
  (ProseMirror on ChatGPT/Claude, Quill on Gemini consume it and update their
  internal model), `execCommand` second, direct mutation last. After insertion
  it dispatches `input`/`keyup` so the platform's send button enables, then
  **verifies** the editable actually grew (`verifyGrowth` tolerates whitespace
  normalisation but reports a silent no-op as failure), never as success.
- **`bridge.js`** — the adapter runtime: registration, the messaging contract
  (`ATC_PING`, `ATC_INSERT_MARKDOWN`, `ATC_UI`), error honesty. At-least-once
  delivery is deduped by a bounded batch-id cache, so a retried relay never
  appends a second copy. Adapters may override any hook; defaults cover the
  common case.
- **`appearance.js`** — the platform appearance profile (see
  [Appearance profiles](appearance-profiles.md)): per-site palette, light/dark
  detection, and theme application for every in-page surface, which registers
  itself here. Answers `ATC_GET_THEME` for the popup.
- **`attach.js`** — the attach menu: a five-category radial arc (Docs,
  Slides, Sheets, Image OCR, Data) anchored to the native attach control.
  Renders inside shadow DOM so neither side can break the other.
- **`toast.js`** — the batch status toast. Stays compact: progress shows a
  counter and bar, successful batches dismiss after a short delay, and errors
  or partial batches remain until dismissed or replaced by a new batch.
  Copy Markdown hands over the full, never-truncated bundle.
- **`transfer.js`** — the chunked transfer codec shared by the page and the
  engine: base64 chunking (`ATC_CHUNK`, ~1.5 MB per message, ordered and
  verified), reassembly, and the batch envelope. Import-free so it loads as
  a classic content script ahead of the picker and as a side-effect import
  for extension modules and tests (`popup/chunk-codec.js` is its typed
  facade). One place owns the chunk size and envelope shape.
- **`picker.js`** — the browse intake. The attach click opens a hidden
  `<input type="file" multiple>`; picked files stream to the offscreen
  engine through the transfer module, then `ATC_RUN` triggers conversion.
  A messaging watchdog makes a dead engine an honest error instead of a hang.
- **`platforms/*.js`** — tiny declarative adapters (selectors + metadata).
- **Generic composer fallback** — if adapter selectors miss, the bridge looks
  for a *composer-shaped* editable: lower half of the viewport, ≥40px tall,
  not a search box, on-screen. Conservative by design; failures fall back to
  Copy Markdown with a clear message.

### `offscreen/` — the invisible conversion engine

- **`offscreen.html/.js`** — a DOM-bearing extension document created via
  `chrome.offscreen` (reason: `DOM_PARSER`), with no visible UI. It answers
  readiness (`ATC_OFFSCREEN_ENSURE`) itself once its listener is registered,
  reassembles chunked files, converts each with live progress (`ATC_UI` →
  toast in the originating tab), assembles the bundle, auto-inserts via the
  bridge contract, and hands the completion toast the full Markdown for
  one-click Copy / Download.
- Because offscreen documents only have `chrome.runtime` access (no
  `chrome.tabs` or `chrome.storage`), every engine → tab message is relayed
  through the background worker (`ATC_TAB_RELAY`), and settings reads and
  history writes are forwarded to it (`ATC_SETTINGS_GET`,
  `ATC_HISTORY_SAVE`, `ATC_HISTORY_GET`).
- Vendor engines load as classic `<script>`s in `offscreen.html` — same
  pinned bundles as everywhere else; pdf.js workers are proven to run in this
  context by the extension smoke test.

### `background/service-worker.js`

An ES-module worker with three jobs: (1) ensure the offscreen conversion engine
exists at every worker wake (a 5-minute idle timer closes it; the engine
outlives the worker and answers readiness itself, and a running batch sends a
minute-by-minute keepalive so a long OCR pass cannot be closed mid-work), (2)
relay `ATC_TAB_RELAY` messages from the offscreen engine to the chat tab via
`chrome.tabs.sendMessage`, and (3) own `chrome.storage.local` for the engine —
serving settings and saving/reading conversion history, because offscreen
documents cannot access `chrome.storage`.

It also re-injects the content scripts into already-open chat tabs on
`onInstalled`/`onStartup` (`chrome.scripting`, permission `scripting`). Chrome
does not re-inject declared content scripts when an unpacked extension is
reloaded, so without this a reloaded extension leaves an orphaned content
script in every open tab: its UI still renders, but it can never reach the new
worker. The worker stamps each load with a fresh instance token (`ATC_GEN`);
the page-side probe only clears and re-injects a script whose token is missing
or stale, so tabs that already run the current build are left alone.

## Design decisions worth knowing

1. **File intake happens in the chat page, never in the popup.** Chrome
   dismisses any extension popup the instant it loses focus, and a native
   file dialog always takes focus — so a popup can never survive opening a
   file picker. The attach button is injected just above the chat's own composer,
   the click is a real user gesture in a normal page, the picker opens
   legally, and the page never closes. Conversion runs in an offscreen
   document (invisible, survives everything), progress and Copy/Download
   buttons live in an in-page toast, and the popup is pure settings.
2. **The engine answers readiness itself; engine → tab messages relay through
   the worker.** An MV3 service worker can be killed mid-slow-work (loading
   ~20 MB of vendor scripts into an offscreen document), which surfaces as
   "message port closed" if the worker promises readiness. Instead, the
   worker starts the engine at wake and stays silent on
   `ATC_OFFSCREEN_ENSURE`; the offscreen document's own listener answers when
   ready, and the picker retries until it hears back. Conversely, offscreen
   documents have no `chrome.tabs` API, so engine → tab messages hop through
   the worker via `ATC_TAB_RELAY` (a millisecond round-trip).
3. **Insertion fidelity over DOM hacks.** We never simulate Enter — the user
   reviews and sends. The extension's job is to put text *into the composer's
   own data model*, which is why paste-simulation is strategy #1. The
   synthetic paste is dispatched non-bubbling: the editor itself is the
   target, so its own handler runs, but ancestor framework wrappers never see
   the event — otherwise both layers consume one paste and append a second
   copy. Delivery is at-least-once (the engine retries the tab relay when a
   response is lost), so the bridge dedupes by batch id: a redelivered batch
   is acknowledged without appending a second copy. Fresh runs mint fresh
   batch ids, so intentional re-insertion keeps working.
4. **Everything vendored, nothing fetched.** About 23 MB of engines and models,
   including the OCR engine, provide offline conversion. The extension
   makes **zero** network calls.
5. **Failures are content.** A file that cannot be converted is reported in
   the toast/popup *and* mentioned in the bundle header, so the model knows
   the user tried to share something it didn't receive. Dead engines
   (watchdog timeouts, closed offscreen documents) surface as errors too —
   never a silent hang.
6. **Build before load.** Chrome loads the staged extension from `build/` after
   `npm run build`; generated files are not checked in. TypeScript is the
   maintained source. Run `npm run clean` to remove the build output. Vendored pins are refreshable via
   `node tools/update-vendors.mjs`.

## Adding a platform (worked example)

1. **Adapter** — `content/platforms/perplexity.ts`:

   ```js
   window.__ATC.register({
     id: 'perplexity',
     name: 'Perplexity',
     inputSelectors: ['div[contenteditable="true"]', 'textarea[placeholder]'],
   });
   ```

2. **Manifest** — one content-scripts entry (host permission + match). Script
   order matters: `insert` → `bridge` → `ui` → `picker` → your platform
   adapter last. Manifest paths point at the compiled `.js` that
   `npm run build` emits.

   ```json
   "host_permissions": ["https://www.perplexity.ai/*"],
   "content_scripts": [{
     "matches": ["https://www.perplexity.ai/*"],
     "js": ["content/insert.js", "content/bridge.js", "content/appearance.js",
             "content/attach.js", "content/toast.js", "content/transfer.js",
             "content/picker.js", "content/platforms/perplexity.js"],
     "run_at": "document_idle"
   }]
   ```

That's the whole integration: the attach button anchors itself to whatever
composer your selectors declare, and offscreen conversion + insertion work
unchanged. If the platform's editor is ProseMirror/Quill (the common case),
insertion just works; if it needs something custom, override
`insertText`/`postInsert` in the adapter.

## Testing strategy

| Suite | What it covers |
|---|---|
| `tools/test/run-tests.mjs` | Node converter and pipeline checks, including unsupported and malformed inputs and bundle assembly. |
| `tools/test/run-harness.mjs` | Headless Chromium checks for browser engines, insertion, picker flow, and in-page UI. |
| `tools/test/run-extension-load.mjs` | Extension load, service worker, and offscreen conversion smoke checks. |
| `tools/test/packaging.mjs` | Manifest references, permissions, script order, and vendored runtime assets. |

Build and test commands are listed in the repository `AGENTS.md` and README.
