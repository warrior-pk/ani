/**
 * Format dispatcher: one entry point that routes a File to its converter and
 * assembles batches into Markdown. Format identification lives in
 * `./identify.js`; this module owns the converter registry, execution, and
 * batch orchestration. All work runs locally in the browser.
 */
import { ConverterError, countWords, MAX_FILE_BYTES, fmtBytes } from './util.js';
import { assemble } from '../assemble.js';
import { identifyFormat } from './identify.js';
import type { ExtensionSettings } from '../settings.js';
import type {
  ArchiveBudget,
  ConvertedFile,
  ConverterContext,
  ConverterMeta,
  ConverterModule,
  ConverterResult,
  ProgressCallback,
} from './types.js';
import * as textConv from './text.js';
import * as dataConv from './data.js';
import * as csvConv from './csv.js';
import * as htmlConv from './html.js';
import * as pdfConv from './pdf.js';
import * as docxConv from './docx.js';
import * as xlsxConv from './xlsx.js';
import * as pptxConv from './pptx.js';
import * as epubConv from './epub.js';
import * as zipConv from './zip.js';
import * as rtfConv from './rtf.js';
import * as imageConv from './image.js';

/** ext → converter module */
const BY_EXT = new Map<string, ConverterModule>();
function register(mod: ConverterModule) {
  for (const ext of mod.extensions || []) BY_EXT.set(ext, mod);
}
register(textConv);
register(dataConv);
register(csvConv);
register(htmlConv);
register(pdfConv);
register(docxConv);
register(xlsxConv);
register(pptxConv);
register(epubConv);
register(zipConv);
register(rtfConv);
register(imageConv);

// PDF has no `extensions` export (context-driven format).
BY_EXT.set('pdf', pdfConv);

/** Converts one file. Throws ConverterError with `.message` and `.hint`. */
export async function convertFile(
  file: File,
  settings: ExtensionSettings,
  onProgress: ProgressCallback = () => {},
  depth = 0,
  archiveBudget: ArchiveBudget = { remainingEntries: 200, remainingBytes: 300 * 1024 * 1024 }
): Promise<ConvertedFile> {
  if (file.size > MAX_FILE_BYTES) {
    throw new ConverterError(
      `File is ${fmtBytes(file.size)} — over the ${fmtBytes(MAX_FILE_BYTES)} in-browser limit.`
    );
  }
  if (file.size === 0) {
    throw new ConverterError('File is empty (0 bytes).');
  }

  const { mod, ext, warnings: routeWarnings } = await identifyFormat(file, BY_EXT, onProgress);

  const ctx = makeCtx(ext, file.type, settings, onProgress, depth, archiveBudget);
  const result = await mod.convert(file, ctx);
  result.warnings = [...routeWarnings, ...(result.warnings || [])];
  return finish(result, file);
}

function makeCtx(
  ext: string,
  mime: string,
  settings: ExtensionSettings,
  onProgress: ProgressCallback,
  depth: number,
  archiveBudget: ArchiveBudget
): ConverterContext {
  return {
    ext,
    mime,
    settings,
    onProgress,
    depth,
    archiveBudget,
    /** Used by zip.js to convert nested entries. */
    convertEntry: (name: string, buf: ArrayBuffer, entrySettings: ExtensionSettings) => {
      const sub = new File([buf], name, { type: 'application/octet-stream' });
      return convertFile(sub, entrySettings, () => {}, depth + 1, archiveBudget);
    },
  };
}

function finish(result: ConverterResult, file: File): ConvertedFile {
  const markdown = result.markdown || '';
  return {
    ok: true,
    markdown,
    warnings: result.warnings || [],
    meta: result.meta || {},
    stats: {
      words: countWords(markdown),
      chars: markdown.length,
      bytes: file.size,
    },
  };
}

export interface BatchFileState {
  name: string;
  state: 'pending' | 'working' | 'done' | 'error';
  words?: number;
  note?: string;
}

export interface BatchProgressSnapshot {
  phase: 'converting';
  files: BatchFileState[];
  message: string;
}

export interface BatchEntry {
  key: string;
  file: File;
  status: 'working' | 'done' | 'error';
  ok: boolean;
  markdown?: string;
  warnings?: string[];
  meta?: ConverterMeta;
  stats?: { words: number; chars: number; bytes: number };
  error?: { message: string; hint: string };
}

/** Converts a batch and assembles the successful results into one bundle. */
export async function convertBatch(
  files: File[],
  settings: ExtensionSettings,
  {
    onProgress,
  }: {
    onProgress?: (snapshot: BatchProgressSnapshot, throttled?: boolean) => Promise<void> | void;
  } = {}
) {
  const view: BatchFileState[] = files.map((file) => ({
    name: file.name,
    state: 'pending',
  }));
  const results: BatchEntry[] = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const fileView = view[i];
    fileView.state = 'working';
    if (onProgress) {
      await onProgress({ phase: 'converting', files: view, message: `Converting ${file.name}…` }, false);
    }

    const entry: BatchEntry = { key: `${i}::${file.name}::${file.size}`, file, status: 'working', ok: false };
    results.push(entry);

    try {
      const res = await convertFile(file, settings, (_frac, label) => {
        if (onProgress) {
          onProgress({ phase: 'converting', files: view, message: label }, true);
        }
      });
      Object.assign(entry, {
        status: 'done',
        ok: true,
        markdown: res.markdown,
        warnings: res.warnings,
        meta: res.meta,
        stats: res.stats,
      });
      fileView.state = 'done';
      fileView.words = res.stats.words || 0;
      if (onProgress) {
        await onProgress({ phase: 'converting', files: view, message: `${file.name} done` }, false);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const hint = err instanceof ConverterError ? err.hint : '';
      Object.assign(entry, {
        status: 'error',
        ok: false,
        error: { message, hint },
      });
      fileView.state = 'error';
      fileView.note = message;
      if (onProgress) {
        await onProgress({ phase: 'converting', files: view, message: `${file.name} failed` }, false);
      }
    }
  }

  const okResults = results.filter((r) => r.ok && r.markdown);
  const bundle = okResults.length ? assemble(results, settings) : null;
  const firstErr = results.find((r) => !r.ok && r.error)?.error;
  const error = okResults.length ? null : (firstErr ? firstErr.message : 'no file could be converted');

  return {
    ok: okResults.length > 0,
    results,
    view,
    bundle,
    error,
  };
}
