/** ZIP → recursively convert contained files within shared entry and depth limits. */
import { openZip } from './engines.js';
import { ConverterError } from './util.js';
import type { ConverterContext, ConverterResult } from './types.js';

const MAX_ENTRIES_PER_ARCHIVE = 50;
const MAX_NESTED_DEPTH = 3;
const MAX_ENTRY_BYTES = 150 * 1024 * 1024;
const MAX_ARCHIVE_TREE_BYTES = 300 * 1024 * 1024;

export async function convert(file: File, ctx: ConverterContext): Promise<ConverterResult> {
  if (ctx.depth > MAX_NESTED_DEPTH) {
    throw new ConverterError(`Nested ZIP depth exceeds the limit of ${MAX_NESTED_DEPTH}.`);
  }

  const zip = await openZip(file, {
    formatLabel: 'ZIP archive',
    corruptMessage: 'This file is not a readable ZIP archive.',
  });

  const names = Object.keys(zip.files).filter((n) => {
    const f = zip.files[n];
    if (f.dir) return false;
    const base = n.split('/').pop() || '';
    return !n.startsWith('__MACOSX') && !base.startsWith('.') && !/(Thumbs\.db|desktop\.ini)$/i.test(base);
  });

  if (!names.length) throw new ConverterError('The archive is empty.');

  const warnings: string[] = [];
  const sections: string[] = [];
  const skip = (name: string, reason: string) => {
    const warning = `${name}: ${reason}`;
    warnings.push(warning);
    sections.push(`### ${name}\n\n> **Warning:** ${warning}`);
  };
  const remaining = ctx.archiveBudget?.remainingEntries ?? MAX_ENTRIES_PER_ARCHIVE;
  const pickedCount = Math.min(names.length, MAX_ENTRIES_PER_ARCHIVE, remaining);
  const picked = names.slice(0, pickedCount);
  if (names.length > picked.length) {
    warnings.push(`Archive has ${names.length} files; converted ${picked.length} due to the per-archive or overall ZIP entry limit.`);
  }

  for (let i = 0; i < picked.length; i++) {
    const name = picked[i];
    ctx.onProgress?.(i / picked.length, `Archived file ${i + 1} of ${picked.length}`);
    if (ctx.archiveBudget) ctx.archiveBudget.remainingEntries--;
    try {
      const zipEntry = zip.file(name);
      const uncompressedSize = Number(zip.files[name]?._data?.uncompressedSize);
      const remainingBytes = ctx.archiveBudget?.remainingBytes ?? MAX_ARCHIVE_TREE_BYTES;
      if (!Number.isFinite(uncompressedSize) || uncompressedSize < 0) {
        skip(name, 'skipped because its expanded size could not be verified safely.');
        continue;
      }
      if (uncompressedSize > MAX_ENTRY_BYTES) {
        skip(name, `skipped because its uncompressed size exceeds ${MAX_ENTRY_BYTES / (1024 * 1024)} MB.`);
        continue;
      }
      if (uncompressedSize > remainingBytes) {
        skip(name, "skipped because the ZIP tree's expanded-size limit was reached.");
        continue;
      }
      if (ctx.archiveBudget) {
        ctx.archiveBudget.remainingBytes -= uncompressedSize;
      }

      const entryBuf = await zipEntry.async('arraybuffer');
      if (entryBuf.byteLength > MAX_ENTRY_BYTES || entryBuf.byteLength > uncompressedSize) {
        skip(name, 'skipped because its expanded size exceeded the verified limit.');
        continue;
      }
      const res = await ctx.convertEntry(name, entryBuf, ctx.settings);
      sections.push(`### ${name}\n\n${res.markdown}`);
      for (const w of res.warnings || []) warnings.push(`${name}: ${w}`);
    } catch (err: unknown) {
      sections.push(`### ${name}\n\n> **Warning:** Could not convert: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    markdown: sections.join('\n\n---\n\n'),
    warnings,
    meta: { kind: 'archive', entries: picked.length, total: names.length },
  };
}

export const extensions = new Set(['zip']);
