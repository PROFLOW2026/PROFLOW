import ExcelJS from 'exceljs';
import type { ScheduleTable } from './schedule-lists';

function cellText(value: unknown): string {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('text' in value && typeof value.text === 'string') return value.text;
    if ('result' in value && value.result != null) return cellText(value.result);
    if ('richText' in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => (part && typeof part === 'object' && 'text' in part ? String(part.text) : '')).join('');
    }
  }
  return String(value);
}

/** Every worksheet, including empty ones. The first row is kept so the user can map it. */
export async function readWorkbookSheets(data: ArrayBuffer | Uint8Array): Promise<{ name: string; matrix: string[][] }[]> {
  const workbook = new ExcelJS.Workbook();
  const bytes = data instanceof Uint8Array ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data;
  await workbook.xlsx.load(bytes as ArrayBuffer);
  return workbook.worksheets.map((sheet) => {
    const matrix: string[][] = [];
    sheet.eachRow((row) => {
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      matrix.push(values.map((value) => cellText(value)));
    });
    return { name: sheet.name, matrix };
  });
}

/** Real xlsx workbook. Prices are not written. */
export async function renderScheduleXlsx(table: ScheduleTable): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(table.title.slice(0, 31), {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }],
  });
  sheet.addRow(table.columns.map((column) => column.title));
  for (const row of table.rows) sheet.addRow([...row]);
  sheet.getRow(1).font = { bold: true };
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}
