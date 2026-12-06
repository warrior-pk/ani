# Format support and limitations

ani converts local files to Markdown so users can provide file
content to a chat when its attachment limits get in the way. Conversion stays
on the device. A converter must preserve useful content and report partial or
failed extraction clearly.

This page distinguishes formats routed by the current source from scope items
that are agreed but not yet implemented. “Routed” does not mean every file in
that format is guaranteed to convert perfectly; container variants and real
documents still need representative-file validation.

## Documents

| Format | Current behavior | Limits and gaps |
|---|---|---|
| PDF | pdf.js extracts text page by page; pages with little text are rendered and passed to local English OCR. Page markers are preserved. | Reading order and tables are heuristic. Password-protected PDFs fail. The converter processes at most 400 pages. |
| DOCX | Mammoth converts document structure to HTML, then Turndown creates Markdown. Embedded images are locally OCR'd and replaced in place with recognized text where available. | Comments, tracked changes, package repairs, and some style or layout details are not preserved. |
| PPTX | OOXML extraction includes slide titles and text, native tables, cached chart series, and speaker notes. Extracted blocks are ordered by slide coordinates. | A chart without embedded cached values cannot be reconstructed. Images are not visually described. At most 300 slides are processed. |
| EPUB | JSZip reads the package metadata and converts readable content in spine order. | At most 400 spine items are processed. Covers, fonts, and visual layout are not reproduced. |
| HTML (local files only) | Turndown converts readable body content to Markdown; scripts, styles, and non-content elements are removed. A plain-text fallback handles deeply nested input. | Remote webpages and arbitrary URLs are outside scope. |
| RTF | A built-in parser extracts best-effort plain text. | Formatting, tables, and some RTF features may be lost; output is labeled accordingly. |
| Legacy `.doc` / `.ppt` | Unsupported in the shipped conversion path. | Current salvage code is not reliable enough to present as conversion. Re-save as DOCX/PPTX or PDF. |

## Spreadsheets and data

| Format | Current behavior | Limits and gaps |
|---|---|---|
| XLSX, XLS, XLSM, XLSB, ODS | SheetJS reads workbook sheets and produces a Markdown table for each. | At most 25 sheets, 300 rows, and 30 columns per sheet. Formulas use stored/displayed values. Extra variants require representative-file validation. |
| CSV, TSV | Quote-aware parsing produces a Markdown table. | At most 400 rows; empty headers are named `Column N`. |
| JSON | Flat arrays of records become a compact Markdown table; other values become a fenced, pretty-printed JSON block. | Table preview is limited to 200 records and 40 columns. Invalid JSON is shown verbatim with a warning. |
| XML | Well-formed XML is pretty-printed in a fenced block. | Malformed XML is shown verbatim with a warning. |
| YAML, YML, TOML, INI, CFG, CONF, ENV, PROPERTIES | Text is preserved in a format-labeled fence. | These formats are not semantically parsed. |
| Plain text | TXT, MD, LOG, SRT, VTT, RST, and detected text are preserved. | Encoding fallbacks are labeled when relevant. Unknown extensions are only treated as text after a content probe. |

## Images

| Format | Current behavior | Limits and gaps |
|---|---|---|
| PNG, JPG/JPEG, WEBP, GIF, BMP | Local Tesseract OCR extracts visible text, filters low-confidence noise (icon misreads, dialog button chrome, faint background text), reflows wrapped lines, and reports confidence over the kept words. | Photos or diagrams without text are not described. OCR language is English. Scanned PDFs and embedded DOCX images go through the same cleanup. |
| SVG | Text elements are extracted directly; otherwise the SVG is rasterized for OCR. | Visual meaning beyond text is not inferred. |
| TIFF | Routed to the image converter. | Browser decoding is not dependable for TIFF; conversion may fail with a clear error. |
| Image metadata | Agreed product scope: extract useful local metadata, excluding GPS by default. | Not implemented in the current source yet. |

The bundled OCR model runs locally. OCR is fixed on in current product behavior;
it is not a user-facing setting.

Every converted file is emitted as an identical section — heading, metadata
table, warnings, content, end marker — so all formats stay consistent. The
table always carries File name, Extension, Type, Words, Characters, and OCR
(confidence score, page coverage, or N/A), plus only the extra rows that file
kind actually has (Pages, Sheets, Slides, Tables, Chapters, Rows, Dimensions,
Title, Files inside).

## Archives

| Format | Current behavior | Limits and gaps |
|---|---|---|
| ZIP | Files are converted recursively; each entry keeps its archive path as a boundary. Per-entry failures are reported. | Maximum nesting depth is 3, maximum 50 entries per archive, and maximum 200 entries across one top-level archive tree. Files over 150 MB are rejected. Expanded data is capped at 300 MB per archive tree; entries that exceed a cap are skipped with a warning. Hidden files and common OS metadata files are skipped. |

## Explicitly out of scope

- RSS, Wikipedia, YouTube, Bing search results, and general webpages or URLs.
- Jupyter notebooks (`.ipynb`) and Outlook messages (`.msg`).
- Audio and video files.
- Legacy Word and PowerPoint binaries (`.doc`, `.ppt`).
- Azure Document Intelligence and Azure Content Understanding. These are remote
  services and would require sending source files away from the device.
- Remote LLM image descriptions.
- 7z, RAR, tar, and other non-ZIP archives.

## General safety and output limits

- 150 MB per input file.
- 400 PDF pages; 300 PPTX slides; 25 spreadsheet sheets; row and column caps as
  listed above.
- ZIP entry, nesting, and expanded-size caps as listed above.
- The inserted Markdown is capped by the configured insert-size limit (default
  120,000 characters) and receives an explicit truncation marker. Copy and
  Download retain the full converted bundle. Chat context and message limits
  still apply.
