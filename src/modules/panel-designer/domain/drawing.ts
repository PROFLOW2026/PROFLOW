import { catalogFields, familyName, familyOf, type DeviceFamily } from './catalog';
import { activeBoard, boqLines, draftFeedDocument, enclosureNotes, singleLine, supplyReach } from './document';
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
  const reach = supplyReach(document);
  const unfed = board.devices.filter((device) => !reach.has(device.id) && !hiddenFromUnfedGrid(document, device, reach));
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
  if (genericSymbolLabel(family)) return `generic-${family}`;
  return null;
}

/** A labeled generic mark. It is not an extracted manufacturer block and not a verified terminal. */
const GENERIC_SYMBOL: Partial<Record<DeviceFamily, string>> = {
  pushbutton: 'לחצן',
  estop: 'חירום',
  float: 'מצוף',
  photocell: 'אור',
  presence: 'נוכחות',
  delay: 'השהיה',
  overload: 'יתר',
  softstarter: 'רך',
  vfd: 'תדר',
  meter: 'מונה',
  ct: 'זרם',
  phasemonitor: 'פאזה',
  ats: 'החלפה',
  buzzer: 'זמזם',
};

export function genericSymbolLabel(family: DeviceFamily): string | null {
  return GENERIC_SYMBOL[family] ?? null;
}

const CONTROL_ACCESSORY = new Set<DeviceFamily>([
  'timer', 'selector', 'pushbutton', 'estop', 'indicator', 'float', 'photocell', 'presence', 'relay', 'delay', 'buzzer', 'step', 'overload', 'terminal',
]);

/** A control accessory of a circuit that already has a fed power device is not a second unfed power symbol. */
function hiddenFromUnfedGrid(document: PanelDocument, device: PanelDevice, reach: ReadonlySet<string>): boolean {
  if (!CONTROL_ACCESSORY.has(familyOf(device)) || !device.circuitId) return false;
  const board = activeBoard(document);
  return board.devices.some((item) => item.circuitId === device.circuitId && item.id !== device.id && reach.has(item.id) && !CONTROL_ACCESSORY.has(familyOf(item)));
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

function pushFamilyFace(marks: DrawMark[], family: DeviceFamily, width: number): void {
  const cx = width / 2;
  const label = genericSymbolLabel(family) ?? '';
  if (family === 'pushbutton') {
    marks.push({ t: 'circle', cx, cy: 70, r: 14, fill: PAPER, stroke: INK, sw: 1.5 });
    marks.push({ t: 'circle', cx, cy: 70, r: 5, fill: INK, stroke: INK, sw: 0.6 });
    return;
  }
  if (family === 'estop') {
    marks.push({ t: 'circle', cx, cy: 70, r: 16, fill: '#f3d2d2', stroke: INK, sw: 1.6 });
    marks.push({ t: 'rect', x: cx - 8, y: 62, w: 16, h: 16, fill: PAPER, stroke: INK, sw: 1.2 });
    return;
  }
  if (family === 'float') {
    marks.push({ t: 'circle', cx, cy: 78, r: 12, fill: PAPER, stroke: INK, sw: 1.4 });
    marks.push({ t: 'line', x1: cx, y1: 48, x2: cx, y2: 66, sw: 1.4 });
    marks.push({ t: 'line', x1: cx - 10, y1: 52, x2: cx + 10, y2: 52, sw: 1.2 });
    return;
  }
  if (family === 'photocell') {
    marks.push({ t: 'circle', cx, cy: 74, r: 10, fill: '#f2e7b0', stroke: INK, sw: 1.3 });
    marks.push({ t: 'line', x1: cx, y1: 54, x2: cx, y2: 60, sw: 1.1 });
    marks.push({ t: 'line', x1: cx - 14, y1: 62, x2: cx - 8, y2: 66, sw: 1.1 });
    marks.push({ t: 'line', x1: cx + 14, y1: 62, x2: cx + 8, y2: 66, sw: 1.1 });
    return;
  }
  if (family === 'presence') {
    marks.push({ t: 'circle', cx, cy: 58, r: 6, fill: PAPER, stroke: INK, sw: 1.2 });
    marks.push({ t: 'path', d: `M ${cx - 12} 92 Q ${cx} 70 ${cx + 12} 92`, sw: 1.3 });
    return;
  }
  if (family === 'buzzer') {
    marks.push({ t: 'circle', cx: cx - 4, cy: 72, r: 10, fill: PAPER, stroke: INK, sw: 1.3 });
    marks.push({ t: 'path', d: `M ${cx + 8} 64 Q ${cx + 16} 72 ${cx + 8} 80`, sw: 1.2 });
    return;
  }
  if (family === 'delay') {
    marks.push({ t: 'circle', cx, cy: 70, r: 16, fill: PAPER, stroke: INK, sw: 1.4 });
    marks.push({ t: 'line', x1: cx, y1: 70, x2: cx, y2: 58, sw: 1.2 });
    marks.push({ t: 'line', x1: cx, y1: 70, x2: cx + 8, y2: 76, sw: 1.2 });
    marks.push({ t: 'text', x: cx, y: 96, text: label, size: 9, anchor: 'middle' });
    return;
  }
  if (family === 'ats') {
    marks.push({ t: 'line', x1: cx - 16, y1: 60, x2: cx + 8, y2: 60, sw: 1.4 });
    marks.push({ t: 'line', x1: cx + 2, y1: 54, x2: cx + 12, y2: 60, sw: 1.3 });
    marks.push({ t: 'line', x1: cx + 2, y1: 66, x2: cx + 12, y2: 60, sw: 1.3 });
    marks.push({ t: 'line', x1: cx + 16, y1: 84, x2: cx - 8, y2: 84, sw: 1.4 });
    marks.push({ t: 'line', x1: cx - 2, y1: 78, x2: cx - 12, y2: 84, sw: 1.3 });
    marks.push({ t: 'line', x1: cx - 2, y1: 90, x2: cx - 12, y2: 84, sw: 1.3 });
    return;
  }
  marks.push({ t: 'rect', x: 12, y: 48, w: width - 24, h: 36, fill: PAPER, stroke: INK, sw: 1.3 });
  marks.push({ t: 'text', x: cx, y: 70, text: label, size: 11, anchor: 'middle' });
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
    if (pole > 0) marks.push({ t: 'line', x1: pole * 54, y1: 30, x2: pole * 54, y2: height - 30, sw: 0.6 });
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
  } else if (genericSymbolLabel(family)) {
    pushFamilyFace(marks, family, width);
  } else if (family === 'mcb') {
    for (let pole = 0; pole < poles; pole += 1) {
      const left = pole * 54;
      const windowX = left + 8;
      const windowW = 38;
      const cx = windowX + windowW / 2;
      marks.push({ t: 'rect', x: windowX, y: 44, w: windowW, h: 46, rx: 2, fill: '#ecece8', stroke: INK, sw: 0.9 });
      marks.push({ t: 'rect', x: cx - 6, y: 50, w: 12, h: 32, rx: 2, fill: '#1b1b1b', stroke: INK, sw: 1 });
      marks.push({ t: 'rect', x: cx - 4, y: 53, w: 8, h: 7, rx: 1, fill: '#f7f7f7' });
    }
    if (poles > 1) {
      const first = 27;
      const last = (poles - 1) * 54 + 27;
      marks.push({ t: 'rect', x: first - 7, y: 63, w: last - first + 14, h: 5, rx: 1, fill: '#1b1b1b', stroke: INK, sw: 0.6 });
    }
  } else {
    const leverX = family === 'main' ? 12 : 16;
    const leverW = family === 'main' ? width - 24 : Math.min(22, width - 28);
    marks.push({ t: 'rect', x: leverX, y: 44, w: leverW, h: 42, rx: 2, fill: '#1b1b1b', stroke: INK, sw: 1 });
    marks.push({ t: 'rect', x: leverX + 3, y: 48, w: Math.max(6, leverW - 6), h: 8, rx: 1, fill: '#f2f2f2' });
    if (family === 'rcd' || family === 'rcbo') {
      marks.push({ t: 'circle', cx: width - 16, cy: 62, r: 7, fill: PAPER, stroke: INK, sw: 1.2 });
      marks.push({ t: 'text', x: width - 16, y: 65, text: 'T', size: 9, anchor: 'middle' });
    }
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

export interface SheetMeta {
  companyName: string;
  projectName: string;
  boardName: string;
  drawingTitle: string;
  drawingNumber: string;
  revision: string;
  date: string;
  sheet: number;
  sheets: number;
  status?: string | null;
}

function filled(value: string | null | undefined): string {
  const text = value?.trim() ?? '';
  return text === '-' ? '' : text;
}

/** Title block shared by the plan sheets. Empty fields are omitted. A draft is one status word. */
export function sheetFrame(pageWidth: number, pageHeight: number, meta: SheetMeta): DrawMark[] {
  const top = pageHeight - 108;
  const right = pageWidth - 30;
  const marks: DrawMark[] = [
    { t: 'rect', x: 16, y: 16, w: pageWidth - 32, h: pageHeight - 32, fill: PAPER, stroke: INK, sw: 1.6 },
    { t: 'rect', x: 20, y: 20, w: pageWidth - 40, h: pageHeight - 40, fill: 'none', stroke: INK, sw: 0.6 },
    { t: 'line', x1: 20, y1: top, x2: pageWidth - 20, y2: top, sw: 1.1 },
    { t: 'line', x1: pageWidth * 0.46, y1: top, x2: pageWidth * 0.46, y2: pageHeight - 20, sw: 0.8 },
  ];
  const project = filled(meta.projectName);
  const rightLines = [filled(meta.companyName), project === 'ללא פרויקט' ? '' : project, filled(meta.boardName), filled(meta.drawingTitle)].filter(Boolean);
  rightLines.forEach((text, index) => {
    marks.push({ t: 'text', x: right, y: top + 22 + index * 16, text, size: index === 0 ? 15 : 12, anchor: 'end' });
  });
  const left: string[] = [];
  const number = filled(meta.drawingNumber);
  if (number) left.push(`מספר תוכנית ${number}`);
  if (filled(meta.date)) left.push(`תאריך ${filled(meta.date)}`);
  if (filled(meta.revision)) left.push(`גרסה ${filled(meta.revision)}`);
  left.push(`גיליון ${meta.sheet} מתוך ${meta.sheets}`);
  if (filled(meta.status)) left.push(filled(meta.status));
  left.forEach((text, index) => {
    marks.push({ t: 'text', x: pageWidth * 0.44, y: top + 22 + index * 16, text, size: 11, anchor: 'end' });
  });
  return marks.map((mark) => ({ ...mark, chrome: true }));
}

export function titledSheet(
  document: PanelDocument,
  context: DrawingContext | undefined,
  title: string,
  sheet: number,
  sheets: number,
  status: string | null,
  width: number,
  height: number,
): DrawMark[] {
  const board = activeBoard(document);
  return sheetFrame(width, height, {
    companyName: context?.companyName ?? '',
    projectName: document.projectName?.trim() ?? '',
    boardName: board.name,
    drawingTitle: title,
    drawingNumber: document.drawingNumber?.trim() ?? '',
    revision: document.revision?.trim() ?? '',
    date: context?.date ?? '',
    sheet,
    sheets,
    status,
  });
}

function metaOf(document: PanelDocument, context: DrawingContext, title: string, sheet: number, sheets: number, status?: string | null): SheetMeta {
  const board = activeBoard(document);
  const numbered = title.includes('חד') ? document.drawingNumberSld : title.includes('חזית') ? document.drawingNumberFront : document.drawingNumber;
  return {
    companyName: context.companyName,
    projectName: document.projectName?.trim() ?? '',
    boardName: board.name,
    drawingTitle: title,
    drawingNumber: numbered?.trim() || document.drawingNumber?.trim() || '',
    revision: document.revision?.trim() || '',
    date: context.date,
    sheet,
    sheets,
    status,
  };
}

interface PlacedNode {
  readonly id: string;
  readonly depth: number;
  readonly col: number;
  readonly kind: 'source' | 'device';
}

export function singleLinePages(document: PanelDocument, context: DrawingContext, draft = false): DrawnPage[] {
  if (!draft) {
    const reached = supplyReach(document);
    const boardNow = activeBoard(document);
    if (boardNow.devices.length > 0 && !boardNow.devices.some((device) => reached.has(device.id))) {
      const proposed = draftFeedDocument(document);
      if (proposed) return singleLinePages(proposed, context, true);
    }
  }
  const graph = singleLine(document);
  const board = activeBoard(document);
  if (board.devices.length === 0) {
    return [blankPage(document, context, 'סכמה חד־קווית', 'הלוח ריק. אין סכמה עד שמוסיפים אביזר.')];
  }
  const reach = supplyReach(document);
  const connected = new Set(board.devices.filter((device) => reach.has(device.id)).map((device) => device.id));
  const unfed = board.devices.filter((device) => !reach.has(device.id) && !hiddenFromUnfedGrid(document, device, reach));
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
  if (linkedIds.size > 0) chunks.push({ ids: linkedIds });
  if (alone.length > 0) chunks.push({ alone });
  const box = sheetBox(document);
  const planned = chunks.map((chunk) => ('alone' in chunk ? 1 : treePageCount(document, graph, chunk.ids, box.width)));
  const total = planned.reduce((sum, count) => sum + count, 0);
  const pages: DrawnPage[] = [];
  let sheet = 1;
  chunks.forEach((chunk, index) => {
    if ('alone' in chunk) {
      pages.push(unfedGrid(document, context, chunk.alone, box, sheet, total));
      sheet += 1;
      return;
    }
    const drawn = layoutTree(document, context, graph, chunk.ids, box, sheet, total, chunk.banner, draft);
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

const COLUMN_PITCH = 78;
const SHEET_MARGIN = 44;

function columnsPerSheet(width: number): number {
  return Math.max(1, Math.floor((width - SHEET_MARGIN * 2) / COLUMN_PITCH));
}

function deviceRank(document: PanelDocument, id: string): number {
  const board = activeBoard(document);
  const device = board.devices.find((item) => item.id === id);
  if (!device) return -1_000_000;
  const rail = board.rails.find((item) => item.id === device.railId);
  return (rail?.order ?? 0) * 10_000 + device.moduleIndex;
}

function powerChildren(graph: ReturnType<typeof singleLine>, allowed: ReadonlySet<string>, document: PanelDocument): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const edge of graph.edges) {
    if (edge.role !== 'power' || !allowed.has(edge.fromId) || !allowed.has(edge.toId)) continue;
    const list = children.get(edge.fromId) ?? [];
    list.push(edge.toId);
    children.set(edge.fromId, list);
  }
  for (const [id, list] of children) {
    children.set(id, [...list].sort((a, b) => deviceRank(document, a) - deviceRank(document, b) || a.localeCompare(b)));
  }
  return children;
}

function placeTree(document: PanelDocument, graph: ReturnType<typeof singleLine>, allowed: ReadonlySet<string>): PlacedNode[] {
  const children = powerChildren(graph, allowed, document);
  const col = new Map<string, number>();
  let cursor = 0;
  const walk = (id: string) => {
    const kids = children.get(id) ?? [];
    if (kids.length === 0) {
      col.set(id, cursor);
      cursor += 1;
      return;
    }
    kids.forEach(walk);
    const values = kids.map((kid) => col.get(kid) ?? 0);
    col.set(id, (Math.min(...values) + Math.max(...values)) / 2);
  };
  const roots = graph.nodes.filter((node) => {
    if (node.kind === 'source') return (children.get(node.id) ?? []).length > 0;
    if (!allowed.has(node.id)) return false;
    return !graph.edges.some((edge) => edge.role === 'power' && edge.toId === node.id && allowed.has(edge.fromId));
  });
  roots.forEach((node) => {
    if (!col.has(node.id)) walk(node.id);
  });
  return graph.nodes
    .filter((node) => col.has(node.id))
    .map((node) => ({ id: node.id, depth: node.depth, col: col.get(node.id) ?? 0, kind: node.kind }));
}

interface SheetFlow {
  readonly continuations: readonly { parentId: string; label: string; leafIds: readonly string[]; fromSheet: number }[];
  readonly outgoing: readonly { parentId: string; label: string; toSheet: number }[];
  readonly feedNotes: readonly string[];
}

interface PlannedSheet {
  readonly ids: ReadonlySet<string>;
  readonly flow: SheetFlow;
}

function powerParent(graph: ReturnType<typeof singleLine>, allowed: ReadonlySet<string>): Map<string, string> {
  const parent = new Map<string, string>();
  for (const edge of graph.edges) {
    if (edge.role !== 'power' || !allowed.has(edge.fromId) || !allowed.has(edge.toId)) continue;
    if (!parent.has(edge.toId)) parent.set(edge.toId, edge.fromId);
  }
  return parent;
}

function busLabel(document: PanelDocument, parentId: string, index: number): string {
  const board = activeBoard(document);
  const device = board.devices.find((item) => item.id === parentId);
  if (device?.tag.trim()) return device.tag.trim();
  const source = document.sources.find((item) => item.id === parentId);
  if (source?.name.trim()) return source.name.trim();
  return `פס ${index}`;
}

/**
 * A sheet break of the same bus is a continuation. A new parent is a new feed group
 * and draws only devices that were not already drawn.
 */
function planTreeSheets(
  document: PanelDocument,
  graph: ReturnType<typeof singleLine>,
  allowed: ReadonlySet<string>,
  width: number,
  sheetStart: number,
): PlannedSheet[] {
  const children = powerChildren(graph, allowed, document);
  const placed = placeTree(document, graph, allowed);
  if (placed.length === 0) return [];
  const leaves = placed.filter((node) => (children.get(node.id) ?? []).length === 0).sort((a, b) => a.col - b.col);
  if (leaves.length === 0) return [];
  const perPage = columnsPerSheet(width);
  const pageCount = Math.max(1, Math.ceil(Math.max(leaves.length, 1) / perPage));
  const parentOf = powerParent(graph, allowed);
  const labels = new Map<string, string>();
  let busIndex = 0;
  for (const leaf of leaves) {
    const parent = parentOf.get(leaf.id);
    if (!parent || labels.has(parent)) continue;
    busIndex += 1;
    labels.set(parent, busLabel(document, parent, busIndex));
  }
  const shown = new Map<string, number>();
  const plans: PlannedSheet[] = [];
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
    const slice = leaves.slice(pageIndex * perPage, (pageIndex + 1) * perPage);
    const ids = new Set(slice.map((node) => node.id));
    const parents: string[] = [];
    for (const node of slice) {
      const parent = parentOf.get(node.id);
      if (parent && !parents.includes(parent)) parents.push(parent);
    }
    const continuations: SheetFlow['continuations'][number][] = [];
    const outgoing: SheetFlow['outgoing'][number][] = [];
    const feedNotes: string[] = [];
    const sheet = sheetStart + pageIndex;
    for (const parent of parents) {
      const owned = leaves.filter((node) => parentOf.get(node.id) === parent);
      const firstPage = Math.floor(leaves.indexOf(owned[0]!) / perPage);
      const lastPage = Math.floor(leaves.indexOf(owned[owned.length - 1]!) / perPage);
      const label = labels.get(parent) ?? busLabel(document, parent, 1);
      const pageLeaves = slice.filter((node) => parentOf.get(node.id) === parent).map((node) => node.id);
      if (pageIndex === firstPage) {
        const chain: string[] = [];
        let cursor: string | undefined = parent;
        let feedFrom: number | undefined;
        while (cursor) {
          const earlier = shown.get(cursor);
          if (earlier != null) {
            feedFrom = earlier;
            break;
          }
          chain.push(cursor);
          cursor = parentOf.get(cursor);
        }
        for (const id of chain) ids.add(id);
        if (feedFrom != null) feedNotes.push(`הזנה מגיליון ${feedFrom}`);
      } else {
        const fromSheet = shown.get(parent) ?? sheetStart + firstPage;
        continuations.push({ parentId: parent, label, leafIds: pageLeaves, fromSheet });
      }
      if (pageIndex < lastPage) outgoing.push({ parentId: parent, label, toSheet: sheet + 1 });
    }
    for (const id of ids) if (!shown.has(id)) shown.set(id, sheet);
    plans.push({ ids, flow: { continuations, outgoing, feedNotes } });
  }
  return plans;
}

function treePageCount(document: PanelDocument, graph: ReturnType<typeof singleLine>, allowed: ReadonlySet<string>, width = 1191): number {
  return planTreeSheets(document, graph, allowed, width, 1).length;
}

function layoutTree(
  document: PanelDocument,
  context: DrawingContext,
  graph: ReturnType<typeof singleLine>,
  allowed: ReadonlySet<string>,
  box: { width: number; height: number },
  sheetStart: number,
  sheets: number,
  _banner?: string,
  draft = false,
): DrawnPage[] {
  const children = powerChildren(graph, allowed, document);
  const plans = planTreeSheets(document, graph, allowed, box.width, sheetStart);
  const pages: DrawnPage[] = [];
  plans.forEach((plan, pageIndex) => {
    const visible = placeTree(document, graph, plan.ids);
    if (visible.length === 0) return;
    pages.push(drawSldPage(document, context, visible, plan.ids, children, sheetStart + pageIndex, sheets, box, draft, plan.flow));
  });
  return pages;
}

function deviceCaption(family: DeviceFamily, device: PanelDevice): string {
  const text = device.rating.description ?? '';
  if (family === 'meter') {
    if (text.includes('רב')) return 'רב־מודד';
    if (text.includes('מתח')) return 'מד מתח';
    if (text.includes('זרם')) return 'מד זרם';
    return 'מונה';
  }
  if (family === 'ct') return 'שנאי זרם';
  if (family === 'terminal') {
    if (text.includes('קבוע')) return 'קבוע';
    if (text.includes('נשלט')) return 'נשלט';
    return 'מהדק';
  }
  return genericSymbolLabel(family) ?? familyName(family);
}

function drawIdentifiedSymbol(marks: DrawMark[], family: DeviceFamily, box: { x: number; y: number; w: number; h: number }, caption: string): void {
  const cx = box.x + box.w / 2;
  const cy = box.y + 12;
  marks.push({ t: 'rect', x: box.x, y: box.y, w: box.w, h: box.h, fill: PAPER, stroke: INK, sw: 1.1 });
  if (family === 'ct' || family === 'meter' || family === 'phasemonitor') {
    marks.push({ t: 'circle', cx, cy, r: 6, fill: PAPER, stroke: INK, sw: 1.1 });
  } else if (family === 'timer' || family === 'delay') {
    marks.push({ t: 'circle', cx, cy, r: 6, fill: PAPER, stroke: INK, sw: 1.1 });
    marks.push({ t: 'line', x1: cx, y1: cy, x2: cx, y2: cy - 4, sw: 0.9 });
  } else if (family === 'contactor' || family === 'relay' || family === 'step') {
    marks.push({ t: 'rect', x: cx - 6, y: cy - 4, w: 12, h: 7, fill: PAPER, stroke: INK, sw: 1 });
  } else if (family === 'terminal') {
    marks.push({ t: 'circle', cx, cy, r: 3.2, fill: INK, stroke: INK, sw: 0.6 });
  } else if (family === 'pushbutton' || family === 'estop') {
    marks.push({ t: 'circle', cx, cy, r: 5, fill: family === 'estop' ? '#f3d2d2' : PAPER, stroke: INK, sw: 1.1 });
  } else {
    marks.push({ t: 'line', x1: cx - 6, y1: cy, x2: cx + 6, y2: cy, sw: 1.1 });
  }
  marks.push({ t: 'text', x: cx, y: box.y + box.h - 4, text: caption, size: 7, anchor: 'middle' });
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
  sheet: number,
  sheets: number,
  box: { width: number; height: number } = { width: A3W, height: A3H },
  draft = false,
  flow: SheetFlow = { continuations: [], outgoing: [], feedNotes: [] },
): DrawnPage {
  const board = activeBoard(document);
  const graph = singleLine(document);
  const pageWidth = box.width;
  const pageHeight = box.height;
  const linkedDraft = board.links.some((link) => link.role === 'power' && link.draft === true && ids.has(link.toDeviceId) && (
    ids.has(link.fromId) || link.fromKind === 'source' || flow.continuations.some((item) => item.parentId === link.fromId)
  ));
  const dashed = (fromId: string, toId: string) => draft || board.links.some((link) => link.role === 'power' && link.draft === true && link.fromId === fromId && link.toDeviceId === toId);
  const symW = 28;
  const symH = 34;
  const minCol = Math.min(...nodes.map((node) => node.col));
  const rightEdge = pageWidth - SHEET_MARGIN;
  const axisX = (col: number) => rightEdge - (col - minCol) * COLUMN_PITCH;
  const depths = [...new Set(nodes.map((node) => node.depth))].sort((a, b) => a - b);
  const topY = new Map<string, number>();
  let cursor = flow.continuations.length > 0 ? 56 : 34;
  for (let index = 0; index < depths.length; index += 1) {
    const depth = depths[index]!;
    const at = nodes.filter((node) => node.depth === depth);
    for (const node of at) topY.set(node.id, cursor);
    const feedsLeaves = at.some((node) => (children.get(node.id) ?? []).some((id) => ids.has(id) && (children.get(id) ?? []).every((kid) => !ids.has(kid))));
    const sourceOnly = at.every((node) => node.kind === 'source');
    cursor += (sourceOnly ? 24 : symH) + (feedsLeaves ? 50 : 16);
  }
  const marks: DrawMark[] = [...sheetFrame(pageWidth, pageHeight, metaOf(document, context, 'סכמה חד־קווית', sheet, sheets, draft || linkedDraft ? 'טיוטה' : null))];
  const flowNotes = [
    ...flow.feedNotes,
    ...flow.continuations.map((item) => `המשך ${item.label} מגיליון ${item.fromSheet}`),
    ...flow.outgoing.map((item) => `המשך ${item.label} אל גיליון ${item.toSheet}`),
  ];
  flowNotes.forEach((text, index) => {
    marks.push({ t: 'text', x: pageWidth - 36, y: 30 + index * 11, text, size: 8, anchor: 'end' });
  });
  const hits: SheetHit[] = [];
  const anchor = new Map<string, { top: DrawPoint; bottom: DrawPoint }>();
  const sharedMarked = new Set<string>();
  for (const node of nodes) {
    const y = topY.get(node.id) ?? 34;
    const cx = axisX(node.col);
    const device = board.devices.find((item) => item.id === node.id);
    const labelNode = graph.nodes.find((item) => item.id === node.id);
    if (node.kind === 'source' || !device) {
      const source = document.sources.find((item) => item.id === node.id);
      const name = labelNode?.tag ?? source?.name ?? '';
      if (source?.cable?.trim()) marks.push({ t: 'text', x: cx + 8, y: y + 8, text: source.cable.trim(), size: 9, anchor: 'start' });
      marks.push({ t: 'text', x: cx - 8, y: y + 8, text: name, size: 10, anchor: 'end' });
      marks.push({ t: 'line', x1: cx, y1: y, x2: cx, y2: y + 16, sw: 1.6, dash: draft || linkedDraft });
      marks.push({ t: 'line', x1: cx - 14, y1: y + 16, x2: cx + 14, y2: y + 16, sw: 2.2 });
      hits.push({ id: node.id, x: cx - 16, y, w: 32, h: 22 });
      anchor.set(node.id, { top: { x: cx, y }, bottom: { x: cx, y: y + 16 } });
      continue;
    }
    const family = familyOf(device);
    const name = symbolNameFor(family, device.poles);
    const geom = name ? symbolGeometry(name) : null;
    const fracTop = geom?.terminals ? geom.terminals.top.x / 100 : 0.5;
    const fracBot = geom?.terminals ? geom.terminals.bottom.x / 100 : 0.5;
    const boxX = cx - ((fracTop + fracBot) / 2) * symW;
    const symbolBox = { x: boxX, y, w: symW, h: symH };
    const rawTopX = geom?.terminals ? boxX + fracTop * symW : cx;
    const rawBotX = geom?.terminals ? boxX + fracBot * symW : cx;
    const snap = Math.abs(rawTopX - cx) < 4 && Math.abs(rawBotX - cx) < 4;
    const top = {
      x: snap ? cx : rawTopX,
      y: geom?.terminals ? y + (geom.terminals.top.y / 100) * symH : y,
    };
    const bottom = {
      x: snap ? cx : rawBotX,
      y: geom?.terminals ? y + (geom.terminals.bottom.y / 100) * symH : y + symH,
    };
    const caption = deviceCaption(family, device);
    if (genericSymbolLabel(family) || family === 'terminal') {
      drawIdentifiedSymbol(marks, family, symbolBox, caption);
    } else if (!geom || !name) marks.push({ t: 'gap', x: symbolBox.x, y: symbolBox.y, w: symbolBox.w, h: symbolBox.h, text: family === 'rcbo' ? 'סמל RCBO חסר' : 'סמל חסר' });
    else {
      marks.push({ t: 'symbol', name, x: symbolBox.x, y: symbolBox.y, w: symbolBox.w, h: symbolBox.h });
      if (family === 'contactor' || family === 'relay' || family === 'step' || family === 'timer') {
        marks.push({ t: 'text', x: symbolBox.x + symbolBox.w / 2, y: symbolBox.y + symbolBox.h - 1, text: caption, size: 6, anchor: 'middle' });
      }
    }
    anchor.set(node.id, { top, bottom });
    const circuit = board.circuits.find((item) => item.id === device.circuitId);
    const leaf = (children.get(node.id) ?? []).filter((id) => ids.has(id)).length === 0;
    const rating = deviceRatingText(device);
    const named = family === 'mcb' || family === 'main' || family === 'rcd' || family === 'rcbo' ? '' : deviceCaption(family, device);
    const head = [named, `${device.poles}P`, device.tag, rating].filter(Boolean).join(' ');
    const side = [head];
    if (document.showBreaking && device.rating.kiloAmps != null) side.push(`${device.rating.kiloAmps}kA`);
    if (!leaf) {
      const labelX = symbolBox.x - 6;
      side.forEach((line, lineIndex) => {
        marks.push({ t: 'text', x: labelX, y: symbolBox.y + 12 + lineIndex * 11, text: line, size: 8, anchor: 'end' });
      });
    } else {
      const endY = bottom.y + 20;
      const ownDraft = board.links.some((link) => link.role === 'power' && link.draft === true && link.toDeviceId === node.id);
      marks.push({ t: 'line', x1: bottom.x, y1: bottom.y, x2: bottom.x, y2: endY, sw: 1.15, dash: draft || ownDraft });
      marks.push({ t: 'line', x1: bottom.x - 5, y1: endY, x2: bottom.x + 5, y2: endY, sw: 1.3 });
      marks.push({ t: 'circle', cx: bottom.x, cy: endY, r: 1.6, fill: INK, stroke: INK, sw: 0.4 });
      const lines: string[] = [];
      if (document.showCircuitIndex !== false && circuit) {
        const number = circuit.circuitNumber?.trim();
        const index = board.circuits.findIndex((item) => item.id === circuit.id);
        lines.push(number || (index >= 0 ? String(index + 1) : ''));
      }
      if (named) lines.push(named);
      lines.push(`${device.poles}P`, device.tag, rating);
      if (document.showBreaking && device.rating.kiloAmps != null) lines.push(`${device.rating.kiloAmps}kA`);
      if (document.showCircuitLabels !== false && circuit?.name?.trim()) lines.push(circuit.name.trim());
      if (document.showCircuitLabels !== false && circuit?.description?.trim() && circuit.description.trim() !== circuit.name?.trim()) lines.push(circuit.description.trim());
      if (circuit?.cable?.trim()) lines.push(circuit.cable.trim());
      if (document.showPhases && circuit?.phase) lines.push(phaseText(circuit.phase));
      if (circuit && (board.sheets ?? []).some((item) => item.circuitId === circuit.id)) lines.push('פיקוד');
      if (circuit && !sharedMarked.has(circuit.id)) {
        const external = board.links.find((link) => link.role === 'control' && link.draft === true
          && board.devices.some((item) => item.id === link.toDeviceId && item.circuitId === circuit.id)
          && board.devices.some((item) => item.id === link.fromId && item.circuitId !== circuit.id));
        const source = external ? board.devices.find((item) => item.id === external.fromId) : undefined;
        if (source?.tag) {
          lines.push(source.tag);
          sharedMarked.add(circuit.id);
        }
      }
      lines.filter(Boolean).forEach((line, lineIndex) => {
        marks.push({ t: 'text', x: cx, y: endY + 12 + lineIndex * 10, text: line, size: 8, anchor: 'middle' });
      });
    }
    hits.push({ id: node.id, x: symbolBox.x, y: symbolBox.y, w: symbolBox.w, h: symbolBox.h });
  }
  const hasMain = board.devices.some((device) => ids.has(device.id) && familyOf(device) === 'main');
  const sourceNode = nodes.find((node) => node.kind === 'source');
  if (sourceNode && !hasMain) {
    const from = anchor.get(sourceNode.id);
    if (from) marks.push({ t: 'text', x: from.bottom.x + 18, y: from.bottom.y, text: 'אין מפסק ראשי', size: 9, anchor: 'start' });
  }
  const busDrawn = new Set<string>();
  for (const edge of graph.edges) {
    if (edge.role !== 'power' || !ids.has(edge.fromId) || !ids.has(edge.toId)) continue;
    const from = anchor.get(edge.fromId);
    const to = anchor.get(edge.toId);
    if (!from || !to) continue;
    const kids = (children.get(edge.fromId) ?? []).filter((id) => ids.has(id) && anchor.has(id));
    const distributes = (children.get(edge.fromId) ?? []).length > 1 || flow.outgoing.some((item) => item.parentId === edge.fromId);
    if (distributes && kids.length > 0) {
      if (!busDrawn.has(edge.fromId)) {
        const xs = kids.map((id) => anchor.get(id)!.top.x);
        const yBus = from.bottom.y + 12;
        const left = Math.min(...xs, from.bottom.x) - 28;
        const right = Math.max(...xs, from.bottom.x) + 28;
        const dropDash = kids.some((id) => dashed(edge.fromId, id));
        marks.push({ t: 'line', x1: from.bottom.x, y1: from.bottom.y, x2: from.bottom.x, y2: yBus, sw: 1.8, dash: dropDash });
        marks.push({ t: 'circle', cx: from.bottom.x, cy: yBus, r: 2.2, fill: INK, stroke: INK, sw: 0.6 });
        marks.push({ t: 'line', x1: left, y1: yBus, x2: right, y2: yBus, sw: 2.4, dash: dropDash });
        const bars = [
          board.busbars.some((bar) => bar.name === 'פס אפס') ? 'פס אפס' : null,
          board.busbars.some((bar) => bar.name === 'פס הארקה') ? 'פס הארקה' : null,
        ].filter(Boolean);
        marks.push({ t: 'text', x: right, y: yBus - 4, text: bars.length > 0 ? `פס חלוקה · ${bars.join(' · ')}` : 'פס חלוקה', size: 8, anchor: 'end' });
        busDrawn.add(edge.fromId);
      }
      const yBus = from.bottom.y + 12;
      marks.push({ t: 'circle', cx: to.top.x, cy: yBus, r: 2.1, fill: INK, stroke: INK, sw: 0.5 });
      marks.push({ t: 'line', x1: to.top.x, y1: yBus, x2: to.top.x, y2: to.top.y, sw: 1.15, dash: dashed(edge.fromId, edge.toId) });
    } else if (Math.abs(from.bottom.x - to.top.x) < 1.5) {
      marks.push({ t: 'line', x1: from.bottom.x, y1: from.bottom.y, x2: to.top.x, y2: to.top.y, sw: 1.35, dash: dashed(edge.fromId, edge.toId) });
    } else {
      const yMid = from.bottom.y + Math.max(6, (to.top.y - from.bottom.y) * 0.45);
      const edgeDash = dashed(edge.fromId, edge.toId);
      marks.push({ t: 'line', x1: from.bottom.x, y1: from.bottom.y, x2: from.bottom.x, y2: yMid, sw: 1.35, dash: edgeDash });
      marks.push({ t: 'line', x1: from.bottom.x, y1: yMid, x2: to.top.x, y2: yMid, sw: 1.35, dash: edgeDash });
      marks.push({ t: 'line', x1: to.top.x, y1: yMid, x2: to.top.x, y2: to.top.y, sw: 1.35, dash: edgeDash });
    }
  }
  for (const item of flow.continuations) {
    if (ids.has(item.parentId)) continue;
    const leaves = item.leafIds.filter((id) => anchor.has(id));
    if (leaves.length === 0) continue;
    const points = leaves.map((id) => ({ id, top: anchor.get(id)!.top }));
    const yBus = Math.min(...points.map((point) => point.top.y)) - 16;
    const left = Math.min(...points.map((point) => point.top.x)) - 28;
    const right = Math.max(...points.map((point) => point.top.x)) + 28;
    const busDash = draft || points.some((point) => dashed(item.parentId, point.id));
    marks.push({ t: 'line', x1: left, y1: yBus, x2: right, y2: yBus, sw: 2.4, dash: busDash });
    marks.push({ t: 'text', x: right, y: yBus - 4, text: `פס ${item.label}`, size: 8, anchor: 'end' });
    for (const point of points) {
      const dropDash = dashed(item.parentId, point.id);
      marks.push({ t: 'circle', cx: point.top.x, cy: yBus, r: 2.1, fill: INK, stroke: INK, sw: 0.5 });
      marks.push({ t: 'line', x1: point.top.x, y1: yBus, x2: point.top.x, y2: point.top.y, sw: 1.15, dash: dropDash });
    }
  }
  const fedBoards = document.boards.filter((item) => item.fedFromBoardId === board.id);
  const host = nodes.find((node) => {
    const device = board.devices.find((item) => item.id === node.id);
    return device != null && familyOf(device) === 'main';
  }) ?? sourceNode;
  const hostPoint = host ? anchor.get(host.id) : undefined;
  fedBoards.forEach((child, index) => {
    const text = `הזנה אל ${child.name}`;
    if (!hostPoint) return;
    const y = hostPoint.bottom.y + 8 + index * 12;
    marks.push({ t: 'line', x1: hostPoint.bottom.x, y1: hostPoint.bottom.y, x2: hostPoint.bottom.x + 18, y2: y, sw: 1.1, dash: draft });
    marks.push({ t: 'text', x: hostPoint.bottom.x + 22, y, text, size: 9, anchor: 'start' });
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
  const marks: DrawMark[] = [...sheetFrame(box.width, box.height, metaOf(document, context, 'אביזרים ללא הזנה', sheet, sheets))];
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
    if (genericSymbolLabel(family) || family === 'terminal') {
      drawIdentifiedSymbol(marks, family, sym, deviceCaption(family, device));
    } else if (!geom || !name) marks.push({ t: 'gap', x: sym.x, y: sym.y, w: sym.w, h: sym.h, text: 'סמל חסר' });
    else {
      marks.push({ t: 'symbol', name, x: sym.x, y: sym.y, w: sym.w, h: sym.h });
      if (family === 'contactor' || family === 'relay' || family === 'step' || family === 'timer') {
        marks.push({ t: 'text', x: sym.x + sym.w / 2, y: sym.y + sym.h - 1, text: deviceCaption(family, device), size: 6, anchor: 'middle' });
      }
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
      ...sheetFrame(title === 'כתב כמויות' || title === 'טבלת מעגלים' || title === 'שילוט' ? A4W : A3W, A4H, metaOf(document, context, title, 1, 1)),
      { t: 'text', x: (title.startsWith('כתב') ? A4W : A3W) - 40, y: 80, text: message, size: 14, anchor: 'end' },
    ],
    hits: [],
  };
}

/** Rail segments that stay visible in the gaps between device bodies. */
export function openRuns(start: number, end: number, blocked: readonly (readonly [number, number])[]): Array<[number, number]> {
  const cuts = blocked
    .map(([a, b]) => [Math.max(start, Math.min(a, b)), Math.min(end, Math.max(a, b))] as [number, number])
    .filter(([a, b]) => b - a > 0.5)
    .sort((a, b) => a[0] - b[0]);
  const runs: Array<[number, number]> = [];
  let cursor = start;
  for (const [a, b] of cuts) {
    if (a > cursor + 1.5) runs.push([cursor, a]);
    cursor = Math.max(cursor, b);
  }
  if (end > cursor + 1.5) runs.push([cursor, end]);
  return runs;
}

export function frontPages(document: PanelDocument, context: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const box = sheetBox(document);
  const rails = [...board.rails].sort((a, b) => a.order - b.order);
  if (rails.length === 0) {
    const marks: DrawMark[] = [...sheetFrame(box.width, box.height, metaOf(document, context, 'חזית לוח', 1, 1))];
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
  return chunks.map((slice, pageIndex) => {
  const marks: DrawMark[] = [...sheetFrame(box.width, box.height, metaOf(document, context, 'חזית לוח', pageIndex + 1, chunks.length))];
  const cabinetH = slice.length * (railH + gap) + 24;
  marks.push({ t: 'rect', x: left, y: top, w: cabinetW, h: cabinetH, fill: '#ecece8', stroke: INK, sw: 1.8 });
  const hits: SheetHit[] = [];
  slice.forEach((rail, railIndex) => {
    const railX = left + 14;
    const railY = top + 14 + railIndex * (railH + gap);
    marks.push({ t: 'rect', x: railX, y: railY, w: rail.modules * moduleW, h: railH, fill: '#f7f7f4', stroke: INK, sw: 1 });
    const railDevices = board.devices.filter((item) => item.railId === rail.id && item.layout?.host !== 'plate');
    const blocked = railDevices.map((device) => {
      const slotW = device.widthModules * moduleW - 3;
      const slotX = railX + (rail.modules - device.moduleIndex - device.widthModules) * moduleW + 1.5;
      return [slotX, slotX + slotW] as const;
    });
    for (const [from, to] of openRuns(railX + 6, railX + rail.modules * moduleW - 6, blocked)) {
      marks.push({ t: 'line', x1: from, y1: railY + railH / 2 - 2, x2: to, y2: railY + railH / 2 - 2, sw: 1.4 });
      marks.push({ t: 'line', x1: from, y1: railY + railH / 2 + 2, x2: to, y2: railY + railH / 2 + 2, sw: 1.4 });
    }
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
    { title: 'תיאור', width: 320 },
    { title: 'כבל', width: 90 },
    { title: 'אביזרים', width: 180 },
  ];
  const rows = board.circuits.map((circuit) => [
    circuit.circuitNumber?.trim() || circuit.name,
    circuit.description || '-',
    circuit.cable?.trim() || '-',
    board.devices.filter((device) => device.circuitId === circuit.id).map((device) => device.tag).join(', ') || '-',
  ]);
  return tablePages(document, context, 'טבלת מעגלים', columns, rows, 'אין מעגלים מוגדרים.');
}

/** Vector table of lines and text. Callers pass the rows. This is not an AutoCAD TABLE entity. */
export function renderTablePages(
  document: PanelDocument,
  context: DrawingContext,
  title: string,
  columns: readonly { title: string; width: number }[],
  rows: readonly (readonly string[])[],
  empty: string,
): DrawnPage[] {
  return tablePages(document, context, title, columns, rows, empty);
}

export function labelPages(document: PanelDocument, context: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const columns = [
    { title: 'סימון', width: 70 },
    { title: 'טקסט', width: 360 },
  ];
  const rows = board.devices.map((device) => {
    const circuit = board.circuits.find((item) => item.id === device.circuitId);
    const number = circuit?.circuitNumber?.trim();
    return [device.tag, [number, device.rating.description || '-'].filter(Boolean).join(' ')];
  });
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
    const marks: DrawMark[] = [...sheetFrame(A4W, A4H, metaOf(document, context, title, pageIndex + 1, chunks.length))];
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
