import { activeBoard } from './document';
import type { DrawMark, DrawnPage } from './drawing';
import type { BoardEnvelope, PanelDocument } from './types';

/** Modular pitch from IEC 60715. Cabinet depth and body depth are not taken from it. */
export const DIN_MODULE_MM = 18;
export const DIN_PITCH_NOTE = 'פסיעת מודול 18 מ״מ לפי IEC 60715. מידת הארון ועומק הגוף אינם מהתקן הזה.';

export interface EstimatedEnvelope {
  readonly presetId: string;
  readonly label: string;
  readonly widthMm: number;
  readonly heightMm: number;
  readonly depthMm: number;
  readonly estimated: true;
  readonly note: string;
}

export const ESTIMATED_ENVELOPES: readonly EstimatedEnvelope[] = [
  {
    presetId: 'wall-600',
    label: 'ארון קיר 600 על 800 על 250',
    widthMm: 600,
    heightMm: 800,
    depthMm: 250,
    estimated: true,
    note: 'מידה לתיאור בלבד. אין דגם יצרן ואין שרטוט ארון.',
  },
  {
    presetId: 'floor-800',
    label: 'ארון רצפתי 800 על 2000 על 400',
    widthMm: 800,
    heightMm: 2000,
    depthMm: 400,
    estimated: true,
    note: 'מידה לתיאור בלבד. אין דגם יצרן ואין שרטוט ארון.',
  },
];

export function envelopeById(presetId: string | null): BoardEnvelope | null {
  const found = ESTIMATED_ENVELOPES.find((item) => item.presetId === presetId);
  if (!found) return null;
  return {
    presetId: found.presetId,
    widthMm: found.widthMm,
    heightMm: found.heightMm,
    depthMm: found.depthMm,
    estimated: true,
  };
}

export interface MillimeterRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export function rectanglesOverlap(a: MillimeterRect, b: MillimeterRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

export function modulePitchMm(modules: number): number {
  if (!Number.isFinite(modules) || modules < 0) return 0;
  return modules * DIN_MODULE_MM;
}

export interface RailFit {
  readonly usedMm: number;
  readonly freeMm: number;
  readonly fits: boolean;
  readonly estimated: true;
  readonly note: string;
}

/** Ducts are caller-supplied millimetres. A fit against an estimated cabinet stays estimated. */
export function railFits(envelope: BoardEnvelope, modules: number, ductMmEachSide: number): RailFit {
  const ducts = Number.isFinite(ductMmEachSide) && ductMmEachSide > 0 ? ductMmEachSide : 0;
  const usedMm = modulePitchMm(modules) + ducts * 2;
  const freeMm = envelope.widthMm - usedMm;
  return {
    usedMm,
    freeMm,
    fits: freeMm >= 0,
    estimated: true,
    note: `${DIN_PITCH_NOTE} ${ESTIMATED_ENVELOPES.find((item) => item.presetId === envelope.presetId)?.note ?? 'מידת הארון משוערת.'}`,
  };
}

/** Estimated assembly sheet. Door devices are omitted because none were supplied. */
export function assemblyPage(document: PanelDocument): DrawnPage | null {
  const board = activeBoard(document);
  const envelope = board.envelope;
  if (!envelope) return null;
  const width = 1191;
  const height = 842;
  const ductMm = 40;
  const margin = 70;
  const scale = (width - margin * 2) / envelope.widthMm;
  const bodyH = Math.min(envelope.heightMm * scale, height - 200);
  const originX = margin;
  const originY = 100;
  const marks: DrawMark[] = [
    { t: 'rect', x: 16, y: 16, w: width - 32, h: height - 32, stroke: '#111111', sw: 1.2, chrome: true },
    { t: 'text', x: width - 36, y: 40, text: 'שרטוט הרכבה · מידות משוערות · לא אומת', size: 16, anchor: 'end', chrome: true },
    { t: 'text', x: width - 36, y: 62, text: DIN_PITCH_NOTE, size: 10, anchor: 'end', chrome: true },
    { t: 'text', x: width - 36, y: 80, text: 'אין אביזרי דלת. לא הומצא מיקום לדלת.', size: 11, anchor: 'end', chrome: true },
    { t: 'rect', x: originX, y: originY, w: envelope.widthMm * scale, h: bodyH, stroke: '#111111', sw: 1.4 },
    { t: 'rect', x: originX + ductMm * scale, y: originY + ductMm * scale, w: (envelope.widthMm - ductMm * 2) * scale, h: Math.max(20, bodyH - ductMm * 2 * scale), stroke: '#111111', sw: 0.8, dash: true },
  ];
  board.rails.forEach((rail, index) => {
    const y = originY + 36 + index * 48;
    if (y > originY + bodyH - 16) return;
    const railX = originX + ductMm * scale;
    const railW = modulePitchMm(rail.modules) * scale;
    marks.push({ t: 'line', x1: railX, y1: y, x2: railX + railW, y2: y, sw: 2 });
    for (const device of board.devices.filter((item) => item.railId === rail.id)) {
      const x = railX + modulePitchMm(device.moduleIndex) * scale;
      const w = Math.max(8, modulePitchMm(device.widthModules) * scale);
      marks.push({ t: 'rect', x, y: y - 16, w, h: 32, stroke: '#111111', sw: 1 });
      marks.push({ t: 'text', x: x + w - 2, y: y + 2, text: device.tag, size: 9, anchor: 'end' });
    }
  });
  return { width, height, marks, hits: [] };
}
