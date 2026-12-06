/** Spreadsheets → one GFM table per sheet. SheetJS handles every dialect. */
import { readWorkbook } from './engines.js';
import { mdTable, ConverterError } from './util.js';

const MAX_SHEETS = 25;

export async function convert(file: File, _ctx?: any) {
  const { XLSX, wb } = await readWorkbook(file, { type: 'array', cellDates: true });

  const warnings: string[] = [];
  const sections: string[] = [];
  const names = wb.SheetNames.slice(0, MAX_SHEETS);
  if (wb.SheetNames.length > MAX_SHEETS) {
    warnings.push(`Workbook has ${wb.SheetNames.length} sheets; showing the first ${MAX_SHEETS}.`);
  }

  for (const name of names) {
    const ws = wb.Sheets[name];
    if (!ws) continue;
    const rows: unknown[][] = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '', raw: false });
    const nonEmpty = rows.filter((r: unknown[]) => r.some((c: unknown) => String(c ?? '').trim())).length;
    if (!nonEmpty) continue;

    const { markdown, warnings: tw } = mdTable(rows, { maxRows: 300, maxCols: 30 });
    warnings.push(...tw);
    sections.push(
      `### Sheet: ${name}\n\n${markdown}`
    );
  }

  if (!sections.length) {
    throw new ConverterError('No sheet in this workbook contains data.');
  }
  return { markdown: sections.join('\n\n---\n\n'), warnings, meta: { kind: 'spreadsheet', sheets: sections.length } };
}

export const extensions = new Set(['xlsx', 'xlsm', 'xlsb', 'xls', 'ods']);
