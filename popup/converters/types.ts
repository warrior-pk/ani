/**
 * Shared converter pipeline types. Every converter module exports
 * `convert(file, ctx)` returning `{ markdown, warnings, meta }`, and throws
 * `ConverterError` for deliberate, explained failures. `ctx` carries settings,
 * progress, and shared budgets — never loosely-typed payloads.
 */
import type { ExtensionSettings } from '../settings.js';

export type ProgressCallback = (frac: number, label: string) => void;

export interface ArchiveBudget {
  remainingEntries: number;
  remainingBytes: number;
}

export interface ConvertedFile {
  ok: boolean;
  markdown: string;
  warnings: string[];
  meta: ConverterMeta;
  stats: { words: number; chars: number; bytes: number };
}

export interface ConverterContext {
  ext: string;
  mime: string;
  settings: ExtensionSettings;
  onProgress: ProgressCallback;
  depth: number;
  archiveBudget: ArchiveBudget;
  /** Used by zip.js to convert nested entries. */
  convertEntry: (name: string, buf: ArrayBuffer, entrySettings: ExtensionSettings) => Promise<ConvertedFile>;
}

export interface ConverterMeta {
  kind: string;
  [key: string]: unknown;
}

export interface ConverterResult {
  markdown: string;
  warnings: string[];
  meta: ConverterMeta;
}

export interface ConverterModule {
  extensions?: Set<string>;
  convert: (file: File, ctx: ConverterContext) => Promise<ConverterResult>;
}

/** One Tesseract word with its recognition confidence (0–100). */
export interface OcrWord {
  text: string;
  confidence: number;
}

/** Structured OCR output: raw text plus per-word confidences for filtering. */
export interface OcrResult {
  text: string;
  /** Mean confidence (0–100) across recognised words, or the engine mean. */
  confidence: number;
  words: OcrWord[];
}
