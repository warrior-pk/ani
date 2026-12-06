/** CSV / TSV → GFM table via SheetJS (handles quoting, BOM, delimiters). */
import { readWorkbook } from './engines.js';
import { mdTable } from './util.js';

export async function convert(file: File, ctx: any) {
  const tsv = ctx.ext === 'tsv' || ctx.mime === 'text/tab-separated-values';
  const { XLSX, wb } = await readWorkbook(file, {
    type: 'array',
    raw: false,
    FS: tsv ? '\t' : undefined,
    codepage: 65001,
  });
  const warnings: string[] = [];
  const sections: string[] = [];
  const sheetNames = wb.SheetNames.slice(0, 20);
  if (wb.SheetNames.length > 20) {
    warnings.push(`Workbook has ${wb.SheetNames.length} sheets; showing the first 20.`);
  }
  for (const name of sheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '', raw: false });
    const { markdown, warnings: tableWarnings } = mdTable(rows, { maxRows: 400, maxCols: 30 });
    warnings.push(...tableWarnings);
    if (rows.length) {
      sections.push(`**${name}**\n\n${markdown}`);
    }
  }
  if (!sections.length) {
    return { markdown: '_(no data found)_', warnings: ['The file appears to be empty.'], meta: { kind: 'csv' } };
  }
  return { markdown: sections.join('\n\n'), warnings, meta: { kind: 'csv', rows: sections.length } };
}

export const extensions = new Set(['csv', 'tsv']);
