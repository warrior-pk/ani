# Conversion behavior and status

The extension converts supported local files into Markdown in the browser,
without runtime network calls. It aims to preserve useful extracted content,
report partial or failed extraction clearly, and document format-specific
limits in [`FORMATS.md`](FORMATS.md).

## Product trade-offs

- Conversion remains on-device. Remote analyzers, remote image descriptions,
  audio transcription services, and remote source fetchers are outside scope.
- Local OCR adds text extraction for images and scanned PDFs. It is the largest
  current vendored engine, so new bundled models need a separate value and size
  review.
- Per-format caps protect browser memory and chat usability. When a cap or
  extraction problem affects output, the user receives a warning rather than
  an unmarked partial result.
- Unsupported legacy `.doc` and `.ppt` files are not presented as conversions.
  The available salvage path cannot preserve structure reliably; users are
  directed to resave as DOCX/PPTX or PDF.

## Current implementation notes

- The dispatcher uses file extensions, selected MIME types, signatures for
  common binaries, and ZIP package inspection. It warns when detected content
  differs from the filename.
- `.ipynb` and `.msg` are outside the supported file scope and have no
  converter module.
- Representative-file validation is still required for extra spreadsheet
  variants, image metadata extraction, recursive ZIP edge cases, and any
  converter changed to improve extraction quality.
