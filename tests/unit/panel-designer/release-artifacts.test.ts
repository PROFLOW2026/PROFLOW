import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { PDFDocument } from 'pdf-lib';
import { renderPanelBoqXlsx } from '@/modules/panel-designer/application/boq-xlsx';
import { renderPanelPdf } from '@/modules/panel-designer/application/pdf';
import { emptyPanelDocument } from '@/modules/panel-designer/domain/cabinet';
import { apartmentBoardDocument } from '@/modules/panel-designer/domain/apartment';
import { applyControlTemplate } from '@/modules/panel-designer/domain/control-templates';
import { activeBoard, boqLines, toggleBusbar } from '@/modules/panel-designer/domain/document';
import { drawingContext, frontPages } from '@/modules/panel-designer/domain/drawing';
import { renderPanelDxf } from '@/modules/panel-designer/domain/dxf';
import { addDoorDevice, assemblyPages, customEnvelope } from '@/modules/panel-designer/domain/industrial';
import { addDuct, addPlateDevice, setBusbarBox } from '@/modules/panel-designer/domain/layout';
import { addEmptyBoard, duplicateBoard, updateActiveBoard } from '@/modules/panel-designer/domain/multi-board';
import { addSchematicSymbol, connectSymbols, createBlankSheet } from '@/modules/panel-designer/domain/schematic';

function must<T extends { ok: boolean; document: Parameters<typeof activeBoard>[0] }>(result: T): T & { ok: true } {
  expect(result.ok).toBe(true);
  return result as T & { ok: true };
}

function texts(dxf: string): string[] {
  const lines = dxf.split(/\r?\n/);
  const found: string[] = [];
  for (let index = 0; index < lines.length - 1; index += 1) {
    if (lines[index] === '1' || lines[index] === '3') found.push(lines[index + 1] ?? '');
  }
  return found;
}

function industrialDocument() {
  let document = emptyPanelDocument({ name: 'לוח תעשייתי', kind: 'custom', rows: 8, modules: 24, fields: 1, sourceName: 'רשת' });
  const envelope = customEnvelope({ widthMm: 800, heightMm: 2000, depthMm: 400, ductMm: 50, plateInsetMm: 25 });
  document = updateActiveBoard(document, { envelope: addDoorDevice(addDoorDevice(envelope!, 'לחצן חירום'), 'מנורה') });
  document = must(toggleBusbar(document, 'פס צבירה')).document;
  const barId = activeBoard(document).busbars[0]!.id;
  document = must(setBusbarBox(document, barId, { xMm: 40, yMm: 20, wMm: 700, hMm: 40, depthMm: 30 })).document;
  document = must(addDuct(document, { xMm: 20, yMm: 80, wMm: 40, hMm: 1600 })).document;
  document = must(addPlateDevice(document, {
    libraryItemId: 'plate-generic',
    poles: 3,
    widthModules: 3,
    label: 'מפסק יצוק',
    amps: 250,
    xMm: 120,
    yMm: 180,
    wMm: 140,
    hMm: 220,
    dMm: 110,
  })).document;
  document = must(applyControlTemplate(document, 'dol-draft')).document;
  const sheet = must(createBlankSheet(document, 'דף פיקוד')).document;
  const sheetId = activeBoard(sheet).sheets?.at(-1)?.id ?? '';
  const first = must(addSchematicSymbol(sheet, sheetId, 'coil', 80, 80)).document;
  const second = must(addSchematicSymbol(first, sheetId, 'contact', 180, 80)).document;
  const symbols = activeBoard(second).schematic?.symbols ?? [];
  return must(connectSymbols(second, symbols[0]!.id, symbols[1]!.id)).document;
}

describe('release drawings', () => {
  it('keeps a tall cabinet readable and writes the Hebrew deliverables', async () => {
    const tall = emptyPanelDocument({ name: 'ארון גבוה', kind: 'custom', rows: 20, modules: 12, fields: 1 });
    const front = frontPages(tall, drawingContext('חברה לדוגמה', '10.12.2026'));
    expect(front.length).toBeGreaterThan(1);
    const railLabels = front.flatMap((page) => page.marks.filter((mark) => mark.t === 'text' && mark.text.includes('מסילה ')).map((mark) => mark.t === 'text' ? mark.text : ''));
    expect(railLabels).toHaveLength(20);
    expect(new Set(railLabels).size).toBe(20);
    const withEnvelope = updateActiveBoard(tall, { envelope: customEnvelope({ widthMm: 600, heightMm: 2200, depthMm: 300 }) });
    const assembly = assemblyPages(withEnvelope);
    const railLines = assembly.reduce((sum, page) => sum + page.marks.filter((mark) => mark.t === 'line' && mark.sw === 2).length, 0);
    expect(railLines).toBe(20);
    expect(assembly.every((page) => page.marks.every((mark) => {
      if (mark.t === 'text') return mark.size >= 8 && mark.x >= 8 && mark.x <= page.width - 8 && mark.y >= 8 && mark.y <= page.height - 8;
      if (mark.t === 'rect') return mark.x >= 0 && mark.y >= 0 && mark.x + mark.w <= page.width + 1 && mark.y + mark.h <= page.height + 1;
      return true;
    }))).toBe(true);

    const modular = apartmentBoardDocument();
    const industrial = industrialDocument();
    const copied = must(duplicateBoard(modular, modular.boards[0]!.id, 'דירה 2')).document;
    const multi = must(addEmptyBoard(copied, 'לוח קומה')).document;
    const lines = boqLines(multi);
    expect(lines.reduce((sum, line) => sum + line.quantity, 0)).toBe(multi.boards.slice(0, 2).reduce((sum, board) => sum + board.devices.length, 0));
    expect(lines.some((line) => line.tags.some((tag) => tag.includes('דירה 2')))).toBe(true);

    const modularPdf = await renderPanelPdf(modular, 'set', { companyName: 'חברה לדוגמה', date: '10.12.2026' });
    const industrialPdf = await renderPanelPdf(industrial, 'set', { companyName: 'חברה לדוגמה', date: '10.12.2026' });
    const multiPdf = await renderPanelPdf(multi, 'set', { companyName: 'חברה לדוגמה', date: '10.12.2026' });
    const modularDoc = await PDFDocument.load(modularPdf);
    const industrialDoc = await PDFDocument.load(industrialPdf);
    expect(modularDoc.getPageCount()).toBeGreaterThanOrEqual(4);
    expect(industrialDoc.getPageCount()).toBeGreaterThan(modularDoc.getPageCount());
    const first = industrialDoc.getPage(0);
    expect(first.getWidth()).toBeGreaterThan(1000);
    expect(first.getHeight()).toBeGreaterThan(700);

    const dxf = renderPanelDxf(industrial, 'set', { companyName: 'חברה לדוגמה', date: '10.12.2026' });
    expect(dxf).toContain('AC1024');
    expect(dxf).toContain('EOF');
    const written = texts(dxf);
    expect(written.some((text) => text.includes('חברה לדוגמה'))).toBe(true);
    expect(written.some((text) => text.includes('פלטת הרכבה'))).toBe(true);
    expect(written.some((text) => text.includes('דלת הלוח'))).toBe(true);
    expect(written.some((text) => text.includes('טיוטה'))).toBe(true);
    const frontOnly = renderPanelDxf(industrial, 'front', { companyName: 'חברה לדוגמה', date: '10.12.2026' });
    expect(texts(frontOnly).some((text) => text.includes('דלת הלוח'))).toBe(false);
    expect(frontOnly.split('0\nLINE').length).toBeGreaterThan(2);

    const xlsx = await renderPanelBoqXlsx(multi);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(Buffer.from(xlsx) as unknown as ExcelJS.Buffer);
    const sheet = book.getWorksheet('כמויות');
    expect(sheet?.views[0]?.rightToLeft).toBe(true);
    expect(String(sheet?.getRow(1).getCell(1).value)).toContain('כתב כמויות');
    expect(String(sheet?.getRow(2).getCell(2).value)).toBe('תיאור ציוד');
    expect(Number(sheet?.getRow(3).getCell(8).value)).toBeGreaterThan(0);

    if (!process.env.CI) {
      const dir = join(process.cwd(), '.scratch', 'panel-release');
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'modular-set.pdf'), modularPdf);
      writeFileSync(join(dir, 'industrial-set.pdf'), industrialPdf);
      writeFileSync(join(dir, 'multi-set.pdf'), multiPdf);
      writeFileSync(join(dir, 'modular-front.pdf'), await renderPanelPdf(modular, 'front', { companyName: 'חברה לדוגמה', date: '10.12.2026' }));
      writeFileSync(join(dir, 'modular-sld.pdf'), await renderPanelPdf(modular, 'sld', { companyName: 'חברה לדוגמה', date: '10.12.2026' }));
      writeFileSync(join(dir, 'modular-boq.pdf'), await renderPanelPdf(multi, 'boq', { companyName: 'חברה לדוגמה', date: '10.12.2026' }));
      writeFileSync(join(dir, 'tall-front.pdf'), await renderPanelPdf(withEnvelope, 'front', { companyName: 'חברה לדוגמה', date: '10.12.2026' }));
      writeFileSync(join(dir, 'industrial-set.dxf'), dxf, 'utf8');
      writeFileSync(join(dir, 'modular-front.dxf'), renderPanelDxf(modular, 'front', { companyName: 'חברה לדוגמה', date: '10.12.2026' }), 'utf8');
      writeFileSync(join(dir, 'consolidated-boq.xlsx'), xlsx);
    }
  });
});
