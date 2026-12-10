import { catalogFields, familyName, familyOf, type DeviceFamily } from './catalog';
import { activeBoard, boqLines, enclosureNotes, singleLine, supplyReach } from './document';
import { symbolByName } from './library';
import type { PanelDevice, PanelDocument } from './types';

/** Shared sheet geometry for the editor and the PDF. Text stays in logical order. */

export interface DrawPoint {
  readonly x: number;
  readonly y: number;
}

type DrawShape =
  | { t: 'rect'; x: number; y: number; w: number; h: number; fill?: string; stroke?: string; sw?: number; rx?: number; dash?: boolean }
  | { t: 'line'; x1: number; y1: number; x2: number; y2: number; sw?: number; dash?: boolean }
  | { t: 'circle'; cx: number; cy: number; r: number; fill?: string; stroke?: string; sw?: number }
  | { t: 'path'; d: string; sw?: number }
  | { t: 'symbol'; name: string; x: number; y: number; w: number; h: number }
  | { t: 'text'; x: number; y: number; text: string; size: number; anchor: 'start' | 'middle' | 'end' }
  | { t: 'gap'; x: number; y: number; w: number; h: number; text: string };

/** Sheet frame and title block stay on the printed page. The editor drops `chrome` marks. */
export type DrawMark = DrawShape & { readonly chrome?: boolean };

export interface SheetHit {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface DrawnPage {
  readonly width: number;
  readonly height: number;
  readonly marks: readonly DrawMark[];
  readonly hits: readonly SheetHit[];
}

export interface DrawingContext {
  readonly companyName: string;
  readonly date: string;
}

const A3W = 1191;
const A3H = 842;
const A4W = 595;
const A4H = 842;

const SHEET_POINTS = {
  A4: [595, 842],
  A3: [842, 1191],
  A2: [1191, 1684],
} as const;

/** Breaks a long sheet note so a single PDF line does not cross the frame. */
export function sheetNoteLines(text: string, maxChars = 92): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const lines: string[] = [];
  let rest = clean;
  while (rest.length > 0 && lines.length < 3) {
    if (rest.length <= maxChars) {
      lines.push(rest);
      break;
    }
    const window = rest.slice(0, maxChars);
    const space = window.lastIndexOf(' ');
    const cut = space > 30 ? space : maxChars;
    lines.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  return lines;
}

function countDevices(count: number, many: string, one: string): string {
  return count === 1 ? one : `${count} ${many}`;
}

export function sheetBox(document: PanelDocument): { width: number; height: number } {
  const size = document.sheetSize === 'A4' || document.sheetSize === 'A2' ? document.sheetSize : 'A3';
  const [short, long] = SHEET_POINTS[size];
  return document.sheetOrientation === 'portrait'
    ? { width: short, height: long }
    : { width: long, height: short };
}

/** Information gaps only. This is not a standards check. */
export function drawingGaps(document: PanelDocument): string[] {
  const board = activeBoard(document);
  const gaps: string[] = [];
  if (document.sources.length === 0) gaps.push('לא הוגדר מקור הזנה');
  const unfed = board.devices.filter((device) => !supplyReach(document).has(device.id));
  if (unfed.length > 0) gaps.push(countDevices(unfed.length, 'אביזרים אינם מחוברים למקור', 'אביזר אחד אינו מחובר למקור'));
  const nameless = board.circuits.filter((circuit) => !circuit.name.trim() && !circuit.description.trim());
  if (nameless.length > 0) gaps.push(`${nameless.length} מעגלים בלי שם או תיאור`);
  const missingRating = board.devices.filter((device) => {
    const family = familyOf(device);
    const fields = catalogFields(family);
    if (fields.amps && device.rating.amps == null) return true;
    return (family === 'mcb' || family === 'rcbo') && !device.rating.curve;
  });
  if (missingRating.length > 0) gaps.push(countDevices(missingRating.length, 'אביזרים בלי דירוג', 'אביזר אחד בלי דירוג'));
  const missingSymbol = board.devices.filter((device) => symbolNameFor(familyOf(device), device.poles) == null);
  if (missingSymbol.length > 0) {
    gaps.push(countDevices(missingSymbol.length, 'אביזרים בלי סמל', 'אביזר אחד בלי סמל'));
  }
  const candidates = board.devices.filter((device) => symbolNameFor(familyOf(device), device.poles)?.startsWith('candidate-') === true);
  if (candidates.length > 0) {
    gaps.push('יש סמל מועמד שלא אומת. אין לו בלוק בקובץ 3031-SW, והחיבור שלו לא מאומת.');
  }
  const unverified = board.devices.filter((device) => {
    const name = symbolNameFor(familyOf(device), device.poles);
    return name != null && !symbolGeometry(name)?.terminals;
  });
  if (unverified.length > 0) gaps.push(`${unverified.length} נקודות חיבור לא מאומתות מול יצרן`);
  return gaps;
}
const INK = '#111111';
const PAPER = '#ffffff';
const BODY = '#f4f4f1';
const WELL = '#d5d5d0';
const STATUS = 'לא אומת מקצועית';

export function drawingContext(companyName: string, date = new Date().toLocaleDateString('he-IL')): DrawingContext {
  return { companyName: companyName.trim() || 'הארגון', date };
}

/**
 * One extracted block per family. Ratings are drawn as text, never taken from the block name.
 * 3031-SW has no RCBO block. A candidate is a separate drawing, never an RCD or MCB block reused as if it were verified.
 */
export function symbolNameFor(family: DeviceFamily, poles: number): string | null {
  if (family === 'rcbo') return 'candidate-rcbo';
  if (family === 'mcb') return poles >= 3 ? '3X16A' : '1X16A';
  if (family === 'main' || family === 'mccb') return poles >= 4 ? '4PBreaker' : poles === 2 ? '2Pmccb' : '3PBreaker';
  if (family === 'isolator') return poles === 2 ? '2PSW' : 'candidate-isolator';
  if (family === 'rcd') return poles <= 2 ? '1PRCD' : '3PRCD';
  if (family === 'contactor') return 'contctor';
  if (family === 'relay' || family === 'step') return 'stepRelay';
  if (family === 'timer') return 'timer';
  if (family === 'selector') return poles >= 3 ? '3Pchangeover' : '1Pchangeover';
  if (family === 'indicator') return 'phaseLED';
  if (family === 'spd') return 'surgeArrest';
  if (family === 'terminal') return 'DOT';
  return null;
}

interface SymbolGeom {
  readonly name: string;
  readonly viewBox: readonly [number, number, number, number];
  readonly paths: readonly string[];
  readonly inner: string;
  readonly terminals: { readonly top: DrawPoint; readonly bottom: DrawPoint } | null;
  /** A candidate is drawn geometry. Its circles are not manufacturer terminals. */
  readonly claim: 'extracted' | 'candidate';
}

export function symbolGeometry(name: string): SymbolGeom | null {
  const symbol = symbolByName(name);
  if (!symbol) return null;
  const view = symbol.svg.match(/viewBox="([^"]+)"/);
  if (!view?.[1]) return null;
  const parts = view[1].trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((value) => !Number.isFinite(value))) return null;
  const [minX, minY, width, height] = parts as [number, number, number, number];
  if (width < 4 || height < 4 || width > 260 || height > 220) return null;
  const paths = [...symbol.svg.matchAll(/<path\b[^>]*\bd="([^"]+)"/g)].map((match) => match[1] ?? '').filter(Boolean);
  if (paths.length === 0) return null;
  const inner = symbol.svg
    .replace(/^<svg[^>]*>/, '')
    .replace(/<\/svg>\s*$/, '')
    .replace(/stroke-width="[^"]*"/g, 'stroke-width="1.35"')
    .replace(/currentColor/g, INK);
  const centers = circleCenters(paths);
  const box = { x: 0, y: 0, w: 100, h: 100 };
  const mapped = centers.map((center) => mapPoint(center.x, center.y, [minX, minY, width, height], box));
  mapped.sort((a, b) => a.y - b.y);
  const candidate = name.startsWith('candidate-');
  const terminals = !candidate && mapped.length >= 2 ? { top: mapped[0]!, bottom: mapped[mapped.length - 1]! } : null;
  return { name, viewBox: [minX, minY, width, height], paths, inner, terminals, claim: candidate ? 'candidate' : 'extracted' };
}

function circleCenters(paths: readonly string[]): DrawPoint[] {
  const centers: DrawPoint[] = [];
  for (const path of paths) {
    const tokens = tokenize(path);
    let index = 0;
    let command = '';
    let cx = 0;
    let cy = 0;
    while (index < tokens.length) {
      const token = tokens[index] ?? '';
      if (/[A-Za-z]/.test(token)) {
        command = token;
        index += 1;
        if (command === 'Z' || command === 'z') continue;
      }
      if (command === 'M' || command === 'L') {
        cx = Number(tokens[index] ?? 0);
        cy = Number(tokens[index + 1] ?? 0);
        index += 2;
        if (command === 'M') command = 'L';
        continue;
      }
      if (command === 'A') {
        const rx = Number(tokens[index] ?? 0);
        const endX = Number(tokens[index + 5] ?? 0);
        const endY = Number(tokens[index + 6] ?? 0);
        if (rx >= 2) centers.push({ x: (cx + endX) / 2, y: (cy + endY) / 2 });
        cx = endX;
        cy = endY;
        index += 7;
        continue;
      }
      break;
    }
  }
  const unique: DrawPoint[] = [];
  for (const center of centers) {
    if (!unique.some((item) => Math.abs(item.x - center.x) < 1 && Math.abs(item.y - center.y) < 1)) unique.push(center);
  }
  return unique;
}

function tokenize(path: string): string[] {
  return path.replace(/,/g, ' ').match(/[MLAZHVmlazhv]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g) ?? [];
}

function mapPoint(
  x: number,
  y: number,
  viewBox: readonly [number, number, number, number],
  box: { x: number; y: number; w: number; h: number },
): DrawPoint {
  const [minX, minY, width, height] = viewBox;
  const flippedY = -y;
  return {
    x: box.x + ((x - minX) / width) * box.w,
    y: box.y + ((flippedY - minY) / height) * box.h,
  };
}

/** Path in page coordinates (y down), matching the extracted SVG flip. */
export function mapSymbolPath(
  path: string,
  viewBox: readonly [number, number, number, number],
  box: { x: number; y: number; w: number; h: number },
): string {
  const tokens = tokenize(path);
  const [minX, minY, width, height] = viewBox;
  const scaleX = box.w / width;
  const scaleY = box.h / height;
  const out: string[] = [];
  let index = 0;
  let command = '';
  const take = () => Number(tokens[index++] ?? 0);
  const px = (x: number) => (box.x + ((x - minX) / width) * box.w).toFixed(2);
  const py = (y: number) => (box.y + (((-y) - minY) / height) * box.h).toFixed(2);
  while (index < tokens.length) {
    const token = tokens[index] ?? '';
    if (/[A-Za-z]/.test(token)) {
      command = token;
      index += 1;
      if (command === 'Z' || command === 'z') {
        out.push('Z');
        continue;
      }
    }
    if (command === 'M' || command === 'L') {
      const x = take();
      const y = take();
      out.push(`${command} ${px(x)} ${py(y)}`);
      if (command === 'M') command = 'L';
      continue;
    }
    if (command === 'A') {
      const rx = take();
      const ry = take();
      const rotation = take();
      const large = take();
      const sweep = take();
      const x = take();
      const y = take();
      out.push(`A ${(rx * scaleX).toFixed(2)} ${(ry * scaleY).toFixed(2)} ${rotation} ${large} ${sweep === 0 ? 1 : 0} ${px(x)} ${py(y)}`);
      continue;
    }
    break;
  }
  return out.join(' ');
}

export function deviceFace(
  device: Pick<PanelDevice, 'libraryItemId' | 'poles' | 'rating' | 'tag'>,
  family: DeviceFamily = familyOf(device),
): { width: number; height: number; marks: DrawMark[] } {
  const poles = Math.max(1, Math.min(device.poles, 4));
  const width = 54 * poles;
  const height = 136;
  const marks: DrawMark[] = [
    { t: 'rect', x: 1, y: 1, w: width - 2, h: height - 2, rx: 3, fill: BODY, stroke: INK, sw: 1.8 },
    { t: 'rect', x: 6, y: 8, w: width - 12, h: 18, rx: 1, fill: WELL, stroke: INK, sw: 1 },
    { t: 'rect', x: 6, y: height - 26, w: width - 12, h: 18, rx: 1, fill: WELL, stroke: INK, sw: 1 },
  ];
  for (let pole = 0; pole < poles; pole += 1) {
    const cx = 27 + pole * 54;
    marks.push({ t: 'circle', cx, cy: 17, r: 4.2, fill: PAPER, stroke: INK, sw: 1.1 });
    marks.push({ t: 'line', x1: cx - 2.4, y1: 17, x2: cx + 2.4, y2: 17, sw: 1 });
    marks.push({ t: 'circle', cx, cy: height - 17, r: 4.2, fill: PAPER, stroke: INK, sw: 1.1 });
    marks.push({ t: 'line', x1: cx - 2.4, y1: height - 17, x2: cx + 2.4, y2: height - 17, sw: 1 });
    if (pole > 0) marks.push({ t: 'line', x1: pole * 54, y1: 28, x2: pole * 54, y2: height - 28, sw: 1.1 });
  }
  const rating = [device.rating.curve, device.rating.amps != null ? `${device.rating.amps}A` : null, device.rating.residualMa != null ? `${device.rating.residualMa}mA` : null].filter(Boolean).join(' ');
  if (family === 'indicator') {
    marks.push({ t: 'circle', cx: width / 2, cy: 72, r: 16, fill: '#f2e7b0', stroke: INK, sw: 1.4 });
    marks.push({ t: 'line', x1: width / 2 - 10, y1: 62, x2: width / 2 + 10, y2: 82, sw: 1.2 });
    marks.push({ t: 'line', x1: width / 2 + 10, y1: 62, x2: width / 2 - 10, y2: 82, sw: 1.2 });
  } else if (family === 'terminal') {
    marks.push({ t: 'rect', x: 14, y: 48, w: width - 28, h: 40, fill: WELL, stroke: INK, sw: 1.2 });
  } else if (family === 'timer') {
    marks.push({ t: 'circle', cx: width / 2, cy: 74, r: 18, fill: PAPER, stroke: INK, sw: 1.5 });
    marks.push({ t: 'line', x1: width / 2, y1: 74, x2: width / 2, y2: 60, sw: 1.3 });
    marks.push({ t: 'line', x1: width / 2, y1: 74, x2: width / 2 + 10, y2: 78, sw: 1.3 });
  } else if (family === 'selector') {
    marks.push({ t: 'circle', cx: width / 2, cy: 74, r: 14, fill: '#222', stroke: INK, sw: 1 });
    marks.push({ t: 'line', x1: width / 2, y1: 74, x2: width / 2 + 16, y2: 58, sw: 2 });
  } else if (family === 'spd') {
    marks.push({ t: 'path', d: `M ${width / 2 - 14} 58 L ${width / 2} 78 L ${width / 2 - 4} 78 L ${width / 2 + 14} 100 L ${width / 2} 80 L ${width / 2 + 4} 80 Z`, sw: 1.2 });
  } else if (family === 'contactor' || family === 'relay') {
    marks.push({ t: 'rect', x: 16, y: 46, w: width - 32, h: 28, fill: PAPER, stroke: INK, sw: 1.4 });
    marks.push({ t: 'text', x: width / 2, y: 65, text: family === 'contactor' ? 'מגען' : 'ממסר', size: 11, anchor: 'middle' });
    marks.push({ t: 'line', x1: 18, y1: 86, x2: width - 18, y2: 98, sw: 1.3 });
  } else if (family === 'mcb' || family === 'rcbo') {
    for (let pole = 0; pole < poles; pole += 1) {
      const left = pole * 54;
      const lastPole = pole === poles - 1;
      const reserveTest = family === 'rcbo' && lastPole;
      const windowX = left + (reserveTest ? 5 : 8);
      const windowW = reserveTest ? 28 : 38;
      const cx = windowX + windowW / 2;
      marks.push({ t: 'rect', x: windowX, y: 44, w: windowW, h: 46, rx: 2, fill: '#ecece8', stroke: INK, sw: 0.9 });
      marks.push({ t: 'rect', x: cx - 6, y: 50, w: 12, h: 32, rx: 2, fill: '#1b1b1b', stroke: INK, sw: 1 });
      marks.push({ t: 'rect', x: cx - 4, y: 53, w: 8, h: 7, rx: 1, fill: '#f7f7f7' });
      if (reserveTest) {
        marks.push({ t: 'circle', cx: left + 42, cy: 78, r: 7, fill: PAPER, stroke: INK, sw: 1.2 });
        marks.push({ t: 'text', x: left + 42, y: 81, text: 'T', size: 9, anchor: 'middle' });
      }
    }
    if (poles > 1) {
      const first = 8 + 19;
      const lastLeft = (poles - 1) * 54 + (family === 'rcbo' ? 5 + 14 : 8 + 19);
      marks.push({ t: 'rect', x: first - 7, y: 63, w: lastLeft - (first - 7), h: 5, rx: 1, fill: '#1b1b1b', stroke: INK, sw: 0.6 });
    }
  } else if (family === 'rcd') {
    const leverW = 16;
    const leverX = width / 2 - leverW / 2;
    marks.push({ t: 'rect', x: leverX - 4, y: 44, w: leverW + 8, h: 48, rx: 2, fill: '#ecece8', stroke: INK, sw: 0.9 });
    marks.push({ t: 'rect', x: leverX, y: 50, w: leverW, h: 34, rx: 2, fill: '#1b1b1b', stroke: INK, sw: 1 });
    marks.push({ t: 'rect', x: leverX + 3, y: 53, w: leverW - 6, h: 7, rx: 1, fill: '#f2f2f2' });
    marks.push({ t: 'circle', cx: Math.min(width - 14, leverX + leverW + 22), cy: 66, r: 8, fill: PAPER, stroke: INK, sw: 1.3 });
    marks.push({ t: 'text', x: Math.min(width - 14, leverX + leverW + 22), y: 69, text: 'T', size: 9, anchor: 'middle' });
  } else if (family === 'main' || family === 'mccb') {
    marks.push({ t: 'rect', x: 8, y: 42, w: width - 16, h: 52, rx: 4, fill: '#e6e6e1', stroke: INK, sw: 1.4 });
    marks.push({ t: 'rect', x: 16, y: 52, w: width - 32, h: 26, rx: 3, fill: '#1b1b1b', stroke: INK, sw: 1 });
    marks.push({ t: 'rect', x: 22, y: 56, w: width - 44, h: 8, rx: 1, fill: '#f2f2f2' });
  } else {
    const leverW = Math.min(22, width - 28);
    marks.push({ t: 'rect', x: 16, y: 44, w: leverW, h: 42, rx: 2, fill: '#1b1b1b', stroke: INK, sw: 1 });
    marks.push({ t: 'rect', x: 19, y: 48, w: Math.max(6, leverW - 6), h: 8, rx: 1, fill: '#f2f2f2' });
  }
  if (device.tag) marks.push({ t: 'text', x: width / 2, y: 40, text: device.tag, size: 11, anchor: 'middle' });
  if (rating) marks.push({ t: 'text', x: width / 2, y: height - 36, text: rating, size: 11, anchor: 'middle' });
  return { width, height, marks };
}

function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function pageToSvg(page: DrawnPage): string {
  const body = page.marks.map(markToSvg).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${page.width}" height="${page.height}" viewBox="0 0 ${page.width} ${page.height}" font-family="Arial, 'Noto Sans Hebrew', sans-serif">${body}</svg>`;
}

/** Editor view of a sheet: the drawing only, cropped to its ink, without the frame or title block. */
export function focusDrawing(page: DrawnPage): DrawnPage {
  const marks = page.marks.filter((mark) => !mark.chrome);
  if (marks.length === 0) return { ...page, marks, hits: page.hits };
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const include = (x: number, y: number, w = 0, h = 0) => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + w);
    maxY = Math.max(maxY, y + h);
  };
  for (const mark of marks) {
    if (mark.t === 'rect' || mark.t === 'symbol' || mark.t === 'gap') include(mark.x, mark.y, mark.w, mark.h);
    else if (mark.t === 'line') {
      include(Math.min(mark.x1, mark.x2), Math.min(mark.y1, mark.y2));
      include(Math.max(mark.x1, mark.x2), Math.max(mark.y1, mark.y2));
    } else if (mark.t === 'circle') include(mark.cx - mark.r, mark.cy - mark.r, mark.r * 2, mark.r * 2);
    else if (mark.t === 'text') {
      const w = Math.max(8, mark.text.length * mark.size * 0.62);
      const x = mark.anchor === 'middle' ? mark.x - w / 2 : mark.anchor === 'start' ? mark.x : mark.x - w;
      include(x, mark.y - mark.size, w, mark.size + 2);
    }
  }
  const pad = 16;
  const originX = minX - pad;
  const originY = minY - pad;
  const width = Math.max(40, maxX - minX + pad * 2);
  const height = Math.max(40, maxY - minY + pad * 2);
  const shift = (value: number, origin: number) => value - origin;
  const moved = marks.map((mark): DrawMark => {
    if (mark.t === 'rect' || mark.t === 'symbol' || mark.t === 'gap') return { ...mark, x: shift(mark.x, originX), y: shift(mark.y, originY) };
    if (mark.t === 'line') {
      return { ...mark, x1: shift(mark.x1, originX), y1: shift(mark.y1, originY), x2: shift(mark.x2, originX), y2: shift(mark.y2, originY) };
    }
    if (mark.t === 'circle') return { ...mark, cx: shift(mark.cx, originX), cy: shift(mark.cy, originY) };
    if (mark.t === 'text') return { ...mark, x: shift(mark.x, originX), y: shift(mark.y, originY) };
    return mark;
  });
  return {
    width,
    height,
    marks: moved,
    hits: page.hits.map((hit) => ({ ...hit, x: shift(hit.x, originX), y: shift(hit.y, originY) })),
  };
}

function markToSvg(mark: DrawMark): string {
  if (mark.t === 'rect') {
    const dash = mark.dash ? ' stroke-dasharray="4 3"' : '';
    return `<rect x="${mark.x}" y="${mark.y}" width="${mark.w}" height="${mark.h}" rx="${mark.rx ?? 0}" fill="${mark.fill ?? 'none'}" stroke="${mark.stroke ?? 'none'}" stroke-width="${mark.sw ?? 1}"${dash}/>`;
  }
  if (mark.t === 'line') {
    const dash = mark.dash ? ' stroke-dasharray="4 3"' : '';
    return `<line x1="${mark.x1}" y1="${mark.y1}" x2="${mark.x2}" y2="${mark.y2}" stroke="${INK}" stroke-width="${mark.sw ?? 1.2}"${dash}/>`;
  }
  if (mark.t === 'circle') {
    return `<circle cx="${mark.cx}" cy="${mark.cy}" r="${mark.r}" fill="${mark.fill ?? 'none'}" stroke="${mark.stroke ?? INK}" stroke-width="${mark.sw ?? 1}"/>`;
  }
  if (mark.t === 'path') return `<path d="${mark.d}" fill="${INK}" stroke="${INK}" stroke-width="${mark.sw ?? 1.2}"/>`;
  if (mark.t === 'text') {
    const anchor = mark.anchor === 'middle' ? 'middle' : mark.anchor === 'end' ? 'start' : 'end';
    return `<text x="${mark.x}" y="${mark.y}" font-size="${mark.size}" font-weight="700" fill="${INK}" text-anchor="${anchor}" direction="rtl" unicode-bidi="plaintext">${escapeXml(mark.text)}</text>`;
  }
  if (mark.t === 'gap') {
    return `<rect x="${mark.x}" y="${mark.y}" width="${mark.w}" height="${mark.h}" fill="none" stroke="${INK}" stroke-width="1.2" stroke-dasharray="3 2"/><text x="${mark.x + mark.w / 2}" y="${mark.y + mark.h / 2}" font-size="10" font-weight="700" fill="${INK}" text-anchor="middle" direction="rtl" unicode-bidi="plaintext">${escapeXml(mark.text)}</text>`;
  }
  const geom = symbolGeometry(mark.name);
  if (!geom) return '';
  const [minX, minY, width, height] = geom.viewBox;
  return `<svg x="${mark.x}" y="${mark.y}" width="${mark.w}" height="${mark.h}" viewBox="${minX} ${minY} ${width} ${height}" preserveAspectRatio="xMidYMid meet">${geom.inner}</svg>`;
}

function frame(pageWidth: number, pageHeight: number, meta: {
  companyName: string;
  projectName: string;
  boardName: string;
  drawingTitle: string;
  drawingNumber: string;
  revision: string;
  date: string;
  sheet: number;
  sheets: number;
}): DrawMark[] {
  const top = pageHeight - 108;
  const right = pageWidth - 30;
  const marks: DrawMark[] = [
    { t: 'rect', x: 16, y: 16, w: pageWidth - 32, h: pageHeight - 32, fill: PAPER, stroke: INK, sw: 1.6 },
    { t: 'rect', x: 20, y: 20, w: pageWidth - 40, h: pageHeight - 40, fill: 'none', stroke: INK, sw: 0.6 },
    { t: 'line', x1: 20, y1: top, x2: pageWidth - 20, y2: top, sw: 1.1 },
    { t: 'line', x1: pageWidth * 0.46, y1: top, x2: pageWidth * 0.46, y2: pageHeight - 20, sw: 0.8 },
    { t: 'text', x: right, y: top + 22, text: meta.companyName, size: 15, anchor: 'end' },
    { t: 'text', x: right, y: top + 40, text: meta.projectName, size: 12, anchor: 'end' },
    { t: 'text', x: right, y: top + 56, text: meta.boardName, size: 12, anchor: 'end' },
    { t: 'text', x: right, y: top + 74, text: meta.drawingTitle, size: 12, anchor: 'end' },
    { t: 'text', x: pageWidth * 0.44, y: top + 22, text: `מספר תוכנית ${meta.drawingNumber}`, size: 11, anchor: 'end' },
    { t: 'text', x: pageWidth * 0.44, y: top + 38, text: `תאריך ${meta.date}`, size: 11, anchor: 'end' },
    { t: 'text', x: pageWidth * 0.44, y: top + 54, text: `גרסה ${meta.revision}`, size: 11, anchor: 'end' },
    { t: 'text', x: pageWidth * 0.44, y: top + 70, text: `גיליון ${meta.sheet} מתוך ${meta.sheets}`, size: 11, anchor: 'end' },
    { t: 'text', x: pageWidth * 0.44, y: top + 86, text: `אימות ${STATUS}`, size: 11, anchor: 'end' },
  ];
  return marks.map((mark) => ({ ...mark, chrome: true }));
}

function metaOf(document: PanelDocument, context: DrawingContext, title: string, sheet: number, sheets: number) {
  const board = activeBoard(document);
  return {
    companyName: context.companyName,
    projectName: document.projectName?.trim() || 'ללא פרויקט',
    boardName: board.name,
    drawingTitle: title,
    drawingNumber: (title.includes('חד') ? document.drawingNumberSld : title.includes('חזית') ? document.drawingNumberFront : document.drawingNumber)?.trim() || document.drawingNumber?.trim() || '-',
    revision: document.revision?.trim() || 'A',
    date: context.date,
    sheet,
    sheets,
  };
}

interface PlacedNode {
  readonly id: string;
  readonly depth: number;
  readonly col: number;
  readonly kind: 'source' | 'device';
}

export function singleLinePages(document: PanelDocument, context: DrawingContext): DrawnPage[] {
  const graph = singleLine(document);
  const board = activeBoard(document);
  if (board.devices.length === 0) {
    return [blankPage(document, context, 'סכמה חד־קווית', 'הלוח ריק. אין סכמה עד שמוסיפים אביזר.')];
  }
  const reach = supplyReach(document);
  const connected = new Set(board.devices.filter((device) => reach.has(device.id)).map((device) => device.id));
  const unfed = board.devices.filter((device) => !reach.has(device.id));
  const unfedIds = new Set(unfed.map((device) => device.id));
  const linkedIds = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.role !== 'power') continue;
    if (unfedIds.has(edge.fromId) && unfedIds.has(edge.toId)) {
      linkedIds.add(edge.fromId);
      linkedIds.add(edge.toId);
    }
  }
  const alone = unfed.filter((device) => !linkedIds.has(device.id));
  const chunks: Array<{ ids: Set<string>; banner?: string } | { alone: typeof alone }> = [];
  if (connected.size > 0) chunks.push({ ids: withSources(graph, connected) });
  if (linkedIds.size > 0) chunks.push({ ids: linkedIds, banner: 'קבוצה ללא מקור. הקווים הם קשרים שהוגדרו, לא חיבור לרשת.' });
  if (alone.length > 0) chunks.push({ alone });
  const box = sheetBox(document);
  const planned = chunks.map((chunk) => ('alone' in chunk ? 1 : treePageCount(graph, chunk.ids, box.width)));
  const total = planned.reduce((sum, count) => sum + count, 0);
  const pages: DrawnPage[] = [];
  let sheet = 1;
  chunks.forEach((chunk, index) => {
    if ('alone' in chunk) {
      pages.push(unfedGrid(document, context, chunk.alone, box, sheet, total));
      sheet += 1;
      return;
    }
    const drawn = layoutTree(document, context, graph, chunk.ids, box, sheet, total, chunk.banner);
    pages.push(...drawn);
    sheet += planned[index] ?? drawn.length;
  });
  return pages.length > 0 ? pages : [blankPage(document, context, 'סכמה חד־קווית', 'אין סכמה מחוברת.')];
}

function withSources(graph: ReturnType<typeof singleLine>, allowed: ReadonlySet<string>): Set<string> {
  const next = new Set(allowed);
  for (const edge of graph.edges) {
    const source = graph.nodes.find((node) => node.id === edge.fromId && node.kind === 'source');
    if (source && allowed.has(edge.toId)) next.add(source.id);
  }
  return next;
}

function columnsPerSheet(width: number): number {
  return Math.max(4, Math.min(18, Math.floor((width - 80) / 76)));
}

function treePageCount(graph: ReturnType<typeof singleLine>, allowed: ReadonlySet<string>, width = 1191): number {
  const placed = placeTree(graph, allowed);
  if (placed.length === 0) return 0;
  const maxCol = Math.max(...placed.map((node) => node.col), 0);
  return Math.max(1, Math.ceil((maxCol + 0.01) / columnsPerSheet(width)));
}

function placeTree(graph: ReturnType<typeof singleLine>, allowed: ReadonlySet<string>): PlacedNode[] {
  const children = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.role !== 'power') continue;
    if (!allowed.has(edge.fromId) || !allowed.has(edge.toId)) continue;
    const list = children.get(edge.fromId) ?? [];
    list.push(edge.toId);
    children.set(edge.fromId, list);
  }
  const col = new Map<string, number>();
  let cursor = 0;
  const walk = (id: string) => {
    const kids = (children.get(id) ?? []).filter((kid) => allowed.has(kid));
    if (kids.length === 0) {
      col.set(id, cursor);
      cursor += 1;
      return;
    }
    kids.forEach(walk);
    const values = kids.map((kid) => col.get(kid) ?? 0);
    col.set(id, values.reduce((sum, value) => sum + value, 0) / values.length);
  };
  const roots = graph.nodes.filter((node) => {
    if (node.kind === 'source') return (children.get(node.id) ?? []).some((id) => allowed.has(id));
    if (!allowed.has(node.id)) return false;
    return !graph.edges.some((edge) => edge.toId === node.id && allowed.has(edge.fromId));
  });
  roots.forEach((node) => {
    if (!col.has(node.id)) walk(node.id);
  });
  return graph.nodes
    .filter((node) => col.has(node.id))
    .map((node) => ({ id: node.id, depth: node.depth, col: col.get(node.id) ?? 0, kind: node.kind }));
}

function layoutTree(
  document: PanelDocument,
  context: DrawingContext,
  graph: ReturnType<typeof singleLine>,
  allowed: ReadonlySet<string>,
  box: { width: number; height: number },
  sheetStart: number,
  sheets: number,
  banner?: string,
): DrawnPage[] {
  const children = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.role !== 'power') continue;
    const list = children.get(edge.fromId) ?? [];
    list.push(edge.toId);
    children.set(edge.fromId, list);
  }
  const placed = placeTree(graph, allowed);
  if (placed.length === 0) return [];
  const maxCol = Math.max(...placed.map((node) => node.col), 0);
  const perPage = columnsPerSheet(box.width);
  const pageCount = Math.max(1, Math.ceil((maxCol + 0.01) / perPage));
  const pages: DrawnPage[] = [];
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const start = pageIndex * perPage;
    const end = start + perPage;
    const visible = placed.filter((node) => node.col >= start - 0.01 && node.col < end - 0.01);
    const ids = new Set(visible.map((node) => node.id));
    const page = drawSldPage(document, context, visible, ids, children, start, sheetStart + pageIndex, sheets, box);
    pages.push(banner
      ? { ...page, marks: [...page.marks, { t: 'text', x: box.width - 36, y: 56, text: banner, size: 12, anchor: 'end' }] }
      : page);
  }
  return pages;
}

function deviceRatingText(device: PanelDevice): string {
  const amps = device.rating.amps != null ? `${device.rating.amps}A` : '';
  const head = device.poles > 1 && amps ? `${device.poles}×${amps}` : amps;
  return [head, device.rating.curve, device.rating.residualMa != null ? `${device.rating.residualMa}mA` : ''].filter(Boolean).join(' ');
}

function phaseText(phase: string): string {
  return phase === 'L1L2L3' ? 'L1 L2 L3' : phase;
}

function drawSldPage(
  document: PanelDocument,
  context: DrawingContext,
  nodes: readonly PlacedNode[],
  ids: ReadonlySet<string>,
  children: ReadonlyMap<string, readonly string[]>,
  colStart: number,
  sheet: number,
  sheets: number,
  box: { width: number; height: number } = { width: A3W, height: A3H },
): DrawnPage {
  const board = activeBoard(document);
  const graph = singleLine(document);
  const pageWidth = box.width;
  const pageHeight = box.height;
  const span = Math.max(...nodes.map((node) => node.col - colStart), 0) + 1;
  const colW = Math.min(130, Math.max(76, (pageWidth - 80) / Math.max(span, 1)));
  const origin = Math.max(36, (pageWidth - span * colW) / 2);
  const maxDepth = Math.max(...nodes.map((node) => node.depth), 0);
  const contentTop = 96;
  const contentBottom = pageHeight - 132;
  const rowPitch = maxDepth === 0
    ? 0
    : Math.max(74, Math.min(118, (contentBottom - contentTop - 58 - 84) / maxDepth));
  const symW = Math.min(40, colW * 0.5);
  const symH = 52;
  const marks: DrawMark[] = [...frame(pageWidth, pageHeight, metaOf(document, context, 'סכמה חד־קווית', sheet, sheets))];
  marks.push({
    t: 'text',
    x: pageWidth - 36,
    y: 40,
    text: 'הקווים הם קשרי הזנה שהוגדרו. מיקום ההדק לא אומת מול יצרן.',
    size: 11,
    anchor: 'end',
    chrome: true,
  });
  const hits: SheetHit[] = [];
  const anchor = new Map<string, { top: DrawPoint; bottom: DrawPoint; verified: boolean }>();
  for (const node of nodes) {
    const x = origin + (node.col - colStart) * colW;
    const y = contentTop + node.depth * rowPitch;
    const device = board.devices.find((item) => item.id === node.id);
    const labelNode = graph.nodes.find((item) => item.id === node.id);
    const cx = x + colW / 2;
    if (node.kind === 'source' || !device) {
      const source = document.sources.find((item) => item.id === node.id);
      if (source?.cable?.trim()) marks.push({ t: 'text', x: cx, y: y - 14, text: source.cable.trim(), size: 10, anchor: 'middle' });
      marks.push({ t: 'text', x: cx, y: y - 2, text: labelNode?.tag ?? source?.name ?? '', size: 11, anchor: 'middle' });
      marks.push({ t: 'line', x1: cx, y1: y + 6, x2: cx, y2: y + 22, sw: 2 });
      marks.push({ t: 'line', x1: cx - 16, y1: y + 22, x2: cx + 16, y2: y + 22, sw: 2.2 });
      hits.push({ id: node.id, x: cx - 18, y, w: 36, h: 28 });
      anchor.set(node.id, {
        top: { x: cx, y: y + 6 },
        bottom: { x: cx, y: y + 22 },
        verified: false,
      });
      continue;
    }
    const family = familyOf(device);
    const name = symbolNameFor(family, device.poles);
    const geom = name ? symbolGeometry(name) : null;
    const symbolBox = { x: cx - symW / 2, y, w: symW, h: symH };
    if (!geom || !name) {
      marks.push({ t: 'gap', x: symbolBox.x, y: symbolBox.y, w: symbolBox.w, h: symbolBox.h, text: family === 'rcbo' ? 'סמל RCBO חסר' : 'סמל חסר' });
      anchor.set(node.id, {
        top: { x: cx, y: symbolBox.y },
        bottom: { x: cx, y: symbolBox.y + symbolBox.h },
        verified: false,
      });
    } else {
      marks.push({ t: 'symbol', name, x: symbolBox.x, y: symbolBox.y, w: symbolBox.w, h: symbolBox.h });
      if (geom.terminals) {
        anchor.set(node.id, {
          top: {
            x: symbolBox.x + (geom.terminals.top.x / 100) * symbolBox.w,
            y: symbolBox.y + (geom.terminals.top.y / 100) * symbolBox.h,
          },
          bottom: {
            x: symbolBox.x + (geom.terminals.bottom.x / 100) * symbolBox.w,
            y: symbolBox.y + (geom.terminals.bottom.y / 100) * symbolBox.h,
          },
          verified: true,
        });
      } else {
        anchor.set(node.id, {
          top: { x: cx, y: symbolBox.y },
          bottom: { x: cx, y: symbolBox.y + symbolBox.h },
          verified: false,
        });
        marks.push({ t: 'text', x: cx, y: symbolBox.y + symbolBox.h + 10, text: geom.claim === 'candidate' ? 'מועמד, חיבור לא מאומת' : 'חיבור לא מאומת', size: 9, anchor: 'middle' });
      }
    }
    const circuit = board.circuits.find((item) => item.id === device.circuitId);
    const leaf = (children.get(node.id) ?? []).length === 0;
    const placed = anchor.get(node.id);
    const lines = [`${device.poles}P`, device.tag, deviceRatingText(device)].filter(Boolean);
    if (document.showBreaking && device.rating.kiloAmps != null) lines.push(`${device.rating.kiloAmps}kA`);
    if (leaf && document.showCircuitIndex !== false && circuit) {
      const index = board.circuits.findIndex((item) => item.id === circuit.id);
      if (index >= 0) lines.push(String(index + 1));
    }
    if (leaf && document.showCircuitLabels !== false && circuit?.name?.trim()) lines.push(circuit.name.trim());
    if (leaf && document.showCircuitLabels !== false && circuit?.description?.trim() && circuit.description.trim() !== circuit.name?.trim()) lines.push(circuit.description.trim());
    if (leaf && circuit?.cable?.trim()) lines.push(circuit.cable.trim());
    if (leaf && document.showPhases && circuit?.phase) lines.push(phaseText(circuit.phase));
    if (placed) {
      let textY = placed.bottom.y + 14;
      if (!leaf) {
        marks.push({ t: 'text', x: cx, y: symbolBox.y - 11, text: lines.slice(0, 3).join(' '), size: 9, anchor: 'middle' });
      } else {
        marks.push({ t: 'line', x1: placed.bottom.x, y1: placed.bottom.y, x2: placed.bottom.x, y2: placed.bottom.y + 10, sw: 1.15 });
        for (const line of lines) {
          marks.push({ t: 'text', x: cx, y: textY, text: line, size: 9, anchor: 'middle' });
          textY += 11;
        }
      }
    }
    hits.push({ id: node.id, x: symbolBox.x, y: symbolBox.y, w: symbolBox.w, h: symbolBox.h });
  }
  const hasMain = board.devices.some((device) => ids.has(device.id) && familyOf(device) === 'main');
  const sourceNode = nodes.find((node) => node.kind === 'source');
  if (sourceNode && !hasMain) {
    const from = anchor.get(sourceNode.id);
    if (from) marks.push({ t: 'text', x: from.bottom.x + 22, y: from.bottom.y, text: 'אין מפסק ראשי', size: 10, anchor: 'start' });
  }
  const busY = new Map<string, number>();
  for (const edge of graph.edges) {
    if (edge.role !== 'power') continue;
    if (!ids.has(edge.fromId) || !ids.has(edge.toId)) continue;
    const from = anchor.get(edge.fromId);
    const to = anchor.get(edge.toId);
    if (!from || !to) continue;
    const kids = (children.get(edge.fromId) ?? []).filter((id) => ids.has(id) && anchor.has(id));
    const dropEnd = to.verified ? to.top.y : to.top.y - 6;
    if (kids.length > 1) {
      let yBus = busY.get(edge.fromId);
      if (yBus == null) {
        const tops = kids.map((id) => anchor.get(id)?.top.y ?? to.top.y);
        yBus = from.bottom.y + Math.max(14, (Math.min(...tops) - from.bottom.y) / 2);
        const xs = kids.map((id) => anchor.get(id)?.top.x).filter((value): value is number => value != null);
        marks.push({ t: 'line', x1: from.bottom.x, y1: from.bottom.y, x2: from.bottom.x, y2: yBus, sw: 2.2 });
        marks.push({ t: 'line', x1: Math.min(...xs), y1: yBus, x2: Math.max(...xs), y2: yBus, sw: 2.6 });
        busY.set(edge.fromId, yBus);
      }
      marks.push({ t: 'line', x1: to.top.x, y1: yBus, x2: to.top.x, y2: dropEnd, sw: 1.25, dash: !to.verified });
    } else {
      const yMid = (from.bottom.y + to.top.y) / 2;
      marks.push({ t: 'line', x1: from.bottom.x, y1: from.bottom.y, x2: from.bottom.x, y2: yMid, sw: 1.35 });
      marks.push({ t: 'line', x1: from.bottom.x, y1: yMid, x2: to.top.x, y2: yMid, sw: 1.35 });
      marks.push({ t: 'line', x1: to.top.x, y1: yMid, x2: to.top.x, y2: dropEnd, sw: 1.35, dash: !to.verified });
    }
  }
  if (busY.size > 0) {
    const bars = [
      board.busbars.some((bar) => bar.name === 'פס אפס') ? 'פס אפס' : null,
      board.busbars.some((bar) => bar.name === 'פס הארקה') ? 'פס הארקה' : null,
    ].filter(Boolean);
    marks.push({ t: 'text', x: pageWidth - 36, y: 58, text: bars.length > 0 ? `פס חלוקה · ${bars.join(' · ')}` : 'פס חלוקה', size: 10, anchor: 'end' });
  }
  const fedBoards = document.boards.filter((item) => item.fedFromBoardId === board.id);
  const host = nodes.find((node) => {
    const device = board.devices.find((item) => item.id === node.id);
    return device != null && familyOf(device) === 'main';
  }) ?? sourceNode;
  const hostPoint = host ? anchor.get(host.id) : undefined;
  fedBoards.forEach((child, index) => {
    const text = `הזנה אל ${child.name}`;
    if (!hostPoint) {
      marks.push({ t: 'text', x: pageWidth - 36, y: 76 + index * 12, text, size: 10, anchor: 'end' });
      return;
    }
    const y = hostPoint.bottom.y + 16 + index * 16;
    marks.push({ t: 'line', x1: hostPoint.bottom.x, y1: hostPoint.bottom.y, x2: hostPoint.bottom.x, y2: y, sw: 1.2 });
    marks.push({ t: 'line', x1: hostPoint.bottom.x, y1: y, x2: hostPoint.bottom.x + 24, y2: y, sw: 1.2 });
    marks.push({ t: 'text', x: hostPoint.bottom.x + 28, y, text, size: 10, anchor: 'start' });
  });
  return { width: pageWidth, height: pageHeight, marks, hits };
}

function unfedGrid(
  document: PanelDocument,
  context: DrawingContext,
  devices: readonly PanelDevice[],
  box: { width: number; height: number },
  sheet: number,
  sheets: number,
): DrawnPage {
  const board = activeBoard(document);
  const marks: DrawMark[] = [...frame(box.width, box.height, metaOf(document, context, 'סכמה חד־קווית', sheet, sheets))];
  marks.push({
    t: 'text',
    x: box.width - 36,
    y: 48,
    text: 'אביזרים ללא הזנה. אין ביניהם קשר חשמלי, והם אינם חלק מהסכמה. זהו אזור אבחון.',
    size: 13,
    anchor: 'end',
  });
  const hits: SheetHit[] = [];
  const cols = Math.max(1, Math.min(8, devices.length));
  const colW = Math.min(120, (box.width - 80) / cols);
  devices.forEach((device, index) => {
    const column = index % cols;
    const row = Math.floor(index / cols);
    const x = box.width - 50 - (column + 1) * colW;
    const y = 78 + row * 130;
    const family = familyOf(device);
    const name = symbolNameFor(family, device.poles);
    const geom = name ? symbolGeometry(name) : null;
    const sym = { x, y, w: Math.min(48, colW * 0.5), h: 64 };
    if (!geom || !name) marks.push({ t: 'gap', x: sym.x, y: sym.y, w: sym.w, h: sym.h, text: 'סמל חסר' });
    else {
      marks.push({ t: 'symbol', name, x: sym.x, y: sym.y, w: sym.w, h: sym.h });
      if (geom.claim === 'candidate') marks.push({ t: 'text', x: x + colW / 2, y: y + 66, text: 'מועמד לא מאומת', size: 9, anchor: 'middle' });
    }
    const circuit = board.circuits.find((item) => item.id === device.circuitId);
    const rating = [device.tag, `${device.poles}P`, device.rating.curve, device.rating.amps != null ? `${device.rating.amps}A` : null, device.rating.residualMa != null ? `${device.rating.residualMa}mA` : null].filter(Boolean).join(' ');
    const lines = [familyName(family), rating];
    if (document.showCircuitLabels !== false && circuit?.name) lines.push(circuit.name);
    if (circuit?.cable?.trim()) lines.push(circuit.cable.trim());
    lines.forEach((line, lineIndex) => {
      marks.push({ t: 'text', x: x + colW / 2, y: y + 78 + lineIndex * 13, text: line, size: 10, anchor: 'middle' });
    });
    hits.push({ id: device.id, x: sym.x, y: sym.y, w: sym.w, h: sym.h });
  });
  return { width: box.width, height: box.height, marks, hits };
}

function blankPage(document: PanelDocument, context: DrawingContext, title: string, message: string): DrawnPage {
  return {
    width: title === 'כתב כמויות' || title === 'טבלת מעגלים' || title === 'שילוט' ? A4W : A3W,
    height: A4H,
    marks: [
      ...frame(title === 'כתב כמויות' || title === 'טבלת מעגלים' || title === 'שילוט' ? A4W : A3W, A4H, metaOf(document, context, title, 1, 1)),
      { t: 'text', x: (title.startsWith('כתב') ? A4W : A3W) - 40, y: 80, text: message, size: 14, anchor: 'end' },
    ],
    hits: [],
  };
}

export function frontPages(document: PanelDocument, context: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const box = sheetBox(document);
  const rails = [...board.rails].sort((a, b) => a.order - b.order);
  if (rails.length === 0) {
    const marks: DrawMark[] = [...frame(box.width, box.height, metaOf(document, context, 'חזית לוח', 1, 1))];
    marks.push({ t: 'text', x: box.width - 40, y: 80, text: 'הלוח ריק.', size: 16, anchor: 'end' });
    return [{ width: box.width, height: box.height, marks, hits: [] }];
  }
  const modules = Math.max(...rails.map((rail) => rail.modules), 1);
  const contentW = box.width - 100;
  const contentH = box.height - 210;
  const moduleW = Math.min(62, contentW / modules);
  const gap = 16;
  const naturalRailH = (contentH - rails.length * gap - 24) / rails.length;
  const paginate = naturalRailH < 72;
  const railH = paginate ? 72 : Math.min(150, naturalRailH);
  const rowsPerPage = paginate ? Math.max(1, Math.floor((contentH - 24) / (railH + gap))) : rails.length;
  const chunks: typeof rails[] = [];
  for (let index = 0; index < rails.length; index += rowsPerPage) chunks.push(rails.slice(index, index + rowsPerPage));
  const cabinetW = modules * moduleW + 28;
  const left = (box.width - cabinetW) / 2;
  const top = 64;
  const used = board.devices.filter((device) => device.layout?.host !== 'plate').reduce((sum, device) => sum + device.widthModules, 0);
  const capacity = rails.reduce((sum, rail) => sum + rail.modules, 0);
  return chunks.map((slice, pageIndex) => {
  const marks: DrawMark[] = [...frame(box.width, box.height, metaOf(document, context, 'חזית לוח', pageIndex + 1, chunks.length))];
  const cabinetH = slice.length * (railH + gap) + 24;
  marks.push({ t: 'rect', x: left, y: top, w: cabinetW, h: cabinetH, fill: '#ecece8', stroke: INK, sw: 1.8 });
  marks.push({ t: 'text', x: box.width - 36, y: 36, text: `${rails.length} מסילות · ${modules} מודולים בשורה · ${used} בשימוש · ${Math.max(0, capacity - used)} פנויים · גיליון ${pageIndex + 1} מתוך ${chunks.length}`, size: 11, anchor: 'end' });
  marks.push({ t: 'text', x: box.width - 36, y: 52, text: 'מידות המודול משוערות ואינן מידת יצרן.', size: 11, anchor: 'end' });
  const hits: SheetHit[] = [];
  slice.forEach((rail, railIndex) => {
    const railX = left + 14;
    const railY = top + 14 + railIndex * (railH + gap);
    marks.push({ t: 'rect', x: railX, y: railY, w: rail.modules * moduleW, h: railH, fill: '#f7f7f4', stroke: INK, sw: 1 });
    marks.push({ t: 'line', x1: railX + 6, y1: railY + railH / 2 - 2, x2: railX + rail.modules * moduleW - 6, y2: railY + railH / 2 - 2, sw: 1.4 });
    marks.push({ t: 'line', x1: railX + 6, y1: railY + railH / 2 + 2, x2: railX + rail.modules * moduleW - 6, y2: railY + railH / 2 + 2, sw: 1.4 });
    marks.push({ t: 'text', x: railX + rail.modules * moduleW - 4, y: railY + 11, text: `מסילה ${pageIndex * rowsPerPage + railIndex + 1}`, size: 9, anchor: 'end' });
    const occupied = new Set<number>();
    for (const device of board.devices.filter((item) => item.railId === rail.id && item.layout?.host !== 'plate')) {
      for (let slot = 0; slot < device.widthModules; slot += 1) occupied.add(device.moduleIndex + slot);
    }
    for (let index = 0; index < rail.modules; index += 1) {
      const x = railX + (rail.modules - index - 1) * moduleW;
      if (!occupied.has(index)) {
        marks.push({ t: 'rect', x: x + 1.5, y: railY + 16, w: moduleW - 3, h: railH - 22, fill: 'none', stroke: '#b5b5b0', sw: 0.6, dash: true });
      }
      if (moduleW >= 14) {
        marks.push({ t: 'text', x: x + moduleW / 2, y: railY + railH - 3, text: String(index + 1), size: 7, anchor: 'middle' });
      }
    }
    for (const device of board.devices.filter((item) => item.railId === rail.id && item.layout?.host !== 'plate')) {
      const face = deviceFace(device);
      const circuit = board.circuits.find((item) => item.id === device.circuitId);
      const circuitName = document.showCircuitLabels !== false && circuit?.name ? circuit.name : null;
      const slotW = device.widthModules * moduleW - 3;
      const slotH = railH - 22 - (circuitName ? 12 : 0);
      const slotX = railX + (rail.modules - device.moduleIndex - device.widthModules) * moduleW + 1.5;
      const slotY = railY + 14 + (circuitName ? 12 : 0);
      const scale = Math.min(slotW / face.width, slotH / face.height);
      const drawW = face.width * scale;
      const drawH = face.height * scale;
      const ox = slotX + (slotW - drawW) / 2;
      const oy = slotY + (slotH - drawH) / 2;
      marks.push(...offsetMarks(face.marks, ox, oy, scale));
      if (circuitName) {
        marks.push({ t: 'text', x: slotX + slotW - 2, y: railY + 12, text: circuitName, size: 8, anchor: 'end' });
      }
      hits.push({ id: device.id, x: slotX, y: slotY, w: slotW, h: slotH });
    }
  });
  if (pageIndex === chunks.length - 1) {
    let barY = top + cabinetH + 18;
    for (const bar of board.busbars) {
      if (barY > box.height - 120) break;
      marks.push({ t: 'line', x1: left + 14, y1: barY, x2: left + cabinetW - 14, y2: barY, sw: 2.4 });
      marks.push({ t: 'text', x: left + cabinetW - 14, y: barY - 4, text: bar.name, size: 11, anchor: 'end' });
      barY += 16;
    }
  }
  return { width: box.width, height: box.height, marks, hits };
  });
}

function offsetMarks(marks: readonly DrawMark[], ox: number, oy: number, scale: number): DrawMark[] {
  return marks.map((mark) => {
    if (mark.t === 'rect') return { ...mark, x: ox + mark.x * scale, y: oy + mark.y * scale, w: mark.w * scale, h: mark.h * scale, sw: (mark.sw ?? 1) * scale };
    if (mark.t === 'line') return { ...mark, x1: ox + mark.x1 * scale, y1: oy + mark.y1 * scale, x2: ox + mark.x2 * scale, y2: oy + mark.y2 * scale, sw: (mark.sw ?? 1) * scale };
    if (mark.t === 'circle') return { ...mark, cx: ox + mark.cx * scale, cy: oy + mark.cy * scale, r: mark.r * scale, sw: (mark.sw ?? 1) * scale };
    if (mark.t === 'text') return { ...mark, x: ox + mark.x * scale, y: oy + mark.y * scale, size: Math.max(8, mark.size * scale) };
    if (mark.t === 'path') return { t: 'path', d: scalePath(mark.d, ox, oy, scale), sw: (mark.sw ?? 1) * scale };
    return mark;
  });
}

function scalePath(path: string, ox: number, oy: number, scale: number): string {
  const tokens = tokenize(path);
  const out: string[] = [];
  let index = 0;
  let command = '';
  while (index < tokens.length) {
    const token = tokens[index] ?? '';
    if (/[A-Za-z]/.test(token)) {
      command = token;
      index += 1;
      if (command === 'Z' || command === 'z') {
        out.push('Z');
        continue;
      }
    }
    if (command === 'M' || command === 'L') {
      const x = Number(tokens[index++] ?? 0);
      const y = Number(tokens[index++] ?? 0);
      out.push(`${command} ${(ox + x * scale).toFixed(2)} ${(oy + y * scale).toFixed(2)}`);
      if (command === 'M') command = 'L';
      continue;
    }
    break;
  }
  return out.join(' ');
}

export function boqPages(document: PanelDocument, context: DrawingContext): DrawnPage[] {
  const lines = boqLines(document);
  const columns = [
    { title: 'שורה', width: 34 },
    { title: 'תיאור ציוד', width: 128 },
    { title: 'זרם', width: 40 },
    { title: 'קטבים', width: 42 },
    { title: 'אופיין', width: 42 },
    { title: 'ניתוק', width: 42 },
    { title: 'כמות', width: 38 },
    { title: 'סימונים', width: 168 },
  ];
  const rows = lines.map((line, index) => [
    String(index + 1),
    line.label,
    line.amps != null ? `${line.amps}A` : '-',
    `${line.poles}P`,
    line.curve ?? '-',
    line.kiloAmps != null ? `${line.kiloAmps}kA` : '-',
    String(line.quantity),
    line.tags.join(', ') || '-',
  ]);
  for (const note of enclosureNotes(document)) {
    rows.push([String(rows.length + 1), note.label, '-', '-', '-', '-', String(note.quantity), '-']);
  }
  return tablePages(document, context, 'כתב כמויות', columns, rows, 'אין אביזרים בכתב הכמויות.');
}

export function circuitPages(document: PanelDocument, context: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const columns = [
    { title: 'מעגל', width: 90 },
    { title: 'תיאור', width: 140 },
    { title: 'כבל', width: 90 },
    { title: 'אביזרים', width: 180 },
  ];
  const rows = board.circuits.map((circuit) => [
    circuit.name,
    circuit.description || '-',
    circuit.cable?.trim() || '-',
    board.devices.filter((device) => device.circuitId === circuit.id).map((device) => device.tag).join(', ') || '-',
  ]);
  return tablePages(document, context, 'טבלת מעגלים', columns, rows, 'אין מעגלים מוגדרים.');
}

export function labelPages(document: PanelDocument, context: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const columns = [
    { title: 'סימון', width: 70 },
    { title: 'טקסט', width: 360 },
  ];
  const rows = board.devices.map((device) => [device.tag, device.rating.description || '-']);
  return tablePages(document, context, 'שילוט', columns, rows, 'אין שילוט.');
}

function wrapCell(text: string, width: number, size: number): string[] {
  const limit = Math.max(8, Math.floor(width / (size * 0.72)));
  const source = text.trim() || '-';
  if ([...source].length <= limit) return [source];
  const lines: string[] = [];
  let rest = source;
  while (rest.length > 0) {
    if ([...rest].length <= limit) {
      lines.push(rest);
      break;
    }
    const window = [...rest].slice(0, limit).join('');
    const comma = window.lastIndexOf(', ');
    const space = window.lastIndexOf(' ');
    const cut = comma >= 6 ? comma : space >= 4 ? space : window.length;
    lines.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).replace(/^,\s*/, '').trim();
  }
  return lines;
}

function tablePages(
  document: PanelDocument,
  context: DrawingContext,
  title: string,
  columns: readonly { title: string; width: number }[],
  rows: readonly (readonly string[])[],
  empty: string,
): DrawnPage[] {
  if (rows.length === 0) return [blankPage(document, context, title, empty)];
  const size = 11;
  const lineH = 14;
  const bottom = A4H - 124;
  const prepared = rows.map((row) => {
    const cells = row.map((cell, index) => wrapCell(cell, columns[index]?.width ?? 40, size));
    return { cells, lines: Math.max(1, ...cells.map((cell) => cell.length)) };
  });
  const chunks: typeof prepared[] = [];
  let current: typeof prepared = [];
  let y = 70;
  for (const row of prepared) {
    const height = row.lines * lineH + 8;
    if (current.length > 0 && y + height > bottom) {
      chunks.push(current);
      current = [];
      y = 70;
    }
    current.push(row);
    y += height;
  }
  if (current.length > 0) chunks.push(current);
  return chunks.map((chunk, pageIndex) => {
    const marks: DrawMark[] = [...frame(A4W, A4H, metaOf(document, context, title, pageIndex + 1, chunks.length))];
    let y = 48;
    const right = A4W - 32;
    let cursor = right;
    for (const column of columns) {
      marks.push({ t: 'text', x: cursor, y, text: column.title, size: 12, anchor: 'end' });
      cursor -= column.width;
    }
    y += 6;
    marks.push({ t: 'line', x1: 28, y1: y, x2: right, y2: y, sw: 1.2 });
    for (const row of chunk) {
      y += lineH;
      for (let line = 0; line < row.lines; line += 1) {
        cursor = right;
        row.cells.forEach((cell, cellIndex) => {
          const text = cell[line];
          if (text) marks.push({ t: 'text', x: cursor, y, text, size, anchor: 'end' });
          cursor -= columns[cellIndex]?.width ?? 40;
        });
        y += line === row.lines - 1 ? 0 : lineH;
      }
      marks.push({ t: 'line', x1: 28, y1: y + 6, x2: right, y2: y + 6, sw: 0.4 });
      y += 8;
    }
    return { width: A4W, height: A4H, marks, hits: [] };
  });
}

export function previewPages(document: PanelDocument, context: DrawingContext): { front: DrawnPage[]; sld: DrawnPage[] } {
  return { front: frontPages(document, context), sld: singleLinePages(document, context) };
}
