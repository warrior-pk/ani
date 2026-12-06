# Vendored third-party libraries

All files in this directory are prebuilt browser bundles pinned at the
versions below, so the extension loads unpacked with zero build steps.
Refresh with `node tools/update-vendors.mjs`.

| Library | Version | Role | License |
|---|---|---|---|
| pdf.js (pdfjs-dist) | 5.7.284 | PDF text + page rendering (for scanned-page OCR) | Apache-2.0 |
| mammoth | 1.9.1 | DOCX → HTML | BSD-2-Clause |
| SheetJS (xlsx) | 0.20.3 | XLSX/XLS/CSV → structured data | Apache-2.0 |
| JSZip | 3.10.1 | OOXML/EPUB/ZIP container access | MIT |
| Turndown | 7.2.0 | HTML → Markdown | MIT |
| turndown-plugin-gfm | 1.0.2 | GFM tables in Turndown | MIT |
| marked | 12.0.0 | Markdown → HTML for the viewer tab | MIT |
| DOMPurify | 3.1.6 | Sanitize rendered Markdown HTML | Apache-2.0 / MPL-2.0 |
| Tesseract.js | 5.1.1 | local OCR for images and scanned pages | Apache-2.0 |
| tesseract.js-core | 5.1.1 | OCR WASM core | Apache-2.0 |
| @tesseract.js-data/eng | 1.0.0 | English OCR model (LSTM best_int) | Apache-2.0 |
