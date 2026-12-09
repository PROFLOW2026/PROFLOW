import 'server-only';

import { readFile } from 'node:fs/promises';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb } from 'pdf-lib';
import { hebrewFontCandidatePaths } from '@/modules/reports/application/render-pdf';
import { activeBoard, boqLines, deviceLabel } from '../domain/document';
import type { PanelDocument } from '../domain/types';

async function hebrewFontBytes(): Promise<Buffer> {
  for (const fontPath of hebrewFontCandidatePaths()) {
    try {
      return await readFile(fontPath);
    } catch {
      // Try the next candidate path shipped with the reports module.
    }
  }
  throw new Error('panel_pdf_font');
}

/** Hebrew schedule of the same document the screen is editing. Not a standards certificate. */
export async function renderPanelPdf(document: PanelDocument): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await hebrewFontBytes(), { subset: true });
  const board = activeBoard(document);
  const lines = [
    document.name,
    'מסמך תכנון מתוך המודל. אינו אישור לפי תקן.',
    'אביזרים',
    ...board.devices.map((device) => deviceLabel(device)),
    'מעגלים',
    ...board.circuits.map((circuit) => circuit.name),
    'כמויות — לא מאומת מקצועית',
    ...boqLines(document).map((line) => `${line.quantity} × ${line.label}`),
  ];
  let page = pdf.addPage([595, 842]);
  let y = 800;
  for (const line of lines) {
    if (y < 48) {
      page = pdf.addPage([595, 842]);
      y = 800;
    }
    const width = font.widthOfTextAtSize(line, 11);
    page.drawText(line, { x: Math.max(36, 560 - width), y, size: 11, font, color: rgb(0.1, 0.1, 0.1) });
    y -= 16;
  }
  return pdf.save();
}
