import { activeBoard } from './document';
import { openRuns, titledSheet, type DrawingContext, type DrawMark, type DrawnPage } from './drawing';
import { axisBox } from './layout';
import { lineupAssemblyPages } from './physical-draw';
import { fieldFrames, sectionIsPhysical } from './physical';
import type { BoardEnvelope, DoorDevice, PanelDocument } from './types';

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

export function customEnvelope(input: { widthMm: number; heightMm: number; depthMm: number; ductMm?: number; plateInsetMm?: number }): BoardEnvelope | null {
  if (![input.widthMm, input.heightMm, input.depthMm].every((value) => Number.isFinite(value) && value > 0)) return null;
  return {
    presetId: 'custom',
    widthMm: input.widthMm,
    heightMm: input.heightMm,
    depthMm: input.depthMm,
    estimated: true,
    ductMm: Number.isFinite(input.ductMm) && (input.ductMm ?? 0) > 0 ? input.ductMm : 40,
    plateInsetMm: Number.isFinite(input.plateInsetMm) && (input.plateInsetMm ?? 0) > 0 ? input.plateInsetMm : 20,
    doorDevices: [],
  };
}

export function addDoorDevice(envelope: BoardEnvelope, label: string): BoardEnvelope {
  const device: DoorDevice = {
    id: `door-${(envelope.doorDevices?.length ?? 0) + 1}`,
    label: label.trim() || 'אביזר דלת',
    xMm: 40,
    yMm: 40 + (envelope.doorDevices?.length ?? 0) * 70,
    wMm: 50,
    hMm: 50,
    estimated: true,
  };
  return { ...envelope, doorDevices: [...(envelope.doorDevices ?? []), device] };
}

export function moveDoorDevice(envelope: BoardEnvelope, id: string, xMm: number, yMm: number): BoardEnvelope {
  return {
    ...envelope,
    doorDevices: (envelope.doorDevices ?? []).map((device) => device.id === id ? { ...device, xMm, yMm, estimated: true } : device),
  };
}

export function doorDevicesOverlap(envelope: BoardEnvelope): boolean {
  const devices = envelope.doorDevices ?? [];
  for (let i = 0; i < devices.length; i += 1) {
    for (let j = i + 1; j < devices.length; j += 1) {
      const a = devices[i]!;
      const b = devices[j]!;
      if (rectanglesOverlap({ x: a.xMm, y: a.yMm, w: a.wMm, h: a.hMm }, { x: b.xMm, y: b.yMm, w: b.wMm, h: b.hMm })) return true;
    }
  }
  return false;
}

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

/** Estimated assembly sheets. Every rail is drawn; a tall cabinet continues on the next sheet. */
export function assemblyPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const lineup = lineupAssemblyPages(document, context);
  if (lineup.length > 0) return lineup;
  const board = activeBoard(document);
  const envelope = board.envelope;
  if (!envelope) return [];
  const width = 1191;
  const height = 842;
  const ductMm = envelope.ductMm ?? 40;
  const plate = envelope.plateInsetMm ?? 20;
  const margin = 70;
  const scale = (width - margin * 2) / envelope.widthMm;
  const bodyH = Math.min(envelope.heightMm * scale, height - 200);
  const originX = margin;
  const originY = 100;
  const pitch = 28;
  const usable = Math.max(pitch, bodyH - 48);
  const perPage = Math.max(1, Math.floor(usable / pitch));
  const sectionOrder = new Map(board.sections.map((section) => [section.id, section.order]));
  const rails = [...board.rails].sort((a, b) => (sectionOrder.get(a.sectionId) ?? 0) - (sectionOrder.get(b.sectionId) ?? 0) || a.order - b.order);
  const chunks: typeof rails[] = [];
  for (let index = 0; index < Math.max(rails.length, 1); index += perPage) chunks.push(rails.slice(index, index + perPage));
  return chunks.map((slice, pageIndex) => {
    const marks: DrawMark[] = [
      ...titledSheet(document, context, 'שרטוט הרכבה', pageIndex + 1, chunks.length, null, width, height),
      { t: 'rect', x: originX, y: originY, w: envelope.widthMm * scale, h: bodyH, stroke: '#111111', sw: 1.4 },
      { t: 'rect', x: originX + ductMm * scale, y: originY + ductMm * scale, w: Math.max(8, (envelope.widthMm - ductMm * 2) * scale), h: Math.max(20, bodyH - ductMm * 2 * scale), stroke: '#111111', sw: 0.8, dash: true },
      { t: 'rect', x: originX + plate * scale, y: originY + plate * scale, w: Math.max(8, (envelope.widthMm - plate * 2) * scale), h: Math.max(12, bodyH - plate * 2 * scale), stroke: '#111111', sw: 0.6, dash: true },
    ];
    if (pageIndex === chunks.length - 1 && board.busbars.length > 0) {
      marks.push({ t: 'text', x: originX + 8, y: originY + bodyH - 8, text: board.busbars.map((bar) => bar.name).join(', '), size: 10, anchor: 'start' });
    }
    slice.forEach((rail, index) => {
      const y = originY + 36 + index * pitch;
      const railX = originX + ductMm * scale;
      const sectionName = board.sections.find((section) => section.id === rail.sectionId)?.name ?? '';
      marks.push({ t: 'text', x: railX - 4, y: y + 3, text: `${sectionName} ${rail.order + 1}`, size: 8, anchor: 'end' });
      const railW = modulePitchMm(rail.modules) * scale;
      const bodies = board.devices.filter((item) => item.railId === rail.id && item.layout?.host !== 'plate').map((device) => {
        const x = railX + modulePitchMm(device.moduleIndex) * scale;
        const w = Math.max(8, modulePitchMm(device.widthModules) * scale);
        return { device, x, w };
      });
      for (const [from, to] of openRuns(railX, railX + railW, bodies.map((body) => [body.x, body.x + body.w] as const))) {
        marks.push({ t: 'line', x1: from, y1: y, x2: to, y2: y, sw: 2 });
      }
      for (const body of bodies) {
        marks.push({ t: 'rect', x: body.x, y: y - 8, w: body.w, h: 16, stroke: '#111111', sw: 1 });
        marks.push({ t: 'text', x: body.x + body.w - 2, y: y - 10, text: body.device.tag, size: 8, anchor: 'end' });
      }
    });
    return { width, height, marks, hits: [] };
  });
}

export function assemblyPage(document: PanelDocument): DrawnPage | null {
  return assemblyPages(document)[0] ?? null;
}

/** Door sheet. Positions are estimated millimetres typed by the user. */
export function doorPage(document: PanelDocument, context?: DrawingContext): DrawnPage | null {
  const board = activeBoard(document);
  const envelope = board.envelope;
  if (!envelope || (envelope.doorDevices ?? []).length === 0) return null;
  const width = 1191;
  const height = 842;
  const scale = Math.min((width - 140) / envelope.widthMm, (height - 180) / envelope.heightMm);
  const originX = 70;
  const originY = 100;
  const marks: DrawMark[] = [
    ...titledSheet(document, context, 'דלת הלוח', 1, 1, null, width, height),
    { t: 'rect', x: originX, y: originY, w: envelope.widthMm * scale, h: envelope.heightMm * scale, stroke: '#111111', sw: 1.4 },
  ];
  for (const device of envelope.doorDevices ?? []) {
    marks.push({ t: 'rect', x: originX + device.xMm * scale, y: originY + device.yMm * scale, w: device.wMm * scale, h: device.hMm * scale, stroke: '#111111', sw: 1.1 });
    marks.push({ t: 'text', x: originX + (device.xMm + device.wMm) * scale + 6, y: originY + device.yMm * scale + 14, text: device.label, size: 9, anchor: 'start' });
  }
  return { width, height, marks, hits: [] };
}

/** Mounting plate in millimetres. Overlap text is a geometry check, not a standard. */
export function platePage(document: PanelDocument, context?: DrawingContext): DrawnPage | null {
  const board = activeBoard(document);
  const frames = fieldFrames(board);
  const boxes = [
    ...board.devices.flatMap((device) => {
      if (!device.layout) return [];
      const box = axisBox(device.layout);
      const section = board.sections.find((item) => item.id === device.sectionId);
      const frame = section && sectionIsPhysical(section) ? frames.find((item) => item.sectionId === section.id) : undefined;
      return [{ ...box, x: box.x + (frame?.xMm ?? 0), y: box.y + (frame?.yMm ?? 0), label: device.tag }];
    }),
    ...(board.industrial?.ducts ?? []).map((duct) => ({ x: duct.xMm, y: duct.yMm, w: duct.wMm, h: duct.hMm, label: 'תעלה' })),
    ...board.busbars.flatMap((bar) => (bar.xMm == null || bar.yMm == null || bar.wMm == null || bar.hMm == null
      ? []
      : [{ x: bar.xMm, y: bar.yMm, w: bar.wMm, h: bar.hMm, label: bar.name }])),
  ];
  if (boxes.length === 0) return null;
  const width = 1191;
  const height = 842;
  const envelope = board.envelope;
  const spanW = board.lineup?.widthMm ?? envelope?.widthMm ?? Math.max(400, ...boxes.map((box) => box.x + box.w), 400);
  const spanH = board.lineup?.heightMm ?? envelope?.heightMm ?? Math.max(400, ...boxes.map((box) => box.y + box.h), 400);
  const scale = Math.min((width - 140) / spanW, (height - 180) / spanH);
  const originX = 70;
  const originY = 110;
  const marks: DrawMark[] = [
    ...titledSheet(document, context, 'פלטת הרכבה', 1, 1, null, width, height),
    { t: 'rect', x: originX, y: originY, w: spanW * scale, h: spanH * scale, stroke: '#111111', sw: 1.2 },
  ];
  for (const box of boxes) {
    marks.push({ t: 'rect', x: originX + box.x * scale, y: originY + box.y * scale, w: Math.max(4, box.w * scale), h: Math.max(4, box.h * scale), stroke: '#111111', sw: 1, dash: true });
    marks.push({ t: 'text', x: originX + (box.x + box.w) * scale + 6, y: originY + box.y * scale + 12, text: box.label, size: 9, anchor: 'start' });
  }
  return { width, height, marks, hits: [] };
}
