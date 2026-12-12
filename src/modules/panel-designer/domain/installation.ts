import { axisBox, boxesOverlap } from './layout';
import { sectionIsPhysical } from './physical';
import type { DeviceFamily } from './catalog';
import type { ArrangementMethod, FieldZone, PanelBoard, PanelDevice, PanelDocument, PanelRail, PanelSection } from './types';

/** Families that sit on a mounting plate when the field has millimetres. */
export const PLATE_FAMILIES = new Set<DeviceFamily>(['vfd', 'softstarter', 'acb', 'ats', 'ups', 'bypass', 'coupler']);

/** Families that sit on the door when the field already has a door. */
export const DOOR_FAMILIES = new Set<DeviceFamily>(['pushbutton', 'indicator', 'selector', 'estop', 'doorgear']);

/** Device body above the rail line. The rail coordinate is the rail, not the top of the device. */
export const DIN_ABOVE_RAIL_MM = 54;
/** Device body below the rail line. Together with the part above, this is the reserved band. */
export const DIN_BELOW_RAIL_MM = 56;
const RAIL_BAND_MM = DIN_ABOVE_RAIL_MM + DIN_BELOW_RAIL_MM;

function railEnvelope(x: number, railY: number, length: number): Rect {
  return { x, y: railY - DIN_ABOVE_RAIL_MM, w: length, h: RAIL_BAND_MM };
}

interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

function overlaps(a: Rect, b: Rect): boolean {
  return boxesOverlap(a, b);
}

function obstaclesOf(section: PanelSection, board: PanelBoard): Rect[] {
  const boxes: Rect[] = [];
  for (const device of board.devices) {
    if (device.sectionId !== section.id || device.layout?.host !== 'plate' || !device.layout) continue;
    boxes.push(axisBox(device.layout));
  }
  for (const duct of section.ducts ?? []) boxes.push({ x: duct.xMm, y: duct.yMm, w: duct.wMm, h: duct.hMm });
  for (const part of section.partitions ?? []) boxes.push({ x: part.xMm, y: part.yMm, w: part.wMm, h: Math.max(part.hMm, 8) });
  for (const zone of section.zones ?? []) {
    if (zone.id.startsWith('zone-auto-')) continue;
    if (zone.kind === 'din') continue;
    boxes.push({ x: zone.xMm, y: zone.yMm, w: zone.wMm, h: zone.hMm });
  }
  for (const bar of board.busbars) {
    if (bar.xMm == null || bar.yMm == null || bar.wMm == null || bar.hMm == null) continue;
    if (bar.sectionId && bar.sectionId !== section.id) continue;
    if (!bar.sectionId && (bar.sectionIds ?? []).length > 0 && !(bar.sectionIds ?? []).includes(section.id)) continue;
    if (!bar.sectionId && (bar.sectionIds ?? []).length === 0) continue;
    boxes.push({ x: bar.xMm, y: bar.yMm, w: bar.wMm, h: bar.hMm });
  }
  return boxes;
}

function freeIntervals(span: Rect, blocked: readonly Rect[]): Rect[] {
  const cuts = blocked
    .filter((box) => overlaps(span, box))
    .map((box) => ({ x: Math.max(span.x, box.x), w: Math.min(span.x + span.w, box.x + box.w) - Math.max(span.x, box.x) }))
    .filter((box) => box.w > 0)
    .sort((a, b) => a.x - b.x);
  const free: Rect[] = [];
  let cursor = span.x;
  const end = span.x + span.w;
  for (const cut of cuts) {
    if (cut.x > cursor + 1) free.push({ x: cursor, y: span.y, w: cut.x - cursor, h: span.h });
    cursor = Math.max(cursor, cut.x + cut.w);
  }
  if (end > cursor + 1) free.push({ x: cursor, y: span.y, w: end - cursor, h: span.h });
  return free;
}

function railLocked(board: PanelBoard, rail: PanelRail): boolean {
  return board.devices.some((device) => device.railId === rail.id && device.placementLocked === true);
}

/** Layout preference. Missing means 24 mm. It is not a verified clearance. */
export function zoneGapOf(board: PanelBoard): number {
  if (board.zoneGapMm == null) return 24;
  return Math.max(0, board.zoneGapMm);
}

function inflate(box: Rect, gap: number): Rect {
  if (gap <= 0) return box;
  return { x: box.x - gap, y: box.y - gap, w: box.w + gap * 2, h: box.h + gap * 2 };
}

function findRailSpot(section: PanelSection, rail: PanelRail, blocked: readonly Rect[]): { x: number; y: number; length: number; rect: Rect } | null {
  const width = section.widthMm ?? 0;
  const height = section.heightMm ?? 0;
  const need = rail.modules * 18;
  const margin = 16;
  for (let y = 16 + DIN_ABOVE_RAIL_MM; y + DIN_BELOW_RAIL_MM <= height - 16; y += 8) {
    const span = railEnvelope(margin, y, Math.max(0, width - margin * 2));
    const free = freeIntervals(span, blocked).filter((interval) => interval.w >= need);
    const spot = free.sort((a, b) => b.w - a.w)[0];
    if (!spot) continue;
    const length = Math.min(spot.w, Math.max(need, spot.w));
    return { x: spot.x, y, length, rect: railEnvelope(spot.x, y, length) };
  }
  return null;
}

function union(boxes: readonly Rect[]): Rect | null {
  if (boxes.length === 0) return null;
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  const right = Math.max(...boxes.map((box) => box.x + box.w));
  const bottom = Math.max(...boxes.map((box) => box.y + box.h));
  return { x, y, w: right - x, h: bottom - y };
}

function zone(id: string, kind: FieldZone['kind'], name: string, box: Rect): FieldZone {
  return { id, kind, name, xMm: box.x, yMm: box.y, wMm: box.w, hMm: box.h, estimated: true };
}

/**
 * Gives each unlocked DIN rail a band that does not cross plate gear, ducts,
 * partitions, busbars or reserved zones. Locked rails keep the position they have.
 * Computed zones record the plate area and the DIN area. They are estimates.
 */
export function settleInstallation(board: PanelBoard): PanelBoard {
  if (!board.sections.some((section) => sectionIsPhysical(section))) return board;
  const railUpdates = new Map<string, Pick<PanelRail, 'xMm' | 'yMm' | 'lengthMm'>>();
  const sectionZones = new Map<string, readonly FieldZone[]>();
  for (const section of board.sections) {
    if (!sectionIsPhysical(section) || section.locked) {
      if (section.locked) continue;
      continue;
    }
    const rails = board.rails.filter((rail) => rail.sectionId === section.id).sort((a, b) => a.order - b.order);
    const gap = zoneGapOf(board);
    const blocked = obstaclesOf(section, board).map((box) => inflate(box, gap));
    const placed: Rect[] = [];
    for (const rail of rails) {
      if (railLocked(board, rail) && rail.yMm != null && rail.xMm != null && rail.lengthMm != null) {
        placed.push(railEnvelope(rail.xMm, rail.yMm, rail.lengthMm));
        continue;
      }
      const spot = findRailSpot(section, rail, [...blocked, ...placed.map((box) => inflate(box, gap))]);
      if (!spot) continue;
      placed.push(spot.rect);
      railUpdates.set(rail.id, { xMm: spot.x, yMm: spot.y, lengthMm: spot.length });
    }
    const plates = board.devices
      .filter((device) => device.sectionId === section.id && device.layout?.host === 'plate' && device.layout)
      .map((device) => axisBox(device.layout!));
    const kept = (section.zones ?? []).filter((item) => !item.id.startsWith('zone-auto-'));
    const extra: FieldZone[] = [];
    const plateBox = union(plates);
    const dinBox = union(placed);
    if (plateBox) extra.push(zone(`zone-auto-plate-${section.id}`, 'plate', 'פלטת הרכבה', plateBox));
    if (dinBox) extra.push(zone(`zone-auto-din-${section.id}`, 'din', 'מסילות DIN', dinBox));
    sectionZones.set(section.id, [...kept, ...extra]);
  }
  return {
    ...board,
    sections: board.sections.map((section) => {
      const zones = sectionZones.get(section.id);
      return zones ? { ...section, zones } : section;
    }),
    rails: board.rails.map((rail) => {
      const next = railUpdates.get(rail.id);
      return next ? { ...rail, ...next } : rail;
    }),
  };
}

function staysPut(device: PanelDevice, sectionId: string, manual: ReadonlySet<string>): boolean {
  return device.sectionId !== sectionId
    || device.placementLocked === true
    || device.shared === true
    || device.layout?.host === 'plate'
    || device.layout?.host === 'door'
    || manual.has(device.circuitId ?? '')
    || device.railId === '';
}

function takenOf(rail: PanelRail, devices: readonly PanelDevice[], sectionId: string, manual: ReadonlySet<string>): boolean[] {
  const taken = new Array(rail.modules).fill(false);
  for (const range of rail.reservedRanges ?? []) {
    for (let index = 0; index < range.width; index += 1) {
      if (range.start + index < taken.length) taken[range.start + index] = true;
    }
  }
  for (const device of devices) {
    if (device.railId !== rail.id || !staysPut(device, sectionId, manual)) continue;
    for (let index = 0; index < device.widthModules; index += 1) {
      if (device.moduleIndex + index < taken.length) taken[device.moduleIndex + index] = true;
    }
  }
  return taken;
}

function freeSlots(taken: readonly boolean[]): number {
  return taken.filter((slot) => !slot).length;
}

function placeRun(taken: boolean[], width: number, ltr: boolean): number | null {
  if (width <= 0 || width > taken.length) return null;
  const starts = ltr
    ? Array.from({ length: taken.length - width + 1 }, (_, index) => taken.length - width - index)
    : Array.from({ length: taken.length - width + 1 }, (_, index) => index);
  for (const start of starts) {
    if (taken.slice(start, start + width).some(Boolean)) continue;
    for (let step = 0; step < width; step += 1) taken[start + step] = true;
    return start;
  }
  return null;
}

function circuitBlocks(board: PanelBoard, sectionId: string, devices: readonly PanelDevice[], manual: ReadonlySet<string>): PanelDevice[][] {
  const order = new Map(board.circuits.map((circuit, index) => [circuit.id, index]));
  const groups = new Map<string, PanelDevice[]>();
  for (const device of devices) {
    if (device.sectionId !== sectionId || staysPut(device, sectionId, manual)) continue;
    const key = device.circuitId ?? device.id;
    const list = groups.get(key) ?? [];
    list.push(device);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .sort((a, b) => (order.get(a[0]) ?? 9999) - (order.get(b[0]) ?? 9999) || (a[1][0]?.tag ?? '').localeCompare(b[1][0]?.tag ?? '', 'en'))
    .map(([, list]) => [...list].sort((a, b) => a.moduleIndex - b.moduleIndex || a.tag.localeCompare(b.tag, 'en')));
}

function placeBlock(
  block: readonly PanelDevice[],
  pool: readonly PanelRail[],
  slots: Map<string, boolean[]>,
  ltr: boolean,
  room: boolean,
): Map<string, { railId: string; moduleIndex: number }> | null {
  const width = block.reduce((sum, device) => sum + device.widthModules, 0);
  const ordered = room
    ? [...pool].sort((a, b) => freeSlots(slots.get(b.id) ?? []) - freeSlots(slots.get(a.id) ?? []))
    : pool;
  for (const rail of ordered) {
    const taken = slots.get(rail.id);
    if (!taken) continue;
    const start = placeRun(taken, width, ltr);
    if (start == null) continue;
    const parked = new Map<string, { railId: string; moduleIndex: number }>();
    let cursor = start;
    for (const device of block) {
      parked.set(device.id, { railId: rail.id, moduleIndex: cursor });
      cursor += device.widthModules;
    }
    return parked;
  }
  return null;
}

/** Keeps each circuit together and fills the rails the field already has, in order. Defined rails stay. */
function packGroups(board: PanelBoard): PanelBoard {
  return repack(board, 'groups');
}

/**
 * Uses only as many rails as the modules need at about half a rail.
 * A circuit stays together. Extra defined rails stay empty. Nothing is stretched to fill the field.
 */
function packBalanced(board: PanelBoard): PanelBoard {
  return repack(board, 'balanced');
}

function repack(board: PanelBoard, mode: 'groups' | 'balanced'): PanelBoard {
  let devices = [...board.devices];
  const manual = new Set(board.circuits.filter((circuit) => circuit.manualOverride).map((circuit) => circuit.id));
  const ltr = board.mountDirection === 'ltr';
  for (const section of board.sections) {
    if (section.locked) continue;
    const rails = board.rails.filter((rail) => rail.sectionId === section.id).sort((a, b) => a.order - b.order);
    if (rails.length === 0) continue;
    const blocks = circuitBlocks(board, section.id, devices, manual);
    if (blocks.length === 0) continue;
    const slots = new Map(rails.map((rail) => [rail.id, takenOf(rail, devices, section.id, manual)] as const));
    const total = blocks.reduce((sum, block) => sum + block.reduce((inner, device) => inner + device.widthModules, 0), 0);
    let prefer = rails;
    if (mode === 'balanced') {
      const usable = rails.map((rail) => freeSlots(slots.get(rail.id) ?? []));
      let count = 1;
      while (count < rails.length && total > usable.slice(0, count).reduce((sum, item) => sum + item, 0) * 0.5) count += 1;
      while (count < rails.length && total > usable.slice(0, count).reduce((sum, item) => sum + item, 0)) count += 1;
      prefer = rails.slice(0, Math.max(1, count));
    }
    const parked = new Map<string, { railId: string; moduleIndex: number }>();
    let failed = false;
    for (const block of blocks) {
      const whole = placeBlock(block, prefer, slots, ltr, mode === 'balanced')
        ?? (prefer.length === rails.length ? null : placeBlock(block, rails, slots, ltr, false));
      if (whole) {
        for (const [id, next] of whole) parked.set(id, next);
        continue;
      }
      for (const device of block) {
        const one = placeBlock([device], rails, slots, ltr, false);
        if (!one) {
          failed = true;
          break;
        }
        for (const [id, next] of one) parked.set(id, next);
      }
      if (failed) break;
    }
    if (failed || parked.size !== blocks.reduce((sum, block) => sum + block.length, 0)) continue;
    devices = devices.map((device) => {
      const next = parked.get(device.id);
      return next ? { ...device, railId: next.railId, moduleIndex: next.moduleIndex } : device;
    });
  }
  return { ...board, devices };
}

/** Runs only when asked. Locked fields, locked devices and manual circuits stay. Nothing moves to another field. */
export function arrangeBoard(board: PanelBoard, method: ArrangementMethod): PanelBoard {
  if (method === 'manual') return { ...board, arrangementMethod: method };
  const packed = method === 'groups' ? packGroups(board) : method === 'balanced' ? packBalanced(board) : board;
  return { ...settleInstallation(packed), arrangementMethod: method };
}

export function arrangeDocument(document: PanelDocument, method: ArrangementMethod): PanelDocument {
  return { ...document, boards: document.boards.map((board) => arrangeBoard(board, method)) };
}

/** Next free plate origin. Rails are settled afterwards around whatever bodies were placed. */
export function nextPlateOrigin(board: PanelBoard, sectionId: string | null | undefined, body: { wMm: number; hMm: number }): { xMm: number; yMm: number } | null {
  const section = board.sections.find((item) => item.id === sectionId);
  const width = section?.widthMm ?? 800;
  const height = section?.heightMm ?? 2000;
  const blocked = section ? obstaclesOf(section, board) : [];
  const gap = 20;
  const columns = Math.max(1, Math.floor((width - 32) / (body.wMm + gap)));
  const free = (xMm: number, yMm: number) => {
    if (xMm + body.wMm > width - 12 || yMm + body.hMm > height - 16) return false;
    return !blocked.some((box) => overlaps({ x: xMm, y: yMm, w: body.wMm, h: body.hMm }, box));
  };
  for (let row = 0; row < 24; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const xMm = 24 + column * (body.wMm + gap);
      const yMm = 72 + row * (body.hMm + gap);
      if (free(xMm, yMm)) return { xMm, yMm };
    }
  }
  for (let yMm = 72; yMm + body.hMm <= height - 16; yMm += 20) {
    for (let xMm = 24; xMm + body.wMm <= width - 12; xMm += 20) {
      if (free(xMm, yMm)) return { xMm, yMm };
    }
  }
  return null;
}

/** Next free point on the first door. Null when the field has no door or the door is full. */
export function nextDoorOrigin(
  board: PanelBoard,
  sectionId: string | null | undefined,
  body: { wMm: number; hMm: number },
): { xMm: number; yMm: number; doorId: string } | null {
  const section = board.sections.find((item) => item.id === sectionId);
  const door = section?.doors?.[0];
  if (!door) return null;
  const placed = board.devices.filter((device) => device.doorId === door.id || (device.layout?.host === 'door' && device.sectionId === sectionId));
  for (let index = placed.length; index < placed.length + 24; index += 1) {
    const column = index % 6;
    const row = Math.floor(index / 6);
    const xMm = door.xMm + 24 + column * (body.wMm + 12);
    const yMm = door.yMm + 36 + row * (body.hMm + 12);
    if (xMm + body.wMm > door.xMm + door.wMm - 12 || yMm + body.hMm > door.yMm + door.hMm - 12) continue;
    return { xMm, yMm, doorId: door.id };
  }
  return null;
}

export function plateOverlapsRail(board: PanelBoard, device: PanelDevice): boolean {
  if (device.layout?.host !== 'plate' || !device.layout) return false;
  const body = axisBox(device.layout);
  return board.rails.some((rail) => {
    if (rail.sectionId !== device.sectionId || rail.xMm == null || rail.yMm == null || rail.lengthMm == null) return false;
    return overlaps(body, railEnvelope(rail.xMm, rail.yMm, rail.lengthMm));
  });
}
