import { rowsFromSheet, type ExternalMapping, type ExternalRow } from '../domain/external-boq';

export type ExternalSheetMatrix = {
  readonly name: string;
  readonly matrix: (string | number | null)[][];
};

function parseCsv(text: string): (string | number | null)[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
      continue;
    }
    if (char === '"') quoted = true;
    else if (char === ',') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else if (char !== '\r') cell += char;
  }
  row.push(cell);
  if (row.some((value) => value.trim())) rows.push(row);
  return rows;
}

function excelCell(value: unknown): string | number | null {
  if (value == null) return null;
  if (typeof value === 'number' || typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (typeof value === 'object' && value && 'result' in value) {
    return excelCell((value as { result?: unknown }).result);
  }
  if (typeof value === 'object' && value && 'richText' in value) {
    const parts = (value as { richText?: { text?: string }[] }).richText ?? [];
    return parts.map((part) => part.text ?? '').join('');
  }
  if (typeof value === 'object' && value && 'text' in value) return String((value as { text: unknown }).text);
  return String(value);
}

export async function readExternalFile(file: File): Promise<{
  rows: ExternalRow[];
  sheets: ExternalSheetMatrix[];
  ambiguous: boolean;
  unsupported: boolean;
  mapping: ExternalMapping;
}> {
  const name = file.name.toLowerCase();
  if (name.endsWith('.xls') && !name.endsWith('.xlsx')) {
    return { rows: [], sheets: [], ambiguous: true, unsupported: true, mapping: {} };
  }
  const sheets: ExternalSheetMatrix[] = [];
  if (name.endsWith('.csv')) {
    sheets.push({ name: file.name, matrix: parseCsv(await file.text()) });
  } else {
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const bytes = new Uint8Array(await file.arrayBuffer());
    await (workbook.xlsx.load as unknown as (data: Uint8Array) => Promise<unknown>)(bytes);
    workbook.eachSheet((sheet) => {
      const matrix: (string | number | null)[][] = [];
      sheet.eachRow({ includeEmpty: true }, (row) => {
        const values: (string | number | null)[] = [];
        row.eachCell({ includeEmpty: true }, (cell, col) => {
          values[col - 1] = excelCell(cell.value);
        });
        matrix.push(values);
      });
      sheets.push({ name: sheet.name, matrix });
    });
  }
  const rows: ExternalRow[] = [];
  let ambiguous = false;
  let mapping: ExternalMapping = {};
  for (const sheet of sheets) {
    const parsed = rowsFromSheet(sheet.name, sheet.matrix);
    if (parsed.ambiguous) ambiguous = true;
    else {
      mapping = parsed.mapping;
      rows.push(...parsed.rows);
    }
  }
  if (rows.length === 0) ambiguous = true;
  return { rows, sheets, ambiguous, unsupported: false, mapping };
}

export function applyExternalMapping(sheets: readonly ExternalSheetMatrix[], mapping: ExternalMapping): ExternalRow[] {
  return sheets.flatMap((sheet) => rowsFromSheet(sheet.name, sheet.matrix, mapping).rows);
}
