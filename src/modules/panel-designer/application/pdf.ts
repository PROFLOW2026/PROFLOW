import 'server-only';

import { readFile } from 'node:fs/promises';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { hebrewFontCandidatePaths } from '@/modules/reports/application/render-pdf';
import { equipmentLabel } from '../domain/catalog';
import { activeBoard, boqLines, singleLine } from '../domain/document';
import type { PanelDocument } from '../domain/types';

export type PanelPdfKind = 'front' | 'sld' | 'circuits' | 'boq' | 'labels' | 'set';

const INK = rgb(0.12, 0.14, 0.16);
const MUTED = rgb(0.35, 0.38, 0.42);
const LINE = rgb(0.25, 0.28, 0.32);
const PAPER = rgb(1, 1, 1);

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

interface Sheet {
  readonly pdf: PDFDocument;
  readonly font: PDFFont;
  readonly document: PanelDocument;
  page: PDFPage;
  index: number;
  readonly width: number;
  readonly height: number;
}

/** pdf-lib draws glyphs left to right, so Hebrew runs are reversed into visual order. */
export function visualRtl(input: string): string {
  const reversed = [...input].reverse().join('');
  return reversed.replace(/[A-Za-z0-9.+#/%_-]+/g, (token) => [...token].reverse().join(''));
}

function drawRtl(page: PDFPage, font: PDFFont, text: string, right: number, y: number, size: number, color = INK) {
  const safe = visualRtl(text.replace(/\s+/g, ' ').trim());
  if (!safe) return;
  const width = font.widthOfTextAtSize(safe, size);
  page.drawText(safe, { x: Math.max(12, right - width), y, size, font, color });
}

function openSheet(sheet: Sheet, title: string) {
  sheet.index += 1;
  sheet.page = sheet.pdf.addPage([sheet.width, sheet.height]);
  const page = sheet.page;
  page.drawRectangle({ x: 16, y: 16, width: sheet.width - 32, height: sheet.height - 32, borderColor: LINE, borderWidth: 1.4, color: PAPER });
  page.drawRectangle({ x: 16, y: 16, width: sheet.width - 32, height: 78, borderColor: LINE, borderWidth: 1 });
  page.drawLine({ start: { x: sheet.width * 0.42, y: 16 }, end: { x: sheet.width * 0.42, y: 94 }, thickness: 0.8, color: LINE });
  const board = activeBoard(sheet.document);
  const right = sheet.width - 28;
  drawRtl(page, sheet.font, 'EXLFY', right, 72, 13);
  drawRtl(page, sheet.font, title, right, 54, 12);
  drawRtl(page, sheet.font, `${sheet.document.projectName || 'ללא פרויקט'}  ·  ${board.name}`, right, 36, 11);
  drawRtl(page, sheet.font, `גרסה ${sheet.document.revision || 'A'}    ${new Date().toLocaleDateString('he-IL')}    עמוד ${sheet.index}`, right, 22, 10);
  drawRtl(page, sheet.font, 'מסמך תכנון מתוך המודל. אינו אישור לפי תקן.', sheet.width * 0.4, 48, 10, MUTED);
}

/** Vector sheets for one deliverable, or a user-chosen combined set. */
export async function renderPanelPdf(document: PanelDocument, kind: PanelPdfKind = 'set'): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const font = await pdf.embedFont(await hebrewFontBytes(), { subset: true });
  const landscape = kind === 'front' || kind === 'sld' || kind === 'set';
  const sheet: Sheet = {
    pdf,
    font,
    document,
    page: pdf.addPage([10, 10]),
    index: 0,
    width: landscape ? 1191 : 595,
    height: landscape ? 842 : 842,
  };
  pdf.removePage(0);
  const kinds: PanelPdfKind[] = kind === 'set' ? ['front', 'sld', 'circuits', 'boq', 'labels'] : [kind];
  for (const item of kinds) {
    if (item === 'front') drawFront(sheet);
    if (item === 'sld') drawSingleLine(sheet);
    if (item === 'circuits') drawCircuits(sheet);
    if (item === 'boq') drawBoq(sheet);
    if (item === 'labels') drawLabels(sheet);
  }
  return pdf.save();
}

function drawFront(sheet: Sheet) {
  openSheet(sheet, 'חזית לוח');
  const board = activeBoard(sheet.document);
  const rails = [...board.rails].sort((a, b) => a.order - b.order);
  const top = sheet.height - 36;
  const bottom = 108;
  if (rails.length === 0 || board.devices.length === 0 && rails.length === 0) {
    drawRtl(sheet.page, sheet.font, 'הלוח ריק.', sheet.width - 48, top - 40, 16);
    return;
  }
  const modules = Math.max(...rails.map((rail) => rail.modules), 1);
  const moduleW = Math.min(46, (sheet.width - 120) / modules);
  const gap = 10;
  const railH = Math.min(120, (top - bottom - gap * rails.length) / rails.length);
  const cabinetW = modules * moduleW + 20;
  const cabinetH = rails.length * (railH + gap) + 16;
  const left = (sheet.width - cabinetW) / 2;
  const cabinetTop = top - 8;
  sheet.page.drawRectangle({ x: left, y: cabinetTop - cabinetH, width: cabinetW, height: cabinetH, borderColor: INK, borderWidth: 1.6 });
  rails.forEach((rail, railIndex) => {
    const y = cabinetTop - 12 - (railIndex + 1) * (railH + gap) + gap;
    sheet.page.drawRectangle({ x: left + 10, y, width: rail.modules * moduleW, height: railH, borderColor: LINE, borderWidth: 0.8, color: rgb(0.95, 0.95, 0.94) });
    for (const device of board.devices.filter((item) => item.railId === rail.id)) {
      const x = left + 10 + (rail.modules - device.moduleIndex - device.widthModules) * moduleW + 1;
      const width = device.widthModules * moduleW - 3;
      sheet.page.drawRectangle({ x, y: y + 4, width, height: railH - 8, borderColor: INK, borderWidth: 1.1, color: PAPER });
      const levers = Math.max(1, Math.min(device.poles, 4));
      for (let lever = 0; lever < levers; lever += 1) {
        const leverW = (width - 8) / levers;
        sheet.page.drawRectangle({
          x: x + 4 + lever * leverW,
          y: y + railH * 0.42,
          width: Math.max(3, leverW - 3),
          height: railH * 0.22,
          color: rgb(0.55, 0.58, 0.62),
          borderColor: INK,
          borderWidth: 0.6,
        });
      }
      drawRtl(sheet.page, sheet.font, device.tag, x + width - 3, y + railH - 18, 9);
      const rating = [device.rating.curve, device.rating.amps != null ? `${device.rating.amps}A` : ''].filter(Boolean).join('');
      if (rating) drawRtl(sheet.page, sheet.font, rating, x + width - 3, y + 8, 8);
    }
  });
  drawRtl(sheet.page, sheet.font, 'רוחב המודול משוער ואינו מידת יצרן.', sheet.width - 40, 102, 10, MUTED);
}

function drawSingleLine(sheet: Sheet) {
  openSheet(sheet, 'סכמה חד־קווית');
  const graph = singleLine(sheet.document);
  if (graph.nodes.length === 0) {
    drawRtl(sheet.page, sheet.font, 'אין אביזרים ואין מקור הזנה.', sheet.width - 40, sheet.height - 120, 14);
    return;
  }
  const children = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = children.get(edge.fromId) ?? [];
    list.push(edge.toId);
    children.set(edge.fromId, list);
  }
  const xIndex = new Map<string, number>();
  let cursor = 0;
  const walk = (id: string) => {
    const kids = children.get(id) ?? [];
    if (kids.length === 0) {
      xIndex.set(id, cursor);
      cursor += 1;
      return;
    }
    kids.forEach(walk);
    const values = kids.map((kid) => xIndex.get(kid) ?? 0);
    xIndex.set(id, values.reduce((sum, value) => sum + value, 0) / values.length);
  };
  const roots = graph.nodes.filter((node) => node.kind === 'source');
  (roots.length > 0 ? roots : graph.nodes).forEach((node) => {
    if (!xIndex.has(node.id)) walk(node.id);
  });
  graph.nodes.forEach((node) => {
    if (!xIndex.has(node.id)) {
      xIndex.set(node.id, cursor);
      cursor += 1;
    }
  });
  const colW = Math.min(180, (sheet.width - 80) / Math.max(cursor, 1));
  const rowH = 110;
  const usedW = Math.max(cursor, 1) * colW;
  const originX = Math.max(40, (sheet.width - usedW) / 2);
  const top = sheet.height - 56;
  const board = activeBoard(sheet.document);
  for (const edge of graph.edges) {
    const from = graph.nodes.find((node) => node.id === edge.fromId);
    const to = graph.nodes.find((node) => node.id === edge.toId);
    if (!from || !to) continue;
    const x1 = originX + (xIndex.get(from.id) ?? 0) * colW + colW / 2;
    const y1 = top - from.depth * rowH - 48;
    const x2 = originX + (xIndex.get(to.id) ?? 0) * colW + colW / 2;
    const y2 = top - to.depth * rowH;
    const mid = (y1 + y2) / 2;
    sheet.page.drawLine({ start: { x: x1, y: y1 }, end: { x: x1, y: mid }, thickness: 1, color: INK });
    sheet.page.drawLine({ start: { x: x1, y: mid }, end: { x: x2, y: mid }, thickness: 1, color: INK });
    sheet.page.drawLine({ start: { x: x2, y: mid }, end: { x: x2, y: y2 }, thickness: 1, color: INK });
  }
  for (const node of graph.nodes) {
    const x = originX + (xIndex.get(node.id) ?? 0) * colW + 8;
    const y = top - node.depth * rowH - 44;
    sheet.page.drawRectangle({ x, y, width: colW - 16, height: 40, borderColor: INK, borderWidth: 1 });
    const device = board.devices.find((item) => item.id === node.id);
    const caption = device ? equipmentLabel(device) : node.tag;
    drawRtl(sheet.page, sheet.font, device ? `${device.tag}  ${caption}` : caption, x + colW - 22, y + 14, 9);
  }
  drawRtl(sheet.page, sheet.font, 'מוצגים רק קישורים שהוגדרו במודל.', sheet.width - 40, 102, 10, MUTED);
}

function drawCircuits(sheet: Sheet) {
  openSheet(sheet, 'טבלת מעגלים');
  const board = activeBoard(sheet.document);
  let y = sheet.height - 110;
  drawRtl(sheet.page, sheet.font, 'מעגל', sheet.width - 40, y, 10);
  drawRtl(sheet.page, sheet.font, 'אביזרים', sheet.width - 220, y, 10);
  y -= 8;
  sheet.page.drawLine({ start: { x: 36, y }, end: { x: sheet.width - 36, y }, thickness: 0.6, color: LINE });
  for (const circuit of board.circuits) {
    if (y < 110) {
      openSheet(sheet, 'טבלת מעגלים');
      y = sheet.height - 110;
    }
    y -= 18;
    const tags = board.devices.filter((device) => device.circuitId === circuit.id).map((device) => device.tag).join(', ');
    drawRtl(sheet.page, sheet.font, circuit.name, sheet.width - 40, y, 9);
    drawRtl(sheet.page, sheet.font, tags || '—', sheet.width - 220, y, 9);
    if (circuit.description) {
      y -= 12;
      drawRtl(sheet.page, sheet.font, circuit.description, sheet.width - 40, y, 8, MUTED);
    }
  }
  if (board.circuits.length === 0) drawRtl(sheet.page, sheet.font, 'אין מעגלים מוגדרים.', sheet.width - 40, y - 24, 11);
}

function drawBoq(sheet: Sheet) {
  openSheet(sheet, 'כתב כמויות');
  const lines = boqLines(sheet.document);
  const columns = [
    { title: 'שורה', width: 46 },
    { title: 'תיאור ציוד', width: 220 },
    { title: 'זרם', width: 50 },
    { title: 'קטבים', width: 52 },
    { title: 'אופיין', width: 52 },
    { title: 'כמות', width: 48 },
    { title: 'סימונים', width: 160 },
  ];
  let y = sheet.height - 120;
  const tableRight = sheet.width - 40;
  const drawHeader = () => {
    let cursor = tableRight;
    for (const column of columns) {
      drawRtl(sheet.page, sheet.font, column.title, cursor, y, 10);
      cursor -= column.width;
    }
    y -= 6;
    sheet.page.drawLine({ start: { x: 36, y }, end: { x: tableRight, y }, thickness: 1, color: INK });
    y -= 18;
  };
  drawHeader();
  for (const [index, line] of lines.entries()) {
    if (y < 120) {
      openSheet(sheet, 'כתב כמויות');
      y = sheet.height - 120;
      drawHeader();
    }
    const cells = [
      String(index + 1),
      line.label,
      line.amps != null ? `${line.amps}A` : '—',
      `${line.poles}P`,
      line.curve ?? '—',
      String(line.quantity),
      line.tags.join(', '),
    ];
    let cursor = tableRight;
    cells.forEach((cell, cellIndex) => {
      drawRtl(sheet.page, sheet.font, cell, cursor, y, 10);
      cursor -= columns[cellIndex]!.width;
    });
    y -= 8;
    sheet.page.drawLine({ start: { x: 36, y }, end: { x: tableRight, y }, thickness: 0.4, color: LINE });
    y -= 16;
  }
  if (lines.length === 0) drawRtl(sheet.page, sheet.font, 'אין אביזרים.', tableRight, y, 12);
  drawRtl(sheet.page, sheet.font, 'אין מחירי ספק במודל. רוחב מודול משוער.', tableRight, 102, 10, MUTED);
}

function drawLabels(sheet: Sheet) {
  openSheet(sheet, 'רשימת שילוט');
  const board = activeBoard(sheet.document);
  let y = sheet.height - 110;
  for (const device of board.devices) {
    if (y < 110) {
      openSheet(sheet, 'רשימת שילוט');
      y = sheet.height - 110;
    }
    drawRtl(sheet.page, sheet.font, `${device.tag}   ${device.rating.description || 'ללא טקסט'}`, sheet.width - 40, y, 10);
    y -= 16;
  }
  if (board.devices.length === 0) drawRtl(sheet.page, sheet.font, 'אין שילוט.', sheet.width - 40, y - 8, 11);
}
