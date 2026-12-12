import { activeBoard, newId, structuralIssues, type CommandResult } from './document';
import type { DeviceLayout, PanelBoard, PanelDevice, PanelDocument, QuarterTurn, WiringDuct } from './types';

export interface MillimetreBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly label: string;
}

export interface GeometryReport {
  readonly standardsCheck: false;
  readonly overlaps: readonly string[];
  readonly outside: readonly string[];
  readonly summary: string;
}

const NOTICE = 'בדיקת חפיפה גיאומטרית. זו אינה התאמה לתקן.';

export function occupiesDin(device: Pick<PanelDevice, 'layout'>): boolean {
  const host = device.layout?.host;
  return host !== 'plate' && host !== 'door';
}

export function axisBox(box: { xMm: number; yMm: number; wMm: number; hMm: number; rotation?: QuarterTurn }): { x: number; y: number; w: number; h: number } {
  const quarter = box.rotation ?? 0;
  const swapped = quarter === 90 || quarter === 270;
  const w = swapped ? box.hMm : box.wMm;
  const h = swapped ? box.wMm : box.hMm;
  return { x: box.xMm, y: box.yMm, w, h };
}

export function boxesOverlap(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

export function snapLength(value: number, snapMm: number | null): number {
  if (snapMm == null || snapMm <= 0 || !Number.isFinite(value)) return value;
  return Math.round(value / snapMm) * snapMm;
}

function withBoard(document: PanelDocument, board: PanelBoard): PanelDocument {
  return { ...document, boards: document.boards.map((item) => (item.id === board.id ? board : item)) };
}

function layoutOf(device: PanelDevice, patch: Partial<DeviceLayout>): DeviceLayout {
  return {
    host: patch.host ?? device.layout?.host ?? 'plate',
    xMm: patch.xMm ?? device.layout?.xMm ?? 40,
    yMm: patch.yMm ?? device.layout?.yMm ?? 40,
    wMm: patch.wMm ?? device.layout?.wMm ?? Math.max(18, device.widthModules * 18),
    hMm: patch.hMm ?? device.layout?.hMm ?? 90,
    dMm: patch.dMm ?? device.layout?.dMm ?? 70,
    rotation: patch.rotation ?? device.layout?.rotation ?? 0,
    estimated: true,
  };
}

function replaceDevice(board: PanelBoard, deviceId: string, next: PanelDevice): PanelBoard {
  return { ...board, devices: board.devices.map((device) => (device.id === deviceId ? next : device)) };
}

function addOffRailDevice(
  document: PanelDocument,
  input: {
    libraryItemId: string;
    poles: number;
    widthModules: number;
    label: string;
    sectionId?: string | null;
    xMm: number;
    yMm: number;
    wMm: number;
    hMm: number;
    dMm: number;
    amps?: number | null;
    host: 'plate' | 'door';
    doorId?: string | null;
  },
): CommandResult {
  const board = activeBoard(document);
  if (board.sections.length === 0) return { ok: false, document, message: 'אין ארון להצבה' };
  const numbers = board.devices.map((device) => Number(/^Q(\d+)$/.exec(device.tag)?.[1] ?? 0));
  const device: PanelDevice = {
    id: newId('dev'),
    libraryItemId: input.libraryItemId,
    tag: `Q${Math.max(0, ...numbers) + 1}`,
    sectionId: input.sectionId && board.sections.some((section) => section.id === input.sectionId) ? input.sectionId : (board.sections[0]?.id ?? 'section'),
    railId: '',
    moduleIndex: 0,
    widthModules: input.widthModules,
    widthSource: 'estimated',
    poles: input.poles,
    rating: {
      amps: input.amps ?? null,
      curve: null,
      residualMa: null,
      kiloAmps: null,
      description: input.label,
    },
    circuitId: null,
    doorId: input.host === 'door' ? (input.doorId ?? null) : null,
    layout: {
      host: input.host,
      xMm: input.xMm,
      yMm: input.yMm,
      wMm: input.wMm,
      hMm: input.hMm,
      dMm: input.dMm,
      rotation: 0,
      estimated: true,
    },
  };
  return { ok: true, document: withBoard(document, { ...board, devices: [...board.devices, device] }) };
}

/** Puts a catalog device on the plate. It does not take a DIN slot. */
export function addPlateDevice(
  document: PanelDocument,
  input: {
    libraryItemId: string;
    poles: number;
    widthModules: number;
    label: string;
    sectionId?: string | null;
    xMm: number;
    yMm: number;
    wMm: number;
    hMm: number;
    dMm: number;
    amps?: number | null;
  },
): CommandResult {
  return addOffRailDevice(document, { ...input, host: 'plate' });
}

/** Puts a catalog device on a door of its field. It does not take a DIN slot. */
export function addDoorDevice(
  document: PanelDocument,
  input: {
    libraryItemId: string;
    poles: number;
    widthModules: number;
    label: string;
    sectionId?: string | null;
    doorId?: string | null;
    xMm: number;
    yMm: number;
    wMm: number;
    hMm: number;
    dMm: number;
    amps?: number | null;
  },
): CommandResult {
  return addOffRailDevice(document, { ...input, host: 'door' });
}

export function movePlateDevice(document: PanelDocument, deviceId: string, xMm: number, yMm: number): CommandResult {
  const board = activeBoard(document);
  const snap = board.industrial?.snapMm ?? null;
  const device = board.devices.find((item) => item.id === deviceId);
  if (!device) return { ok: false, document, message: 'האביזר לא נמצא' };
  const layout = layoutOf(device, { xMm: snapLength(xMm, snap), yMm: snapLength(yMm, snap) });
  return { ok: true, document: withBoard(document, replaceDevice(board, deviceId, { ...device, layout })) };
}

export function resizePlateDevice(document: PanelDocument, deviceId: string, wMm: number, hMm: number, dMm: number): CommandResult {
  const board = activeBoard(document);
  const device = board.devices.find((item) => item.id === deviceId);
  if (!device) return { ok: false, document, message: 'האביזר לא נמצא' };
  if (![wMm, hMm, dMm].every((value) => Number.isFinite(value) && value > 0)) {
    return { ok: false, document, message: 'המידה צריכה להיות גדולה מאפס' };
  }
  return { ok: true, document: withBoard(document, replaceDevice(board, deviceId, { ...device, layout: layoutOf(device, { wMm, hMm, dMm }) })) };
}

export function rotatePlateDevice(document: PanelDocument, deviceId: string): CommandResult {
  const board = activeBoard(document);
  const device = board.devices.find((item) => item.id === deviceId);
  if (!device) return { ok: false, document, message: 'האביזר לא נמצא' };
  const current = device.layout?.rotation ?? 0;
  const rotation = ((current + 90) % 360) as QuarterTurn;
  return { ok: true, document: withBoard(document, replaceDevice(board, deviceId, { ...device, layout: layoutOf(device, { rotation }) })) };
}

/** DIN keeps its rail. Plate and door leave the rail so one host is the location. */
export function setDeviceHost(document: PanelDocument, deviceId: string, host: 'din' | 'plate' | 'door', doorId?: string | null): CommandResult {
  const board = activeBoard(document);
  const device = board.devices.find((item) => item.id === deviceId);
  if (!device) return { ok: false, document, message: 'האביזר לא נמצא' };
  const next = withBoard(document, replaceDevice(board, deviceId, {
    ...device,
    railId: host === 'din' ? device.railId : '',
    doorId: host === 'door' ? (doorId ?? device.doorId ?? null) : null,
    layout: layoutOf(device, { host }),
  }));
  if (host === 'din') {
    const issue = structuralIssues(next)[0];
    if (issue) return { ok: false, document, message: issue.message };
  }
  return { ok: true, document: next };
}

export function setSnap(document: PanelDocument, snapMm: number | null): CommandResult {
  const board = activeBoard(document);
  const industrial = { snapMm, ducts: board.industrial?.ducts ?? [] };
  return { ok: true, document: withBoard(document, { ...board, industrial }) };
}

export function addDuct(document: PanelDocument, duct: Omit<WiringDuct, 'id' | 'estimated'>): CommandResult {
  const board = activeBoard(document);
  const next: WiringDuct = { ...duct, id: newId('duct'), estimated: true };
  const industrial = { snapMm: board.industrial?.snapMm ?? null, ducts: [...(board.industrial?.ducts ?? []), next] };
  return { ok: true, document: withBoard(document, { ...board, industrial }) };
}

export function moveDuct(document: PanelDocument, ductId: string, xMm: number, yMm: number, wMm: number, hMm: number): CommandResult {
  const board = activeBoard(document);
  const snap = board.industrial?.snapMm ?? null;
  const ducts = (board.industrial?.ducts ?? []).map((duct) => duct.id === ductId
    ? { ...duct, xMm: snapLength(xMm, snap), yMm: snapLength(yMm, snap), wMm, hMm, estimated: true as const }
    : duct);
  return { ok: true, document: withBoard(document, { ...board, industrial: { snapMm: board.industrial?.snapMm ?? null, ducts } }) };
}

export function setBusbarBox(
  document: PanelDocument,
  busbarId: string,
  box: { xMm: number; yMm: number; wMm: number; hMm: number; depthMm: number },
): CommandResult {
  const board = activeBoard(document);
  if (!board.busbars.some((bar) => bar.id === busbarId)) return { ok: false, document, message: 'פס הצבירה לא נמצא' };
  const busbars = board.busbars.map((bar) => bar.id === busbarId ? { ...bar, ...box, estimated: true as const } : bar);
  return { ok: true, document: withBoard(document, { ...board, busbars }) };
}

export function plateBoxes(board: PanelBoard): MillimetreBox[] {
  const boxes: MillimetreBox[] = [];
  for (const device of board.devices) {
    if (!device.layout) continue;
    const box = axisBox(device.layout);
    boxes.push({ ...box, label: device.tag });
  }
  for (const duct of board.industrial?.ducts ?? []) {
    boxes.push({ x: duct.xMm, y: duct.yMm, w: duct.wMm, h: duct.hMm, label: 'תעלה' });
  }
  for (const bar of board.busbars) {
    if (bar.xMm == null || bar.yMm == null || bar.wMm == null || bar.hMm == null) continue;
    boxes.push({ x: bar.xMm, y: bar.yMm, w: bar.wMm, h: bar.hMm, label: bar.name });
  }
  return boxes;
}

export function geometryReport(board: PanelBoard): GeometryReport {
  const boxes = plateBoxes(board);
  const overlaps: string[] = [];
  for (let i = 0; i < boxes.length; i += 1) {
    for (let j = i + 1; j < boxes.length; j += 1) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      if (boxesOverlap(a, b)) overlaps.push(`${a.label} חופף את ${b.label}`);
    }
  }
  const outside: string[] = [];
  const envelope = board.envelope;
  if (envelope) {
    for (const box of boxes) {
      if (box.x < 0 || box.y < 0 || box.x + box.w > envelope.widthMm || box.y + box.h > envelope.heightMm) {
        outside.push(`${box.label} חורג ממידת הארון המשוערת`);
      }
    }
  }
  const summary = overlaps.length > 0
    ? `${NOTICE} נמצאו ${overlaps.length} חפיפות.`
    : `${NOTICE} אין חפיפה בין התיבות שהוצבו.`;
  return { standardsCheck: false, overlaps, outside, summary };
}
