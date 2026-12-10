import 'server-only';

import ExcelJS from 'exceljs';
import { activeBoard, boqLines, enclosureNotes } from '../domain/document';
import type { PanelDocument } from '../domain/types';

const HEADERS = ['שורה', 'תיאור ציוד', 'זרם', 'קטבים', 'אופיין', 'זרם פחת', 'כושר ניתוק', 'כמות', 'סימונים'] as const;

/** Quantities only. Prices stay empty. The sheet is right to left. */
export async function renderPanelBoqXlsx(document: PanelDocument): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('כמויות', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 2 }],
  });
  sheet.columns = [
    { width: 10 },
    { width: 36 },
    { width: 12 },
    { width: 12 },
    { width: 12 },
    { width: 14 },
    { width: 16 },
    { width: 10 },
    { width: 28 },
  ];
  sheet.mergeCells('A1:I1');
  const title = sheet.getRow(1);
  title.getCell(1).value = `${activeBoard(document).name} · כתב כמויות`;
  title.font = { name: 'Calibri', bold: true, size: 16 };
  title.height = 24;
  const header = sheet.getRow(2);
  HEADERS.forEach((label, index) => {
    const cell = header.getCell(index + 1);
    cell.value = label;
    cell.font = { name: 'Calibri', bold: true, size: 12 };
    cell.alignment = { horizontal: 'right' };
  });
  const rows = [
    ...boqLines(document).map((line) => [
      line.label,
      line.amps != null ? `${line.amps}A` : '',
      line.poles,
      line.curve ?? '',
      line.residualMa != null ? `${line.residualMa}mA` : '',
      line.kiloAmps != null ? `${line.kiloAmps}kA` : '',
      line.quantity,
      line.tags.join(', '),
    ]),
    ...enclosureNotes(document).map((note) => [note.label, '', '', '', '', '', note.quantity, '']),
  ];
  rows.forEach((cells, index) => {
    const row = sheet.addRow([index + 1, ...cells]);
    row.font = { name: 'Calibri', size: 12 };
    row.alignment = { horizontal: 'right' };
  });
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}
