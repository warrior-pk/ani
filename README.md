# ani — Files to Chat Context

> **v0.1.0-alpha — internal alpha.** Load unpacked from `build/` for testers only. Not for public store distribution.

**Convert local files to Markdown and place the result in your AI chat.**

Free plans can limit which files a chat accepts, how many files can be attached,
or how large they can be. ani extracts useful text locally and puts
it in the chat composer, where you can review it before sending.

```text
open ChatGPT, Gemini, or Claude → click the attach control → choose files → review the Markdown
```

![ani popup — ready state](docs/media/popup-ready.png)

- File selection lives beside the composer in ChatGPT, Gemini, and Claude.
- Multiple files become one Markdown bundle with file names and boundaries.
- Copy Markdown and download the full `.md` output from the completion toast.
- Interface colors follow each chat site's own light or dark theme automatically;
  there is no theme setting to manage.
- Conversion is local. There is no backend, telemetry, or runtime network call.
- The extension never sends a chat message; you review and send it yourself.

## Install (unpacked)

1. Run `npm install && npm run build` — this creates a complete unpacked
   extension in `build/`.
2. Open `chrome://extensions`.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and choose the `build/` folder.
5. Pin ani from the extensions menu.

Refresh chat tabs that were already open after installation.

## Use it

1. Open ChatGPT, Gemini, or Claude.
2. Click the attach control above the composer and choose one or more local files.
3. Watch conversion progress in the page toast.
4. Review the inserted Markdown and send it yourself. Use **Copy Markdown** or
   **Download .md** for the complete output.

The toolbar popup shows the active site's local conversion history plus
settings (global insert-size and history limits, with optional per-site
overrides). If the bundle exceeds the insert limit, the inserted version has
a clear truncation marker; Copy and Download retain the full conversion. Chat
context and message limits still apply.

## Current file scope

| Family | Formats | Conversion |
|---|---|---|
| Documents | PDF, DOCX, PPTX, EPUB | Text and structure to Markdown; local OCR for scanned PDF pages and images embedded in DOCX; PPTX notes, tables, and cached chart data are extracted. |
| Spreadsheets | XLSX, XLS, XLSM, XLSB, ODS | A Markdown table per sheet, subject to row, column, and sheet caps. Extra workbook variants remain subject to representative-file validation. |
| Images | PNG, JPG/JPEG, WEBP, GIF, BMP, SVG, TIFF | Local OCR. SVG text is read directly where available. Useful metadata is part of the agreed scope but is not yet implemented. Photos and diagrams without text are not described. |
| Web/document text | Local HTML, RTF | HTML is converted to Markdown. RTF is best-effort plain text; formatting and tables may be lost. |
| Data and text | CSV, TSV, JSON, XML, YAML, TOML, INI, ENV, TXT, MD, LOG, SRT, VTT, RST, and other detected plain text | Structured data is formatted where useful; plain text is preserved. |
| Archives | ZIP | Contents are converted recursively with per-archive, overall-entry, expanded-size, and nesting limits. |

See [Format support and limitations](docs/FORMATS.md) for caps and known gaps.

### Out of scope

RSS, Wikipedia, YouTube, Jupyter notebooks, Bing search results, audio, video,
Outlook messages, legacy `.doc`/`.ppt`, Azure Document Intelligence, Azure
Content Understanding, remote image descriptions, and general webpage or URL
fetching are not supported. The extension does not upload files to conversion
services.

## Privacy

Selected files are processed in memory on your device. Original file bytes
are never stored; the generated Markdown of each batch that produces
Markdown is kept as bounded local conversion history (partitioned by chat
site, default 10 per site, clearable per site). The
extension makes no runtime network calls. Content leaves your device only when
you choose to copy or insert it into a chat; that chat service then applies its
own privacy policy.

See [Privacy](PRIVACY.md).

## Development

The extension is written in TypeScript. `npm run build` compiles into `build/`
and stages the manifest, HTML, CSS, icons, and vendored engines there. The
source directories contain TypeScript only; run the build before loading the
extension and after every source change. Run `npm run clean` to remove `build/`.

```bash
npm install
node tools/test/make-fixtures.mjs
npm run build
npm test
npm run test:browser
npm run test:extension
```

`npm test` builds, runs converter and pipeline tests, then checks packaging.
The browser and extension commands exercise their respective end-to-end
harnesses. `tools/test/harness.html` can also be opened manually.

## Project layout

```text
manifest.json              Source MV3 manifest; staged into build/ by the build
background/                Service worker and tab-message relay
content/                   In-page picker, insertion bridge, and platform adapters
offscreen/                 Local conversion engine
popup/                     Settings, converter modules, and Markdown assembly
vendor/                    Pinned browser conversion engines
build/                     Generated unpacked extension (gitignored)
tools/test/                Fixtures and test harnesses
docs/                      Architecture, format notes, and decisions
```

Read [Architecture](docs/ARCHITECTURE.md), [Appearance profiles](docs/appearance-profiles.md), and [Conversion status](docs/CONVERSION-STATUS.md) for implementation details.
