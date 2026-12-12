import { familyOf } from './catalog';
import { activeBoard } from './document';
import { deviceFace, frontPages, genericSymbolLabel, symbolGeometry, symbolNameFor, titledSheet, type DrawingContext, type DrawMark, type DrawnPage } from './drawing';
import { DIN_ABOVE_RAIL_MM, DIN_BELOW_RAIL_MM } from './installation';
import { fieldFrames, type FieldFrame } from './physical';
import { feedEdges, isIndependentSource, linkClosed, parentCircuitReached, sourceReach } from './scenarios';
import type { PanelBoard, PanelDevice, PanelDocument } from './types';

const W = 1191;
const H = 842;
const LEFT = 36;
const TOP = 48;
const RIGHT = W - 36;
const BOTTOM = H - 120;

function fit(spanW: number, spanH: number, reserveBottom = 0): { scale: number; x: number; y: number } {
  const scale = Math.min((RIGHT - LEFT) / Math.max(spanW, 1), (BOTTOM - TOP - reserveBottom) / Math.max(spanH, 1));
  return { scale, x: LEFT, y: TOP };
}

function dimension(marks: DrawMark[], x1: number, x2: number, y: number, label: string): void {
  if (Math.abs(x2 - x1) < 8) return;
  marks.push({ t: 'line', x1, y1: y, x2, y2: y, sw: 0.6 });
  marks.push({ t: 'line', x1, y1: y - 3, x2, y2: y + 3, sw: 0.6 });
  marks.push({ t: 'line', x1: x2, y1: y - 3, x2: x2, y2: y + 3, sw: 0.6 });
  marks.push({ t: 'text', x: (x1 + x2) / 2, y: y + 11, text: label, size: 8, anchor: 'middle' });
}

function page(document: PanelDocument, context: DrawingContext | undefined, title: string, sheet: number, sheets: number, marks: DrawMark[]): DrawnPage {
  return {
    width: W,
    height: H,
    marks: [
      ...titledSheet(document, context, title, sheet, sheets, 'טיוטה', W, H),
      { t: 'text', x: RIGHT, y: 32, text: 'מידות ומיקומים שהוגדרו. טיוטה. אינו שרטוט ייצור.', size: 9, anchor: 'end' },
      ...marks,
    ],
    hits: [],
  };
}

function scalePath(d: string, sx: number, sy: number, ox: number, oy: number): string {
  const tokens = d.match(/[MLAZHVmlazhv]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  let index = 0;
  let command = '';
  const out: string[] = [];
  const num = () => Number(tokens[index++] ?? 0);
  while (index < tokens.length) {
    const token = tokens[index] ?? '';
    if (/^[MLAZHV]$/i.test(token)) {
      command = token.toUpperCase();
      out.push(command);
      index += 1;
      if (command === 'Z') continue;
      continue;
    }
    if (command === 'M' || command === 'L') {
      const x = num();
      const y = num();
      out.push(`${(ox + x * sx).toFixed(2)} ${(oy + y * sy).toFixed(2)}`);
      if (command === 'M') command = 'L';
      continue;
    }
    if (command === 'H') {
      out.push((ox + num() * sx).toFixed(2));
      continue;
    }
    if (command === 'V') {
      out.push((oy + num() * sy).toFixed(2));
      continue;
    }
    if (command === 'A') {
      const rx = num();
      const ry = num();
      const rot = num();
      const large = num();
      const sweep = num();
      const x = num();
      const y = num();
      out.push(`${(rx * Math.abs(sx)).toFixed(2)} ${(ry * Math.abs(sy)).toFixed(2)} ${rot} ${large} ${sweep} ${(ox + x * sx).toFixed(2)} ${(oy + y * sy).toFixed(2)}`);
      continue;
    }
    break;
  }
  return out.join(' ');
}

function moveMark(mark: DrawMark, sx: number, sy: number, ox: number, oy: number): DrawMark {
  if (mark.t === 'rect' || mark.t === 'gap' || mark.t === 'symbol') {
    return { ...mark, x: ox + mark.x * sx, y: oy + mark.y * sy, w: mark.w * sx, h: mark.h * sy };
  }
  if (mark.t === 'line') {
    return { ...mark, x1: ox + mark.x1 * sx, y1: oy + mark.y1 * sy, x2: ox + mark.x2 * sx, y2: oy + mark.y2 * sy };
  }
  if (mark.t === 'circle') {
    return { ...mark, cx: ox + mark.cx * sx, cy: oy + mark.cy * sy, r: mark.r * Math.min(Math.abs(sx), Math.abs(sy)) };
  }
  if (mark.t === 'text') {
    return { ...mark, x: ox + mark.x * sx, y: oy + mark.y * sy, size: Math.max(5, mark.size * Math.min(Math.abs(sx), Math.abs(sy))) };
  }
  if (mark.t === 'path') return { ...mark, d: scalePath(mark.d, sx, sy, ox, oy) };
  return mark;
}

function paintFace(marks: DrawMark[], device: PanelDevice, x: number, y: number, w: number, h: number, detail: boolean, deferTag = false, hideIdentityText = false): boolean {
  if (w < 3 || h < 3) return false;
  if (!detail) {
    marks.push({ t: 'rect', x, y, w, h, stroke: '#111111', sw: 0.7 });
    const label = genericSymbolLabel(familyOf(device));
    if (label && w >= 28 && h >= 18) {
      marks.push({ t: 'text', x: x + w / 2, y: y + Math.min(h - 2, 12), text: label, size: Math.min(8, h * 0.28), anchor: 'middle' });
    }
    return false;
  }
  const face = deviceFace(device);
  const sx = w / face.width;
  const sy = h / face.height;
  const drawn = Math.min(Math.abs(sx), Math.abs(sy));
  let keptText = false;
  for (const mark of face.marks) {
    if (mark.t === 'text' && mark.size * drawn < 6) continue;
    if (hideIdentityText && mark.t === 'text' && mark.y >= 48 && mark.y <= face.height - 28) continue;
    if (mark.t === 'text') keptText = true;
    marks.push(moveMark(mark, sx, sy, x, y));
  }
  if (keptText) return false;
  if (deferTag || w < 22 || drawn < 0.55) return true;
  marks.push({ t: 'text', x: x + w / 2, y: Math.max(8, y - 1), text: device.tag, size: Math.max(7, Math.min(10, h * 0.22)), anchor: 'middle' });
  return false;
}

function fieldOrigin(frame: FieldFrame, lineupWidth: number, box: { scale: number; x: number; y: number }): { x: number; y: number } {
  return {
    x: box.x + (lineupWidth - frame.xMm - frame.wMm) * box.scale,
    y: box.y + frame.yMm * box.scale,
  };
}

function onDoor(device: PanelDevice): boolean {
  return device.layout?.host === 'door' || (device.layout?.host === 'plate' && familyOf(device) === 'doorgear');
}

function drawField(
  marks: DrawMark[],
  board: PanelBoard,
  frame: FieldFrame,
  originX: number,
  originY: number,
  scale: number,
  mode: 'front' | 'interior' | 'door' | 'assembly',
  detail: boolean,
  view?: { fromMm: number; toMm: number },
): void {
  const fromMm = view?.fromMm ?? 0;
  const toMm = view?.toMm ?? frame.hMm;
  const width = frame.wMm * scale;
  const height = (toMm - fromMm) * scale;
  marks.push({ t: 'rect', x: originX, y: originY, w: width, h: height, stroke: '#111111', sw: 1.4 });
  const title = `${frame.order + 1} ${frame.name}`;
  if (title.length * 4.6 < width - 8) {
    marks.push({
      t: 'text',
      x: originX + width - 4,
      y: originY + 12,
      text: title,
      size: detail ? 11 : 8,
      anchor: 'end',
    });
  }
  const section = board.sections.find((item) => item.id === frame.sectionId);
  const px = (mm: number) => originX + (frame.wMm - mm) * scale;
  const py = (mm: number) => originY + (mm - fromMm) * scale;
  const seen = (yMm: number, hMm = 0) => yMm + hMm > fromMm && yMm < toMm;
  if (mode === 'interior' || mode === 'front' || mode === 'assembly') {
    const clampH = (yMm: number, hMm: number) => {
      const top = Math.max(yMm, fromMm);
      const bottom = Math.min(yMm + hMm, toMm);
      return { y: py(top), h: Math.max(1, (bottom - top) * scale) };
    };
    for (const zone of section?.zones ?? []) {
      if (!seen(zone.yMm, zone.hMm)) continue;
      const box = clampH(zone.yMm, zone.hMm);
      marks.push({ t: 'rect', x: px(zone.xMm + zone.wMm), y: box.y, w: zone.wMm * scale, h: box.h, stroke: '#111111', sw: 0.6, dash: true });
      if (!zone.id.startsWith('zone-auto-') && zone.wMm * scale > 40 && box.h > 14 && box.y > originY + 16) {
        marks.push({ t: 'text', x: px(zone.xMm + zone.wMm) + 3, y: box.y + 10, text: zone.name, size: detail ? 8 : 7, anchor: 'start' });
      }
    }
    for (const duct of section?.ducts ?? []) {
      if (!seen(duct.yMm, duct.hMm)) continue;
      const box = clampH(duct.yMm, duct.hMm);
      marks.push({ t: 'rect', x: px(duct.xMm + duct.wMm), y: box.y, w: duct.wMm * scale, h: box.h, stroke: '#111111', sw: 0.8 });
      if (detail && duct.wMm * scale > 24 && box.h > 10 && box.y > originY + 16) marks.push({ t: 'text', x: px(duct.xMm + duct.wMm) + 2, y: box.y + 10, text: 'תעלה', size: 7, anchor: 'start' });
    }
    for (const part of section?.partitions ?? []) {
      if (!seen(part.yMm, part.hMm)) continue;
      const box = clampH(part.yMm, part.hMm);
      marks.push({ t: 'rect', x: px(part.xMm + part.wMm), y: box.y, w: Math.max(1, part.wMm * scale), h: box.h, stroke: '#111111', sw: 1.2 });
      if (detail && box.y > originY + 8) marks.push({ t: 'text', x: px(part.xMm) - 2, y: box.y - 2, text: part.name, size: 7, anchor: 'end' });
    }
    for (const bar of board.busbars) {
      if (bar.xMm == null || bar.yMm == null || bar.wMm == null || bar.hMm == null) continue;
      if (!seen(bar.yMm, bar.hMm)) continue;
      if (bar.sectionId && bar.sectionId !== frame.sectionId) continue;
      if (!bar.sectionId && (bar.sectionIds ?? []).length > 0 && !(bar.sectionIds ?? []).includes(frame.sectionId)) continue;
      if (!bar.sectionId && (bar.sectionIds ?? []).length === 0) continue;
      const box = clampH(bar.yMm, bar.hMm);
      marks.push({ t: 'rect', x: px(bar.xMm + bar.wMm), y: box.y, w: bar.wMm * scale, h: Math.max(2, box.h), fill: '#d9d3c5', stroke: '#111111', sw: 1 });
      if (detail && box.y > originY + 8) marks.push({ t: 'text', x: px(bar.xMm) - 2, y: box.y + 9, text: bar.name, size: 8, anchor: 'end' });
    }
  }
  if (mode === 'door') {
    for (const door of section?.doors ?? []) {
      if (!seen(door.yMm, door.hMm)) continue;
      marks.push({ t: 'rect', x: px(door.xMm + door.wMm), y: py(door.yMm), w: door.wMm * scale, h: door.hMm * scale, stroke: '#111111', sw: 1, dash: true });
      if (detail) marks.push({ t: 'text', x: px(door.xMm) - 4, y: py(door.yMm) + 14, text: door.name, size: 9, anchor: 'end' });
    }
    for (const device of board.devices.filter((item) => item.sectionId === frame.sectionId && item.layout && onDoor(item))) {
      const layout = device.layout!;
      if (!seen(layout.yMm, layout.hMm)) continue;
      paintFace(marks, device, px(layout.xMm + layout.wMm), py(layout.yMm), layout.wMm * scale, layout.hMm * scale, detail);
    }
    return;
  }
  const plateBoxes = board.devices.filter((item) => item.sectionId === frame.sectionId && item.layout?.host === 'plate' && !onDoor(item)).map((item) => {
    const layout = item.layout!;
    return { x: px(layout.xMm + layout.wMm), y: py(layout.yMm), w: layout.wMm * scale, h: layout.hMm * scale };
  });
  const rails = board.rails.filter((rail) => rail.sectionId === frame.sectionId).sort((a, b) => a.order - b.order);
  const positioned = rails.length > 0 && rails.every((rail) => rail.xMm != null && rail.yMm != null && rail.lengthMm != null);
  const band = rails.length > 0 ? Math.min(140, Math.max(28, (frame.hMm - 80) / rails.length)) : 0;
  const rtl = board.mountDirection !== 'ltr';
  let previousFaceBottom = originY + 16;
  const railNotes: { y: number; faceTop: number; items: { x: number; w: number; text: string }[] }[] = [];
  rails.forEach((rail, railIndex) => {
    const yMm = positioned ? (rail.yMm ?? 0) : 48 + railIndex * band;
    const xMm = positioned ? (rail.xMm ?? 12) : 12;
    const railMm = positioned ? (rail.lengthMm ?? rail.modules * 18) : Math.min(frame.wMm - 24, rail.modules * 18);
    const faceTopMm = yMm - (positioned ? DIN_ABOVE_RAIL_MM : 0);
    const faceBottomMm = yMm + (positioned ? DIN_BELOW_RAIL_MM : 8);
    if (faceBottomMm <= fromMm || faceTopMm >= toMm || yMm > frame.hMm + DIN_BELOW_RAIL_MM) return;
    const y = py(yMm);
    const xRight = px(xMm);
    const xLeft = px(xMm + railMm);
    marks.push({ t: 'line', x1: xLeft, y1: y, x2: xRight, y2: y, sw: 2.2 });
    if (detail) marks.push({ t: 'text', x: originX - 4, y: y + 3, text: `מסילה ${rail.order + 1}`, size: 8, anchor: 'end' });
    const pending: { x: number; w: number; text: string }[] = [];
    let faceTop = y;
    for (const device of board.devices.filter((item) => item.railId === rail.id && !onDoor(item) && item.layout?.host !== 'plate')) {
      const wMm = device.widthModules * 18;
      const faceW = wMm * scale;
      const faceH = (DIN_ABOVE_RAIL_MM + DIN_BELOW_RAIL_MM) * scale;
      const along = (rtl ? device.moduleIndex : rail.modules - device.moduleIndex - device.widthModules) * 18 * scale;
      const x = xRight - along - faceW;
      faceTop = py(yMm - DIN_ABOVE_RAIL_MM);
      if (paintFace(marks, device, x, faceTop, faceW, faceH, detail, detail)) pending.push({ x, w: faceW, text: device.tag });
    }
    const faceBottom = faceTop + (positioned ? DIN_ABOVE_RAIL_MM + DIN_BELOW_RAIL_MM : 28) * scale;
    if (detail && pending.length > 0) {
      const missed = placeRailTags(marks, pending, faceTop, previousFaceBottom, originY + height - 8, plateBoxes);
      if (missed.length > 0) railNotes.push({ y: (faceTop + faceBottom) / 2, faceTop, items: missed });
    }
    previousFaceBottom = Math.max(previousFaceBottom, faceBottom);
  });
  if (mode === 'front' || mode === 'interior' || mode === 'assembly') {
    for (const device of board.devices.filter((item) => item.sectionId === frame.sectionId && item.layout?.host === 'plate' && !onDoor(item))) {
      const layout = device.layout!;
      if (!seen(layout.yMm, layout.hMm)) continue;
      const top = Math.max(originY + 14, py(layout.yMm));
      const boxH = Math.min(layout.hMm * scale - (top - py(layout.yMm)), originY + height - 4 - top);
      if (boxH < 8) continue;
      const left = px(layout.xMm + layout.wMm);
      const plateW = layout.wMm * scale;
      const needsTag = paintFace(marks, device, left, top, plateW, boxH, detail, false, detail);
      if (detail) paintPlateIdentity(marks, device, left, top, plateW, boxH);
      if (needsTag) {
        const tagX = left + (layout.wMm * scale) / 2;
        const above = top - 3;
        if (above > originY + 16) {
          marks.push({ t: 'line', x1: tagX, y1: top, x2: tagX, y2: above - 8, sw: 0.45 });
          marks.push({ t: 'text', x: tagX, y: above, text: device.tag, size: 8, anchor: 'middle' });
        } else {
          marks.push({ t: 'text', x: left + layout.wMm * scale + 4, y: top + 12, text: device.tag, size: 8, anchor: 'start' });
        }
      }
    }
  }
  if (detail && railNotes.length > 0) layRailNotes(marks, railNotes, originX + width + 10, originY + 16, originY + height - 8);
}

function boxHits(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w - 0.8 && b.x < a.x + a.w - 0.8 && a.y < b.y + b.h - 0.8 && b.y < a.y + a.h - 0.8;
}

function tagBox(x: number, y: number, text: string, size: number): { x: number; y: number; w: number; h: number } {
  const w = text.length * size * 0.56;
  return { x: x - w / 2, y: y - size, w, h: size + 1 };
}

function placeRailTags(
  marks: DrawMark[],
  tags: { x: number; w: number; text: string }[],
  faceTop: number,
  ceiling: number,
  floor: number,
  obstacles: readonly { x: number; y: number; w: number; h: number }[],
): { x: number; w: number; text: string }[] {
  const placed: { x: number; y: number; w: number; h: number }[] = [];
  const missed: { x: number; w: number; text: string }[] = [];
  const clear = (box: { x: number; y: number; w: number; h: number }) =>
    !obstacles.some((item) => boxHits(box, item)) && !placed.some((item) => boxHits(box, item));
  for (const tag of [...tags].sort((a, b) => a.x - b.x)) {
    const size = Math.min(8, Math.max(6, tag.w * 0.34));
    const y = faceTop - 1;
    const box = tagBox(tag.x + tag.w / 2, y, tag.text, size);
    const fitsDevice = box.w <= tag.w - 0.6 && box.x >= tag.x - 0.4 && box.x + box.w <= tag.x + tag.w + 0.4;
    if (fitsDevice && y - size >= ceiling + 0.5 && y <= floor && clear(box)) {
      placed.push(box);
      marks.push({ t: 'text', x: tag.x + tag.w / 2, y, text: tag.text, size, anchor: 'middle' });
    } else missed.push(tag);
  }
  return missed;
}

function layRailNotes(
  marks: DrawMark[],
  notes: readonly { y: number; faceTop: number; items: readonly { x: number; w: number; text: string }[] }[],
  gutterX: number,
  top: number,
  bottom: number,
): void {
  const size = 6.5;
  const colW = 36;
  const rowH = 8;
  const cols = 2;
  let cursor = top;
  for (const note of notes) {
    const ordered = [...note.items].sort((a, b) => a.x - b.x);
    const rows = Math.ceil(ordered.length / cols);
    const blockH = rows * rowH;
    let y0 = Math.max(cursor, note.y - blockH / 2);
    if (y0 + blockH > bottom) y0 = Math.max(top, bottom - blockH);
    ordered.forEach((item, index) => {
      const n = String(index + 1);
      const markSize = 6;
      const markY = note.faceTop - 1;
      if (markY - markSize >= top && n.length * markSize * 0.55 <= item.w) {
        marks.push({ t: 'text', x: item.x + item.w / 2, y: markY, text: n, size: markSize, anchor: 'middle' });
      }
      const col = index % cols;
      const row = Math.floor(index / cols);
      marks.push({ t: 'text', x: gutterX + col * colW, y: y0 + row * rowH + size, text: `${n} ${item.text}`, size, anchor: 'start' });
    });
    cursor = y0 + blockH + 2;
  }
}

function paintPlateIdentity(marks: DrawMark[], device: PanelDevice, x: number, y: number, w: number, h: number): void {
  if (w < 42 || h < 58) return;
  const type = genericSymbolLabel(familyOf(device)) ?? '';
  const rating = [`${device.poles}P`, device.rating.amps != null ? `${device.rating.amps}A` : ''].filter(Boolean).join(' ');
  const lines = [type, rating].filter((line) => line.length > 0);
  if (lines.length === 0) return;
  const face = deviceFace(device);
  const sx = w / face.width;
  const sy = h / face.height;
  const window = face.marks.reduce<{ x: number; y: number; w: number; h: number } | null>((best, mark) => {
    if (mark.t !== 'rect' || mark.y < 40 || mark.y > 60 || mark.h < 28 || mark.h > 50) return best;
    return !best || mark.w > best.w ? { x: mark.x, y: mark.y, w: mark.w, h: mark.h } : best;
  }, null);
  if (!window) return;
  const box = { x: x + window.x * sx, y: y + window.y * sy, w: window.w * sx, h: window.h * sy };
  const pad = 4;
  if (box.w <= pad * 2 + 8 || box.h <= pad * 2 + 8) return;
  const innerH = box.h - pad * 2;
  const widest = Math.max(...lines.map((line) => line.length));
  let size = Math.min(8, innerH / (lines.length + 0.8), (box.w - pad * 2) / (widest * 0.56));
  if (size < 6) return;
  let step = size + 1.5;
  let block = size + (lines.length - 1) * step;
  if (block > innerH) {
    size = Math.min(size, (innerH - (lines.length - 1)) / lines.length);
    step = size + 1;
    block = size + (lines.length - 1) * step;
  }
  if (size < 6 || block > innerH) return;
  const firstBaseline = box.y + pad + (innerH - block) / 2 + size;
  lines.forEach((line, index) => {
    marks.push({ t: 'text', x: box.x + box.w / 2, y: firstBaseline + index * step, text: line, size, anchor: 'middle' });
  });
}

const PAPER: Record<'A4' | 'A3' | 'A2' | 'A1', readonly [number, number]> = {
  A4: [595, 842],
  A3: [842, 1191],
  A2: [1191, 1684],
  A1: [1684, 2384],
};

const DETAILED_KINDS = new Set(['public', 'industrial', 'commercial', 'main', 'office', 'pumps', 'lighting', 'parking', 'hvac', 'custom']);

function paperOf(document: PanelDocument, orientation: 'landscape' | 'portrait'): { width: number; height: number } {
  const size = document.sheetSize === 'A4' || document.sheetSize === 'A2' || document.sheetSize === 'A1' ? document.sheetSize : 'A3';
  const [short, long] = PAPER[size];
  return orientation === 'portrait' ? { width: short, height: long } : { width: long, height: short };
}

function fitOn(sheet: { width: number; height: number }, spanW: number, spanH: number, reserveBottom: number, padLeft: number, padRight: number): { scale: number; x: number; y: number } {
  const left = padLeft;
  const right = sheet.width - padRight;
  const top = 48;
  const bottom = sheet.height - 128 - reserveBottom;
  const scale = Math.min((right - left) / Math.max(spanW, 1), Math.max(40, bottom - top) / Math.max(spanH, 1));
  const usedW = spanW * scale;
  const usedH = spanH * scale;
  return {
    scale,
    x: left + Math.max(0, (right - left - usedW) / 2),
    y: top + Math.max(0, (bottom - top - usedH) / 2),
  };
}

function pageOn(document: PanelDocument, context: DrawingContext | undefined, title: string, sheet: number, sheets: number, marks: DrawMark[], paper: { width: number; height: number }): DrawnPage {
  return {
    width: paper.width,
    height: paper.height,
    marks: [
      ...titledSheet(document, context, title, sheet, sheets, 'טיוטה', paper.width, paper.height),
      { t: 'text', x: paper.width - 36, y: 32, text: 'מידות ומיקומים שהוגדרו. טיוטה. אינו שרטוט ייצור.', size: 9, anchor: 'end' },
      ...marks,
    ],
    hits: [],
  };
}

function detailOrientation(document: PanelDocument): 'landscape' | 'portrait' {
  return document.frontDetailOrientation === 'landscape' ? 'landscape' : 'portrait';
}

function lineupBox(board: PanelBoard, sheet: { width: number; height: number }): { frames: readonly FieldFrame[]; box: { scale: number; x: number; y: number }; width: number } | null {
  const frames = fieldFrames(board);
  const lineup = board.lineup;
  if (!lineup || frames.length === 0) return null;
  return { frames, box: fitOn(sheet, lineup.widthMm, lineup.heightMm, 48, 36, 36), width: lineup.widthMm };
}

export function lineupFrontPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const paper = paperOf(document, 'landscape');
  const laid = lineupBox(board, paper);
  if (!laid) return [];
  const marks: DrawMark[] = [];
  const { frames, box, width } = laid;
  for (const frame of frames) {
    const origin = fieldOrigin(frame, width, box);
    drawField(marks, board, frame, origin.x, origin.y, box.scale, 'front', false);
  }
  const lineup = board.lineup;
  if (lineup) {
    const base = box.y + lineup.heightMm * box.scale + 14;
    dimension(marks, box.x, box.x + width * box.scale, base, `רוחב כולל ${width}`);
    for (const frame of frames) {
      const origin = fieldOrigin(frame, width, box);
      const label = `${frame.order + 1} ${frame.name} ${frame.wMm}×${frame.hMm}`;
      if (frame.wMm * box.scale > label.length * 4.2) dimension(marks, origin.x, origin.x + frame.wMm * box.scale, base + 16, label);
    }
  }
  return [pageOn(document, context, 'חזית לוח', 1, 1, marks, paper)];
}

function fieldBands(paper: { width: number; height: number }, frame: FieldFrame): { fromMm: number; toMm: number; scale: number }[] {
  const contentW = paper.width - 56 - 40;
  const contentH = Math.max(160, paper.height - 128 - 36 - 48);
  const fitScale = Math.min(contentW / Math.max(frame.wMm, 1), contentH / Math.max(frame.hMm, 1));
  const wideScale = contentW / Math.max(frame.wMm, 1);
  const readable = 11 / 18;
  if (fitScale >= readable || wideScale < readable * 0.85) return [{ fromMm: 0, toMm: frame.hMm, scale: fitScale }];
  const count = Math.max(1, Math.ceil(frame.hMm / (contentH / wideScale) - 1e-6));
  const step = frame.hMm / count;
  return Array.from({ length: count }, (_, index) => ({
    fromMm: index * step,
    toMm: index === count - 1 ? frame.hMm : (index + 1) * step,
    scale: wideScale,
  }));
}

function enlargementSheets(document: PanelDocument, frame: FieldFrame): { paper: { width: number; height: number }; fromMm: number; toMm: number; scale: number }[] {
  if (document.frontEnlargement !== true) return [];
  const paper = paperOf(document, detailOrientation(document));
  const fitted = fitOn(paper, frame.wMm, frame.hMm, 48, 80, 36);
  const scale = Math.min(16 / 18, (paper.width - 116) / Math.max(frame.wMm, 1));
  if (scale <= fitted.scale + 0.02) return [];
  const zoom = paper;
  const windowMm = Math.max(DIN_ABOVE_RAIL_MM + DIN_BELOW_RAIL_MM + 40, (zoom.height - 230) / scale);
  const board = boardOf(document);
  const blocks = [
    ...board.rails.filter((rail) => rail.sectionId === frame.sectionId && rail.yMm != null && board.devices.some((device) => device.railId === rail.id)).map((rail) => ({ top: (rail.yMm ?? 0) - DIN_ABOVE_RAIL_MM, bottom: (rail.yMm ?? 0) + DIN_BELOW_RAIL_MM })),
    ...board.devices.filter((device) => device.sectionId === frame.sectionId && device.layout && (device.layout.host === 'plate' || device.layout.host === 'door')).map((device) => ({ top: device.layout!.yMm, bottom: device.layout!.yMm + device.layout!.hMm })),
  ].sort((a, b) => a.top - b.top);
  const windows: { fromMm: number; toMm: number }[] = [];
  let cursor = 0;
  while (cursor < frame.hMm - 1) {
    let end = Math.min(frame.hMm, cursor + windowMm);
    for (const block of blocks) {
      if (block.bottom <= cursor + 1 || block.top >= end) continue;
      if (block.top > cursor + 24 && block.bottom - cursor > windowMm) end = Math.min(end, block.top);
      else end = Math.max(end, Math.min(frame.hMm, block.bottom));
    }
    if (end <= cursor + 1) end = Math.min(frame.hMm, cursor + windowMm);
    windows.push({ fromMm: cursor, toMm: end });
    cursor = end;
  }
  return windows
    .filter((window) => blocks.some((block) => block.bottom > window.fromMm + 1 && block.top < window.toMm - 1))
    .map((window) => ({ paper: zoom, fromMm: window.fromMm, toMm: window.toMm, scale }));
}

function trueFrontSheets(document: PanelDocument, context: DrawingContext | undefined, frames: readonly FieldFrame[], title: (frame: FieldFrame) => string): DrawnPage[] {
  const paper = paperOf(document, detailOrientation(document));
  const slices = frames.flatMap((frame) => {
    const fitted = fitOn(paper, frame.wMm, frame.hMm, 48, 80, 36);
    const full = [{ frame, paper, fromMm: 0, toMm: frame.hMm, scale: fitted.scale, originX: fitted.x, originY: fitted.y, zoom: false }];
    const extra = enlargementSheets(document, frame).map((window) => ({
      frame,
      paper: window.paper,
      fromMm: window.fromMm,
      toMm: window.toMm,
      scale: window.scale,
      originX: 80,
      originY: 56,
      zoom: true,
    }));
    return [...full, ...extra];
  });
  return slices.map((slice, index) => {
    const marks: DrawMark[] = [];
    const view = slice.zoom ? { fromMm: slice.fromMm, toMm: slice.toMm } : undefined;
    drawField(marks, boardOf(document), slice.frame, slice.originX, slice.originY, slice.scale, 'front', true, view);
    const drawnH = (slice.toMm - slice.fromMm) * slice.scale;
    const dimY = Math.min(slice.originY + drawnH + 16, slice.paper.height - 132);
    const span = slice.zoom ? `${Math.round(slice.fromMm)}–${Math.round(slice.toMm)} מ״מ · ` : '';
    dimension(marks, slice.originX, slice.originX + slice.frame.wMm * slice.scale, dimY, `${span}${slice.frame.wMm}×${slice.frame.hMm}×${slice.frame.dMm}`);
    const heading = slice.zoom ? `${title(slice.frame)} · הגדלה ${Math.round(slice.fromMm)}–${Math.round(slice.toMm)}` : title(slice.frame);
    return pageOn(document, context, heading, index + 1, slices.length, marks, slice.paper);
  });
}

function fieldSheets(document: PanelDocument, context: DrawingContext | undefined, mode: 'front' | 'interior' | 'door' | 'assembly', title: (frame: FieldFrame) => string, frames: readonly FieldFrame[]): DrawnPage[] {
  if (mode === 'front') return trueFrontSheets(document, context, frames, title);
  const paper = paperOf(document, detailOrientation(document));
  const slices = frames.flatMap((frame) => {
    const bands = document.frontBands === true
      ? fieldBands(paper, frame)
      : [{ fromMm: 0, toMm: frame.hMm, scale: fitOn(paper, frame.wMm, frame.hMm, 36, 56, 40).scale }];
    return bands.map((band) => ({ frame, band }));
  });
  return slices.map(({ frame, band }, index) => {
    const marks: DrawMark[] = [];
    const originX = 56;
    const originY = 48;
    const view = band.fromMm > 0 || band.toMm < frame.hMm ? { fromMm: band.fromMm, toMm: band.toMm } : undefined;
    drawField(marks, boardOf(document), frame, originX, originY, band.scale, mode, true, view);
    const drawnH = (band.toMm - band.fromMm) * band.scale;
    const dimY = Math.min(originY + drawnH + 16, paper.height - 132);
    const span = view ? `${Math.round(band.fromMm)}–${Math.round(band.toMm)} מ״מ · ` : '';
    dimension(marks, originX, originX + frame.wMm * band.scale, dimY, `${span}${frame.wMm}×${frame.hMm}×${frame.dMm}`);
    const heading = view ? `${title(frame)} · ${Math.round(band.fromMm)}–${Math.round(band.toMm)}` : title(frame);
    return pageOn(document, context, heading, index + 1, slices.length, marks, paper);
  });
}

function boardOf(document: PanelDocument): PanelBoard {
  return activeBoard(document);
}

export function chooseFrontPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const frames = fieldFrames(board);
  if (frames.length === 0) return frontPages(document, context ?? { companyName: '', date: '' });
  if (document.frontFieldId) {
    const chosen = frames.filter((frame) => frame.sectionId === document.frontFieldId);
    if (chosen.length > 0) return fieldSheets(document, context, 'front', (frame) => `חזית שדה ${frame.name}`, chosen);
  }
  const layout = document.frontLayout ?? (board.kind !== 'apartment' && board.kind !== 'floor' && DETAILED_KINDS.has(board.kind) ? 'both' : 'overview');
  const pages: DrawnPage[] = [];
  if (layout !== 'fields') pages.push(...lineupFrontPages(document, context));
  if (layout !== 'overview') pages.push(...fieldSheets(document, context, 'front', (frame) => `חזית שדה ${frame.name}`, frames));
  return pages;
}

export function fieldFrontPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const frames = fieldFrames(activeBoard(document));
  if (frames.length === 0) return [];
  return fieldSheets(document, context, 'front', (frame) => `חזית שדה ${frame.name}`, frames);
}

export function boardInteriorPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  return interiorPages(document, context);
}

export function interiorPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const frames = fieldFrames(activeBoard(document));
  return fieldSheets(document, context, 'interior', (frame) => `פנים שדה ${frame.name}`, frames);
}

export function fieldDoorPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const frames = fieldFrames(board).filter((frame) => {
    const section = board.sections.find((item) => item.id === frame.sectionId);
    const doorGear = board.devices.some((device) => device.sectionId === frame.sectionId && (device.layout?.host === 'door' || familyOf(device) === 'doorgear'));
    return (section?.doors?.length ?? 0) > 0 || doorGear;
  });
  return fieldSheets(document, context, 'door', (frame) => `דלת שדה ${frame.name}`, frames);
}

export function lineupAssemblyPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const frames = fieldFrames(activeBoard(document));
  if (frames.length === 0) return [];
  return fieldSheets(document, context, 'assembly', (frame) => `הרכבת שדה ${frame.name}`, frames);
}

export function fieldPlatePages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const frames = fieldFrames(board).filter((frame) => board.devices.some((device) => device.sectionId === frame.sectionId && device.layout?.host === 'plate' && !onDoor(device)));
  return fieldSheets(document, context, 'assembly', (frame) => `פלטת שדה ${frame.name}`, frames);
}

export function sidePages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const lineup = board.lineup;
  const frames = fieldFrames(board);
  if (!lineup || lineup.depthMm <= 0 || frames.length === 0) return [];
  const box = fit(lineup.depthMm, lineup.heightMm);
  const marks: DrawMark[] = [
    { t: 'rect', x: box.x, y: box.y, w: lineup.depthMm * box.scale, h: lineup.heightMm * box.scale, stroke: '#111111', sw: 1.4 },
    { t: 'text', x: box.x + lineup.depthMm * box.scale - 6, y: box.y + 14, text: `מבט צד · עומק ${lineup.depthMm}`, size: 10, anchor: 'end' },
  ];
  const depth = lineup.depthMm;
  for (const device of board.devices) {
    const layout = device.layout;
    if (!layout || layout.dMm <= 0) continue;
    const frame = frames.find((item) => item.sectionId === device.sectionId);
    if (!frame) continue;
    const y = box.y + (layout.yMm / Math.max(frame.hMm, 1)) * lineup.heightMm * box.scale;
    const h = Math.max(4, (layout.hMm / Math.max(frame.hMm, 1)) * lineup.heightMm * box.scale);
    const w = Math.min(depth, layout.dMm) * box.scale;
    paintFace(marks, device, box.x + 8, y, w, Math.min(h, 80), true);
  }
  marks.push({ t: 'text', x: box.x + 8, y: box.y + lineup.heightMm * box.scale - 8, text: 'עומק מוצג רק לאביזר שמידות העומק שלו הוגדרו', size: 8, anchor: 'start' });
  return [page(document, context, 'מבט צד', 1, 1, marks)];
}

export function topPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const lineup = board.lineup;
  const frames = fieldFrames(board);
  if (!lineup || lineup.depthMm <= 0 || frames.length === 0) return [];
  const box = fit(lineup.widthMm, lineup.depthMm);
  const marks: DrawMark[] = [
    { t: 'text', x: box.x + 8, y: box.y + 12, text: `מבט על · ${lineup.widthMm}×${lineup.depthMm}`, size: 10, anchor: 'start' },
  ];
  for (const frame of frames) {
    const x = box.x + (lineup.widthMm - frame.xMm - frame.wMm) * box.scale;
    marks.push({ t: 'rect', x, y: box.y + 20, w: frame.wMm * box.scale, h: lineup.depthMm * box.scale - 8, stroke: '#111111', sw: 1.2 });
    marks.push({ t: 'text', x: x + frame.wMm * box.scale - 4, y: box.y + 32, text: frame.name, size: 8, anchor: 'end' });
    const section = board.sections.find((item) => item.id === frame.sectionId);
    for (const duct of section?.ducts ?? []) {
      const dx = x + (frame.wMm - duct.xMm - duct.wMm) * box.scale;
      marks.push({ t: 'rect', x: dx, y: box.y + 36, w: duct.wMm * box.scale, h: Math.max(4, lineup.depthMm * box.scale * 0.4), stroke: '#111111', sw: 0.7 });
    }
  }
  return [page(document, context, 'מבט על', 1, 1, marks)];
}

export function sectionPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const frames = fieldFrames(board);
  if (frames.length === 0) return [];
  return frames.map((frame, index) => {
    const depth = frame.dMm || 0;
    const box = fit(Math.max(depth, 1), frame.hMm);
    const marks: DrawMark[] = [
      { t: 'rect', x: box.x, y: box.y, w: Math.max(depth, 1) * box.scale, h: frame.hMm * box.scale, stroke: '#111111', sw: 1.4 },
      { t: 'text', x: box.x + Math.max(depth, 1) * box.scale - 6, y: box.y + 14, text: `חתך ${frame.name} · גובה ${frame.hMm} · עומק ${depth || 'לא הוגדר'}`, size: 10, anchor: 'end' },
    ];
    const rails = board.rails.filter((rail) => rail.sectionId === frame.sectionId).sort((a, b) => a.order - b.order);
    const band = rails.length > 0 ? Math.min(140, Math.max(28, (frame.hMm - 70) / rails.length)) : 0;
    rails.forEach((rail, railIndex) => {
      const y = box.y + (48 + railIndex * band) * box.scale;
      if (y > box.y + frame.hMm * box.scale - 8) return;
      marks.push({ t: 'line', x1: box.x + 10, y1: y, x2: box.x + Math.max(depth, 1) * box.scale - 10, y2: y, sw: 1.6 });
      marks.push({ t: 'text', x: box.x + 12, y: y - 2, text: `מסילה ${rail.order + 1}`, size: 8, anchor: 'start' });
      const devices = board.devices.filter((item) => item.railId === rail.id && item.layout?.host !== 'plate');
      devices.forEach((device, deviceIndex) => {
        const x = box.x + 70 + (deviceIndex % 8) * 36;
        paintFace(marks, device, x, y - 22, 28, 24, true);
      });
    });
    for (const device of board.devices.filter((item) => item.sectionId === frame.sectionId && item.layout && item.layout.dMm > 0 && familyOf(item) !== 'doorgear')) {
      const layout = device.layout!;
      const y = box.y + layout.yMm * box.scale;
      const w = Math.min(depth, layout.dMm) * box.scale;
      paintFace(marks, device, box.x + 8, y, Math.max(12, w), Math.max(12, layout.hMm * box.scale), true);
    }
    const section = board.sections.find((item) => item.id === frame.sectionId);
    if ((section?.ducts?.length ?? 0) > 0 || (section?.partitions?.length ?? 0) > 0) {
      marks.push({ t: 'text', x: box.x + 8, y: box.y + frame.hMm * box.scale - 10, text: 'תעלות ומחיצות מוצגות בחזית הפנימית. אין להן עומק שהוגדר כאן.', size: 8, anchor: 'start' });
    }
    return page(document, context, `חתך ${frame.name}`, index + 1, frames.length, marks);
  });
}

interface FeedPort {
  readonly inX: number;
  readonly inY: number;
  readonly outX: number;
  readonly outY: number;
}

interface FeedSeg {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
  readonly dash: boolean;
  readonly note: string;
}

function paintBlade(marks: DrawMark[], x: number, y: number, w: number, h: number, caption: string): void {
  const cx = x + w / 2;
  marks.push({ t: 'line', x1: cx, y1: y, x2: cx, y2: y + 8, sw: 1.2 });
  marks.push({ t: 'line', x1: cx - 8, y1: y + 16, x2: cx + 8, y2: y + 6, sw: 1.4 });
  marks.push({ t: 'line', x1: cx, y1: y + 18, x2: cx, y2: y + h, sw: 1.2 });
  marks.push({ t: 'circle', cx, cy: y, r: 1.5, fill: '#111111', stroke: '#111111', sw: 0.3 });
  marks.push({ t: 'circle', cx, cy: y + h, r: 1.5, fill: '#111111', stroke: '#111111', sw: 0.3 });
  if (caption) marks.push({ t: 'text', x: x + w + 2, y: y + 14, text: caption, size: 7, anchor: 'start' });
}

function paintTransfer(marks: DrawMark[], x: number, y: number, w: number, h: number, closed: { left: boolean; right: boolean }, caption: string): void {
  const left = x + 10;
  const right = x + w - 10;
  const mid = x + w / 2;
  const pivot = y + h * 0.5;
  marks.push({ t: 'line', x1: left, y1: y, x2: left, y2: pivot, sw: 1.15 });
  marks.push({ t: 'line', x1: right, y1: y, x2: right, y2: pivot, sw: 1.15 });
  marks.push({ t: 'circle', cx: left, cy: y, r: 1.6, fill: '#111111', stroke: '#111111', sw: 0.3 });
  marks.push({ t: 'circle', cx: right, cy: y, r: 1.6, fill: '#111111', stroke: '#111111', sw: 0.3 });
  marks.push({ t: 'line', x1: left, y1: pivot, x2: mid, y2: y + h, sw: 1.35, dash: !closed.left });
  marks.push({ t: 'line', x1: right, y1: pivot, x2: mid, y2: y + h, sw: 1.35, dash: !closed.right });
  marks.push({ t: 'circle', cx: mid, cy: y + h, r: 1.7, fill: '#111111', stroke: '#111111', sw: 0.3 });
  if (caption) marks.push({ t: 'text', x: x + w + 4, y: y + 12, text: caption, size: 7, anchor: 'start' });
}

function paintCoupler(marks: DrawMark[], x: number, y: number, w: number, h: number, closed: boolean, caption: string): void {
  const cx = x + w / 2;
  const open = y + h * 0.42;
  marks.push({ t: 'line', x1: cx, y1: y, x2: cx, y2: open, sw: 1.2 });
  marks.push({ t: 'line', x1: cx, y1: y + h - 8, x2: cx, y2: y + h, sw: 1.2 });
  marks.push({ t: 'line', x1: cx, y1: open, x2: closed ? cx : cx + 18, y2: closed ? y + h - 8 : open + 16, sw: 1.45, dash: !closed });
  marks.push({ t: 'circle', cx, cy: y, r: 1.7, fill: '#111111', stroke: '#111111', sw: 0.3 });
  marks.push({ t: 'circle', cx, cy: y + h, r: 1.7, fill: '#111111', stroke: '#111111', sw: 0.3 });
  if (caption) marks.push({ t: 'text', x: cx, y: y - 2, text: caption, size: 7, anchor: 'middle' });
}

function routeOrthogonal(fromX: number, fromY: number, toX: number, toY: number, dash: boolean, note: string): FeedSeg[] {
  if (Math.abs(fromX - toX) < 4 && Math.abs(fromY - toY) < 4) return [];
  if (Math.abs(fromX - toX) < 4) return [{ x1: toX, y1: fromY, x2: toX, y2: toY, dash, note }];
  if (Math.abs(fromY - toY) < 4) return [{ x1: fromX, y1: toY, x2: toX, y2: toY, dash, note }];
  const drop = toY >= fromY;
  const span = Math.abs(toY - fromY);
  const lane = drop ? fromY + Math.max(12, Math.min(22, span * 0.45)) : fromY - Math.max(12, Math.min(22, span * 0.45));
  return [
    { x1: fromX, y1: fromY, x2: fromX, y2: lane, dash, note },
    { x1: fromX, y1: lane, x2: toX, y2: lane, dash, note: '' },
    { x1: toX, y1: lane, x2: toX, y2: toY, dash, note: '' },
  ];
}

function hopCrossings(segments: readonly FeedSeg[]): FeedSeg[] {
  const drawn: FeedSeg[] = [];
  for (const segment of segments) {
    const vertical = Math.abs(segment.x1 - segment.x2) < 0.6;
    if (!vertical) {
      drawn.push(segment);
      continue;
    }
    const x = segment.x1;
    const top = Math.min(segment.y1, segment.y2);
    const bottom = Math.max(segment.y1, segment.y2);
    const cuts = segments
      .filter((other) => {
        if (Math.abs(other.y1 - other.y2) >= 0.6 || other === segment) return false;
        const left = Math.min(other.x1, other.x2);
        const right = Math.max(other.x1, other.x2);
        return other.y1 > top + 5 && other.y1 < bottom - 5 && x > left + 3 && x < right - 3;
      })
      .map((other) => other.y1)
      .sort((a, b) => a - b);
    if (cuts.length === 0) {
      drawn.push(segment);
      continue;
    }
    let cursor = segment.y1 <= segment.y2 ? top : bottom;
    const step = segment.y1 <= segment.y2 ? 1 : -1;
    const ordered = step > 0 ? cuts : [...cuts].reverse();
    let labeled = false;
    for (const cut of ordered) {
      const gap = 5;
      drawn.push({ ...segment, x2: x, y1: cursor, y2: cut - gap * step, note: labeled ? '' : segment.note });
      labeled = true;
      cursor = cut + gap * step;
    }
    drawn.push({ ...segment, x1: x, y1: cursor, y2: segment.y2, note: labeled ? '' : segment.note });
  }
  return drawn;
}

function paintUps(marks: DrawMark[], x: number, y: number, w: number, h: number, caption: string): void {
  const cx = x + w / 2;
  marks.push({ t: 'rect', x, y: y + 6, w, h: h - 12, stroke: '#111111', sw: 1.2 });
  marks.push({ t: 'line', x1: cx, y1: y, x2: cx, y2: y + 6, sw: 1.2 });
  marks.push({ t: 'line', x1: cx, y1: y + h - 6, x2: cx, y2: y + h, sw: 1.2 });
  marks.push({ t: 'text', x: cx, y: y + h / 2 + 2, text: 'UPS', size: 9, anchor: 'middle' });
  marks.push({ t: 'circle', cx, cy: y, r: 1.6, fill: '#111111', stroke: '#111111', sw: 0.3 });
  marks.push({ t: 'circle', cx, cy: y + h, r: 1.6, fill: '#111111', stroke: '#111111', sw: 0.3 });
  if (caption) marks.push({ t: 'text', x: cx, y: y - 2, text: caption, size: 7, anchor: 'middle' });
}

function paintGenerator(marks: DrawMark[], x: number, y: number): void {
  marks.push({ t: 'circle', cx: x, cy: y + 10, r: 9, fill: '#ffffff', stroke: '#111111', sw: 1.2 });
  marks.push({ t: 'text', x, y: y + 13, text: 'G', size: 8, anchor: 'middle' });
}

export function architecturePages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const edges = feedEdges(board);
  const linkedBoard = Boolean(board.fedFromBoardId) || document.boards.some((item) => item.fedFromBoardId === board.id);
  if (edges.length === 0 && !linkedBoard) return [];
  const scenarios = board.scenarios ?? [];
  const views = scenarios.length > 0 ? [...scenarios] : [null];
  return views.map((scenario, index) => drawFeedArray(document, context, scenario?.id ?? null, scenario?.name ?? '', index + 1, views.length));
}

function drawFeedArray(document: PanelDocument, context: DrawingContext | undefined, scenarioId: string | null, scenarioName: string, sheet: number, sheets: number): DrawnPage {
  const board = activeBoard(document);
  const edges = feedEdges(board);
  const gear = new Set(['main', 'mccb', 'acb', 'ats', 'ups', 'bypass', 'coupler', 'loadbreak', 'isolator']);
  type Glyph = { id: string; column: number; label: string };
  const glyphs: Glyph[] = [];
  const push = (id: string, label: string, column: number) => {
    if (!glyphs.some((glyph) => glyph.id === id)) glyphs.push({ id, label, column });
  };
  for (const source of document.sources) {
    if (edges.some((edge) => edge.fromId === source.id || edge.toId === source.id)) push(source.id, source.name, 0);
  }
  for (const device of board.devices) {
    const family = familyOf(device);
    const feedsStructure = board.links.some((link) => {
      if (link.role !== 'power' || link.fromId !== device.id) return false;
      if (link.targetKind === 'busbar') return true;
      const target = board.devices.find((item) => item.id === link.toDeviceId);
      return Boolean(target && gear.has(familyOf(target)));
    });
    const fedBySource = board.links.some((link) => link.role === 'power' && link.toDeviceId === device.id && document.sources.some((source) => source.id === link.fromId));
    if (!gear.has(family) && !feedsStructure && !fedBySource) continue;
    const column = family === 'ats' || family === 'ups' || family === 'bypass' || family === 'coupler' ? 2 : 1;
    push(device.id, device.tag, column);
  }
  for (const bar of board.busbars) {
    if ((bar.role ?? 'power') === 'power' || edges.some((edge) => edge.toId === bar.id || edge.fromId === bar.id)) push(bar.id, bar.name, 3);
  }
  const columnX = new Map<number, number>([[0, 120], [1, 120], [2, 460], [3, LEFT + 24], [4, LEFT + 24]]);
  const counts = new Map<number, number>();
  for (const glyph of glyphs) counts.set(glyph.column, (counts.get(glyph.column) ?? 0) + 1);
  const tallest = Math.max(1, ...counts.values());
  const pitch = Math.min(84, Math.max(56, (BOTTOM - TOP - 70) / tallest));
  const rows = new Map<number, number>();
  const at = new Map<string, { x: number; y: number }>();
  for (const glyph of glyphs) {
    const row = rows.get(glyph.column) ?? 0;
    rows.set(glyph.column, row + 1);
    if (glyph.column === 4) {
      at.set(glyph.id, { x: LEFT + 12, y: BOTTOM - 28 - row * 14 });
      continue;
    }
    at.set(glyph.id, { x: columnX.get(glyph.column) ?? LEFT, y: TOP + 28 + row * pitch });
  }
  const sourceGlyphs = glyphs.filter((glyph) => document.sources.some((source) => source.id === glyph.id));
  sourceGlyphs.forEach((glyph, index) => {
    const span = (RIGHT - LEFT - 80) / Math.max(sourceGlyphs.length, 1);
    at.set(glyph.id, { x: LEFT + 48 + index * span, y: TOP + 18 });
  });
  const deviceGlyphs = glyphs.filter((glyph) => board.devices.some((device) => device.id === glyph.id));
  for (const glyph of deviceGlyphs) {
    const parents = edges.filter((edge) => edge.toId === glyph.id && at.has(edge.fromId) && !board.busbars.some((bar) => bar.id === edge.fromId));
    const current = at.get(glyph.id);
    if (!current || parents.length === 0) continue;
    const xs = parents.map((edge) => at.get(edge.fromId)?.x ?? current.x);
    at.set(glyph.id, { x: xs.reduce((sum, value) => sum + value, 0) / xs.length, y: current.y });
  }
  for (let pass = 0; pass < 3; pass += 1) {
    for (const glyph of deviceGlyphs) {
      const current = at.get(glyph.id);
      if (!current) continue;
      const parents = edges.filter((edge) => edge.toId === glyph.id && at.has(edge.fromId) && !board.busbars.some((bar) => bar.id === edge.fromId));
      if (parents.length === 0) {
        at.set(glyph.id, { x: Math.max(current.x, RIGHT - 280), y: TOP + 86 });
        continue;
      }
      const parentY = Math.max(...parents.map((edge) => at.get(edge.fromId)?.y ?? TOP));
      at.set(glyph.id, { x: current.x, y: parentY + 64 });
    }
  }
  const occupied: { x: number; y: number }[] = [];
  for (const glyph of deviceGlyphs) {
    const current = at.get(glyph.id);
    if (!current) continue;
    let x = current.x;
    let y = current.y;
    for (let guard = 0; guard < 6 && occupied.some((item) => Math.abs(item.x - x) < 78 && Math.abs(item.y - y) < 50); guard += 1) {
      x += 90;
      if (x > RIGHT - 70) {
        x = current.x;
        y += 56;
      }
    }
    const placed = { x: Math.min(x, RIGHT - 70), y };
    at.set(glyph.id, placed);
    occupied.push(placed);
  }
  let gearBottom = TOP + 80;
  for (const glyph of [...sourceGlyphs, ...deviceGlyphs]) gearBottom = Math.max(gearBottom, (at.get(glyph.id)?.y ?? TOP) + 56);
  const busGlyphs = glyphs.filter((glyph) => board.busbars.some((bar) => bar.id === glyph.id));
  const busIds = new Set(busGlyphs.map((glyph) => glyph.id));
  const deviceIds = new Set(deviceGlyphs.map((glyph) => glyph.id));
  const feederBus = (busId: string): string | null => {
    for (const edge of edges) {
      if (edge.toId !== busId || !deviceIds.has(edge.fromId)) continue;
      const upstream = edges.find((item) => item.toId === edge.fromId && busIds.has(item.fromId));
      if (upstream) return upstream.fromId;
    }
    return null;
  };
  const pendingBuses = [...busGlyphs];
  const orderedBuses: typeof busGlyphs = [];
  while (pendingBuses.length > 0) {
    const lastId = orderedBuses.at(-1)?.id;
    const child = lastId ? pendingBuses.find((glyph) => feederBus(glyph.id) === lastId) : undefined;
    const ready = child ?? pendingBuses.find((glyph) => {
      const parent = feederBus(glyph.id);
      return !parent || orderedBuses.some((item) => item.id === parent);
    }) ?? pendingBuses[0]!;
    orderedBuses.push(ready);
    pendingBuses.splice(pendingBuses.indexOf(ready), 1);
  }
  const busTop = gearBottom + 56;
  const busPitch = orderedBuses.length <= 1 ? 0 : Math.min(150, Math.max(100, (BOTTOM - 80 - busTop) / (orderedBuses.length - 1)));
  orderedBuses.forEach((glyph, index) => {
    at.set(glyph.id, { x: LEFT + 24, y: busTop + index * busPitch });
  });
  for (const glyph of deviceGlyphs) {
    const device = board.devices.find((item) => item.id === glyph.id);
    if (!device || familyOf(device) !== 'coupler') continue;
    const touched = edges.flatMap((edge) => {
      if (edge.fromId === glyph.id && busGlyphs.some((item) => item.id === edge.toId)) return [edge.toId];
      if (edge.toId === glyph.id && busGlyphs.some((item) => item.id === edge.fromId)) return [edge.fromId];
      return [];
    });
    if (touched.length < 2) continue;
    const ys = touched.map((id) => at.get(id)?.y ?? gearBottom);
    at.set(glyph.id, { x: (LEFT + RIGHT) / 2 - 36, y: (Math.min(...ys) + Math.max(...ys)) / 2 - 8 });
  }
  for (const glyph of deviceGlyphs) {
    const device = board.devices.find((item) => item.id === glyph.id);
    if (!device || familyOf(device) === 'coupler') continue;
    if (edges.some((edge) => edge.toId === glyph.id && !busIds.has(edge.fromId))) continue;
    const parentBus = edges.find((edge) => edge.toId === glyph.id && busIds.has(edge.fromId));
    const childBus = edges.find((edge) => edge.fromId === glyph.id && busIds.has(edge.toId));
    if (!parentBus || !childBus) continue;
    const y1 = at.get(parentBus.fromId)?.y ?? TOP;
    const y2 = at.get(childBus.toId)?.y ?? y1 + 120;
    const top = Math.min(y1, y2);
    const bottom = Math.max(y1, y2);
    at.set(glyph.id, { x: RIGHT - 220, y: top + (bottom - top) / 2 - 28 });
  }
  const ports = new Map<string, FeedPort>();
  const busLine = new Map<string, { x1: number; x2: number; y: number }>();
  const linkEnd = new Map<string, { x: number; y: number }>();
  const linkStart = new Map<string, { x: number; y: number }>();
  const edgeKey = (fromId: string, toId: string) => `${fromId}>${toId}`;
  const marks: DrawMark[] = [
    { t: 'text', x: LEFT, y: TOP + 4, text: scenarioName ? `מערך הזנות · תרחיש ${scenarioName}. קו מלא סגור, קו מקווקו פתוח, קפיצה בלי נקודה אינה חיבור.` : 'מערך הזנות. קשרים שסגורים תמיד.', size: 9, anchor: 'start' },
  ];
  for (const glyph of glyphs) {
    const pos = at.get(glyph.id);
    if (!pos) continue;
    const device = board.devices.find((item) => item.id === glyph.id);
    const bar = board.busbars.find((item) => item.id === glyph.id);
    if (document.sources.some((source) => source.id === glyph.id)) {
      const source = document.sources.find((item) => item.id === glyph.id);
      if (source?.kind === 'generator') paintGenerator(marks, pos.x, pos.y);
      else {
        marks.push({ t: 'line', x1: pos.x, y1: pos.y, x2: pos.x, y2: pos.y + 16, sw: 1.5 });
        marks.push({ t: 'line', x1: pos.x - 12, y1: pos.y + 16, x2: pos.x + 12, y2: pos.y + 16, sw: 2 });
      }
      marks.push({ t: 'text', x: pos.x + 16, y: pos.y + 12, text: glyph.label, size: 8, anchor: 'start' });
      const outY = source?.kind === 'generator' ? pos.y + 19 : pos.y + 16;
      ports.set(glyph.id, { inX: pos.x, inY: pos.y, outX: pos.x, outY });
      continue;
    }
    if (bar) {
      const y = pos.y;
      const x1 = LEFT + 24;
      const x2 = RIGHT - 28;
      marks.push({ t: 'line', x1, y1: y, x2, y2: y, sw: 2.6 });
      marks.push({ t: 'text', x: x1, y: y - 4, text: bar.name, size: 8, anchor: 'start' });
      const fields = fieldFrames(board).filter((frame) => board.circuits.some((circuit) => circuit.sectionId === frame.sectionId && circuit.busbarId === bar.id));
      const fieldText = fields.length > 0 ? `שדות: ${fields.map((frame) => frame.name).join(', ')} · ראה חד־קווי` : 'ראה חד־קווי';
      marks.push({ t: 'text', x: x2, y: y - 4, text: fieldText, size: 7, anchor: 'end' });
      busLine.set(glyph.id, { x1, x2, y });
      ports.set(glyph.id, { inX: x1, inY: y, outX: x2, outY: y });
      continue;
    }
    if (!device) continue;
    const family = familyOf(device);
    const w = family === 'ats' || family === 'coupler' ? 72 : 52;
    const h = 42;
    const caption = [device.tag, device.rating.description || genericSymbolLabel(family)].filter(Boolean).join(' ');
    if (family === 'ats') {
      const incoming = board.links
        .filter((link) => link.role === 'power' && link.toDeviceId === device.id && link.targetKind !== 'busbar')
        .sort((a, b) => a.fromId.localeCompare(b.fromId));
      const left = { x: pos.x + 10, y: pos.y };
      const right = { x: pos.x + w - 10, y: pos.y };
      incoming.forEach((link, index) => linkEnd.set(edgeKey(link.fromId, device.id), index % 2 === 0 ? left : right));
      paintTransfer(marks, pos.x, pos.y, w, h, {
        left: incoming[0] ? linkClosed(incoming[0], scenarioId) : false,
        right: incoming[1] ? linkClosed(incoming[1], scenarioId) : false,
      }, caption);
      ports.set(glyph.id, { inX: left.x, inY: left.y, outX: pos.x + w / 2, outY: pos.y + h });
    } else if (family === 'coupler') {
      const cx = pos.x + w / 2;
      const upper = { x: cx, y: pos.y };
      const lower = { x: cx, y: pos.y + h };
      const facing = (otherId: string) => (at.get(otherId)?.y ?? pos.y) < pos.y + h / 2 ? upper : lower;
      const targetOf = (link: { targetKind?: 'device' | 'busbar' | null; toDeviceId: string; toBusbarId?: string | null }) => link.targetKind === 'busbar' ? (link.toBusbarId ?? '') : link.toDeviceId;
      const through = board.links.filter((link) => link.role === 'power' && (link.fromId === device.id || link.toDeviceId === device.id));
      for (const link of through) {
        if (link.fromId === device.id) linkStart.set(edgeKey(device.id, targetOf(link)), facing(targetOf(link)));
        if (link.toDeviceId === device.id) linkEnd.set(edgeKey(link.fromId, device.id), facing(link.fromId));
      }
      paintCoupler(marks, pos.x, pos.y, w, h, through.some((link) => linkClosed(link, scenarioId)), caption);
      ports.set(glyph.id, { inX: upper.x, inY: upper.y, outX: lower.x, outY: lower.y });
    } else if (family === 'ups') {
      paintUps(marks, pos.x, pos.y, w, h, caption);
      ports.set(glyph.id, { inX: pos.x + w / 2, inY: pos.y, outX: pos.x + w / 2, outY: pos.y + h });
    } else if (family === 'bypass') {
      paintBlade(marks, pos.x, pos.y, w, h, '');
      marks.push({ t: 'text', x: pos.x + w / 2, y: pos.y - 2, text: caption, size: 7, anchor: 'middle' });
      ports.set(glyph.id, { inX: pos.x + w / 2, inY: pos.y, outX: pos.x + w / 2, outY: pos.y + h });
    } else {
      const symbol = symbolNameFor(family, device.poles);
      const geom = symbol && !symbol.startsWith('generic-') ? symbolGeometry(symbol) : null;
      if (symbol && geom) marks.push({ t: 'symbol', name: symbol, x: pos.x, y: pos.y, w, h });
      else paintBlade(marks, pos.x, pos.y, w, h, '');
      marks.push({ t: 'text', x: pos.x + w + 4, y: pos.y + 11, text: device.tag, size: 8, anchor: 'start' });
      const beside = genericSymbolLabel(family);
      if (beside && beside !== device.tag) marks.push({ t: 'text', x: pos.x + w + 4, y: pos.y + 21, text: beside, size: 7, anchor: 'start' });
      const atPoint = (point: { x: number; y: number } | undefined, fallbackX: number, fallbackY: number) => point
        ? { x: pos.x + (point.x / 100) * w, y: pos.y + (point.y / 100) * h }
        : { x: fallbackX, y: fallbackY };
      const top = atPoint(geom?.terminals?.top, pos.x + w / 2, pos.y);
      const bottom = atPoint(geom?.terminals?.bottom, pos.x + w / 2, pos.y + h);
      ports.set(glyph.id, { inX: top.x, inY: top.y, outX: bottom.x, outY: bottom.y });
    }
  }
  const segments: FeedSeg[] = [];
  const connect = (fromId: string, toId: string, closed: boolean) => {
    const from = ports.get(fromId);
    const to = ports.get(toId);
    if (!from || !to) return;
    const fromBus = busLine.get(fromId);
    const toBus = busLine.get(toId);
    const aimed = linkEnd.get(edgeKey(fromId, toId)) ?? { x: to.inX, y: to.inY };
    const leaving = linkStart.get(edgeKey(fromId, toId));
    const startX = fromBus ? Math.min(fromBus.x2 - 14, Math.max(fromBus.x1 + 14, aimed.x)) : (leaving?.x ?? from.outX);
    const startY = fromBus ? fromBus.y : (leaving?.y ?? from.outY);
    const endX = toBus ? Math.min(toBus.x2 - 14, Math.max(toBus.x1 + 14, startX)) : aimed.x;
    const endY = toBus ? toBus.y : aimed.y;
    segments.push(...routeOrthogonal(startX, startY, endX, endY, !closed, closed ? '' : 'פתוח'));
    marks.push({ t: 'circle', cx: startX, cy: startY, r: 2.1, fill: '#111111', stroke: '#111111', sw: 0.4 });
    marks.push({ t: 'circle', cx: endX, cy: endY, r: 2.1, fill: '#111111', stroke: '#111111', sw: 0.4 });
  };
  const couplerIds = new Set(board.devices.filter((item) => familyOf(item) === 'coupler').map((item) => item.id));
  const drawnCouplerSide = new Set<string>();
  for (const edge of edges) {
    if (!ports.has(edge.fromId) || !ports.has(edge.toId)) continue;
    let closed = linkClosed(edge, scenarioId);
    const source = document.sources.find((item) => item.id === edge.fromId);
    if (closed && source && !isIndependentSource(source)) {
      const live = parentCircuitReached(document, board, scenarioId);
      if (live === false) closed = false;
    }
    const couplerId = couplerIds.has(edge.fromId) ? edge.fromId : couplerIds.has(edge.toId) ? edge.toId : '';
    if (couplerId) {
      const otherId = edge.fromId === couplerId ? edge.toId : edge.fromId;
      const reverse = edges.find((item) => item.fromId === edge.toId && item.toId === edge.fromId);
      if (!closed && reverse && linkClosed(reverse, scenarioId)) continue;
      const side = `${couplerId}|${otherId}`;
      if (drawnCouplerSide.has(side)) continue;
      drawnCouplerSide.add(side);
    }
    connect(edge.fromId, edge.toId, closed);
  }
  for (const other of document.boards) {
    if (other.fedFromBoardId !== board.id) continue;
    const feeder = board.circuits.find((circuit) => circuit.id === other.fedFromCircuitId);
    const line = feeder?.busbarId ? busLine.get(feeder.busbarId) : undefined;
    const number = feeder?.circuitNumber?.trim();
    const cable = feeder?.cable?.trim();
    const live = line ? document.sources.filter(isIndependentSource).some((source) => sourceReach(board, source.id, scenarioId).has(feeder?.busbarId ?? '')) : false;
    const caption = [other.name, number ? `מעגל ${number}` : null, cable || null, live ? null : 'המעגל המזין אינו מגיע בתרחיש זה'].filter(Boolean).join(' · ');
    if (!line) {
      marks.push({ t: 'text', x: LEFT + 24, y: Math.min(BOTTOM - 8, gearBottom + 36), text: caption, size: 8, anchor: 'start' });
      continue;
    }
    const x = line.x1 + (line.x2 - line.x1) * 0.42;
    const y = line.y + 22;
    marks.push({ t: 'line', x1: x, y1: line.y, x2: x, y2: y, sw: 1.15, dash: !live });
    marks.push({ t: 'circle', cx: x, cy: line.y, r: 2.1, fill: '#111111', stroke: '#111111', sw: 0.4 });
    marks.push({ t: 'text', x, y: y + 11, text: caption, size: 8, anchor: 'middle' });
  }
  const busSegs: FeedSeg[] = [...busLine.values()].map((line) => ({ x1: line.x1, y1: line.y, x2: line.x2, y2: line.y, dash: false, note: '' }));
  const busSegSet = new Set(busSegs);
  const noted = new Set<string>();
  const textBusy = (x: number, y: number) => marks.some((mark) => mark.t === 'text' && Math.abs(mark.x - x) < 28 && Math.abs(mark.y - y) < 9);
  for (const segment of hopCrossings([...segments, ...busSegs])) {
    if (busSegSet.has(segment)) continue;
    marks.push({ t: 'line', x1: segment.x1, y1: segment.y1, x2: segment.x2, y2: segment.y2, sw: 1.15, dash: segment.dash });
    if (!segment.note || Math.hypot(segment.x2 - segment.x1, segment.y2 - segment.y1) < 16) continue;
    const key = `${segment.note}:${Math.round(((segment.x1 + segment.x2) / 2) / 12)}:${Math.round(((segment.y1 + segment.y2) / 2) / 12)}`;
    if (noted.has(key)) continue;
    const midX = (segment.x1 + segment.x2) / 2;
    const midY = (segment.y1 + segment.y2) / 2;
    const spot = [{ x: midX + 10, y: midY }, { x: midX - 28, y: midY }, { x: midX + 10, y: midY - 10 }].find((item) => !textBusy(item.x, item.y));
    if (!spot) continue;
    noted.add(key);
    marks.push({ t: 'text', x: spot.x, y: spot.y, text: segment.note, size: 7, anchor: 'start' });
  }
  return page(document, context, scenarioName ? `מערך הזנות · ${scenarioName}` : 'מערך הזנות', sheet, sheets, marks);
}

export function physicalSheetPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  return [
    ...interiorPages(document, context),
    ...fieldDoorPages(document, context),
    ...sidePages(document, context),
    ...topPages(document, context),
    ...sectionPages(document, context),
    ...architecturePages(document, context),
  ];
}

export function fieldFrameOf(board: PanelBoard, sectionId: string): { xMm: number; yMm: number } | null {
  return fieldFrames(board).find((frame) => frame.sectionId === sectionId) ?? null;
}
