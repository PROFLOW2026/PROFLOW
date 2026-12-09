import 'server-only';

import ExcelJS from 'exceljs';
import { boqLines } from '../domain/document';
import type { PanelDocument } from '../domain/types';

/** Quantities only. Prices stay empty unless the model already has them — it does not. */
export async function renderPanelBoqXlsx(document: PanelDocument): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('כמויות');
  sheet.views = [{ rightToLeft: true }];
  sheet.columns = [
    { header: 'שורה', key: 'line', width: 8 },
    { header: 'תיאור ציוד', key: 'label', width: 36 },
    { header: 'זרם', key: 'amps', width: 10 },
    { header: 'קטבים', key: 'poles', width: 10 },
    { header: 'אופיין', key: 'curve', width: 10 },
    { header: 'כושר ניתוק', key: 'ka', width: 14 },
    { header: 'כמות', key: 'quantity', width: 10 },
    { header: 'סימונים', key: 'tags', width: 28 },
  ];
  boqLines(document).forEach((line, index) => {
    sheet.addRow({
      line: index + 1,
      label: line.label,
      amps: line.amps ?? '',
      poles: line.poles,
      curve: line.curve ?? '',
      ka: line.kiloAmps ?? '',
      quantity: line.quantity,
      tags: line.tags.join(', '),
    });
  });
  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer);
}
