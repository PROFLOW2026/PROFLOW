import { activeBoard, newId, structuralIssues, type CommandResult } from './document';
import type {
  BoardLineup,
  FieldDoor,
  FieldPartition,
  FieldRole,
  FieldZone,
  FieldZoneKind,
  PanelBoard,
  PanelDevice,
  PanelDocument,
  PanelSection,
  WiringDuct,
} from './types';

/** A field with its own millimetres. A named rail group without them stays as it was. */
export function sectionIsPhysical(section: PanelSection): boolean {
  return (section.widthMm ?? 0) > 0 && (section.heightMm ?? 0) > 0;
}

export function boardHasPhysicalFields(board: PanelBoard): boolean {
  return board.sections.some(sectionIsPhysical);
}

export interface FieldFrame {
  readonly sectionId: string;
  readonly name: string;
  readonly order: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly wMm: number;
  readonly hMm: number;
  readonly dMm: number;
}

/**
 * Frames are in millimetres from the left of the lineup.
 * The Hebrew front mirrors them so the first field sits on the right.
 * Device coordinates are not stored in this mirrored space.
 */
export function fieldFrames(board: PanelBoard): readonly FieldFrame[] {
  const lineup = board.lineup;
  const fields = [...board.sections].filter(sectionIsPhysical).sort((a, b) => a.order - b.order);
  if (!lineup || fields.length === 0) return [];
  const gap = Math.max(0, lineup.gapMm) + Math.max(0, lineup.partitionMm);
  let cursor = 0;
  return fields.map((section) => {
    const w = section.widthMm ?? 0;
    const h = section.heightMm ?? 0;
    const frame: FieldFrame = lineup.arrangement === 'stack'
      ? { sectionId: section.id, name: section.name, order: section.order, xMm: 0, yMm: cursor, wMm: w, hMm: h, dMm: section.depthMm ?? 0 }
      : { sectionId: section.id, name: section.name, order: section.order, xMm: cursor, yMm: 0, wMm: w, hMm: h, dMm: section.depthMm ?? 0 };
    cursor += (lineup.arrangement === 'stack' ? h : w) + gap;
    return frame;
  });
}

export function computeLineup(board: PanelBoard, gapMm = board.lineup?.gapMm ?? 0, partitionMm = board.lineup?.partitionMm ?? 0, arrangement: BoardLineup['arrangement'] = board.lineup?.arrangement ?? 'row'): BoardLineup | null {
  const fields = board.sections.filter(sectionIsPhysical);
  if (fields.length === 0) return null;
  const extra = Math.max(0, fields.length - 1) * (Math.max(0, gapMm) + Math.max(0, partitionMm));
  const width = arrangement === 'stack'
    ? Math.max(...fields.map((section) => section.widthMm ?? 0))
    : fields.reduce((sum, section) => sum + (section.widthMm ?? 0), 0) + extra;
  const height = arrangement === 'stack'
    ? fields.reduce((sum, section) => sum + (section.heightMm ?? 0), 0) + extra
    : Math.max(...fields.map((section) => section.heightMm ?? 0));
  return {
    arrangement,
    gapMm: Math.max(0, gapMm),
    partitionMm: Math.max(0, partitionMm),
    widthMm: width,
    heightMm: height,
    depthMm: Math.max(...fields.map((section) => section.depthMm ?? 0)),
    estimated: true,
  };
}

function replaceBoard(document: PanelDocument, board: PanelBoard): PanelDocument {
  return { ...document, boards: document.boards.map((item) => (item.id === board.id ? board : item)) };
}

function commit(document: PanelDocument, board: PanelBoard): CommandResult {
  const next = replaceBoard(document, board);
  const issues = structuralIssues(next);
  if (issues.length > 0) return { ok: false, document, message: issues[0]!.message };
  return { ok: true, document: next };
}

export interface FieldSizeInput {
  readonly sectionId: string;
  readonly widthMm?: number | null;
  readonly heightMm?: number | null;
  readonly depthMm?: number | null;
  readonly name?: string | null;
  readonly role?: FieldRole | null;
  readonly fieldNumber?: string | null;
  readonly shell?: PanelSection['shell'];
  readonly supplyClass?: PanelSection['supplyClass'];
  readonly reserveNote?: string | null;
  readonly locked?: boolean | null;
}

/** Changes the shell. Device coordinates and rail indexes stay where the user left them. */
export function setFieldSize(document: PanelDocument, input: FieldSizeInput): CommandResult {
  const board = activeBoard(document);
  const section = board.sections.find((item) => item.id === input.sectionId);
  if (!section) return { ok: false, document, message: 'השדה לא נמצא' };
  const nextSection: PanelSection = {
    ...section,
    name: input.name?.trim() ? input.name.trim() : section.name,
    role: input.role === undefined ? section.role : input.role,
    fieldNumber: input.fieldNumber === undefined ? section.fieldNumber : input.fieldNumber,
    shell: input.shell === undefined ? section.shell : input.shell,
    supplyClass: input.supplyClass === undefined ? section.supplyClass : input.supplyClass,
    reserveNote: input.reserveNote === undefined ? section.reserveNote : input.reserveNote,
    locked: input.locked === undefined ? section.locked : input.locked,
    widthMm: input.widthMm === undefined ? section.widthMm : input.widthMm,
    heightMm: input.heightMm === undefined ? section.heightMm : input.heightMm,
    depthMm: input.depthMm === undefined ? section.depthMm : input.depthMm,
  };
  if ((nextSection.widthMm ?? 0) < 0 || (nextSection.heightMm ?? 0) < 0 || (nextSection.depthMm ?? 0) < 0) {
    return { ok: false, document, message: 'מידה אינה יכולה להיות שלילית' };
  }
  const sections = board.sections.map((item) => (item.id === section.id ? nextSection : item));
  const drafted: PanelBoard = { ...board, sections };
  const lineup = computeLineup(drafted);
  const nextBoard: PanelBoard = { ...drafted, lineup };
  const overflow = deviceOutsideField(nextBoard);
  if (overflow) return { ok: false, document, message: `${overflow} יוצא ממידות השדה. הציוד לא הוזז.` };
  return commit(document, nextBoard);
}

export function setLineupGaps(document: PanelDocument, gapMm: number, partitionMm: number, arrangement: BoardLineup['arrangement']): CommandResult {
  const board = activeBoard(document);
  const lineup = computeLineup(board, gapMm, partitionMm, arrangement);
  if (!lineup) return { ok: false, document, message: 'אין שדה עם מידות' };
  return commit(document, { ...board, lineup });
}

/** Gives existing logical sections their own millimetres, without moving devices. */
export function assignFieldSizes(
  document: PanelDocument,
  sizes: readonly { readonly sectionId: string; readonly widthMm: number; readonly heightMm: number; readonly depthMm: number }[],
  gapMm = 0,
  partitionMm = 0,
): CommandResult {
  let current = document;
  for (const size of sizes) {
    const result = setFieldSize(current, size);
    if (!result.ok) return result;
    current = result.document;
  }
  return setLineupGaps(current, gapMm, partitionMm, activeBoard(current).lineup?.arrangement ?? 'row');
}

function deviceOutsideField(board: PanelBoard): string | null {
  for (const rail of board.rails) {
    const section = board.sections.find((item) => item.id === rail.sectionId);
    if (!section || !sectionIsPhysical(section)) continue;
    const ducts = (section.ducts ?? []).reduce((sum, duct) => sum + duct.wMm, 0);
    if (rail.modules * 18 + ducts > (section.widthMm ?? 0)) return section.name;
  }
  for (const device of board.devices) {
    const section = board.sections.find((item) => item.id === device.sectionId);
    if (!section || !sectionIsPhysical(section) || !device.layout) continue;
    const box = device.layout;
    const rotated = box.rotation === 90 || box.rotation === 270;
    const w = rotated ? box.hMm : box.wMm;
    const h = rotated ? box.wMm : box.hMm;
    if (box.xMm < 0 || box.yMm < 0 || box.xMm + w > (section.widthMm ?? 0) || box.yMm + h > (section.heightMm ?? 0)) {
      return device.tag;
    }
  }
  return null;
}

export function addField(document: PanelDocument, input: { name: string; role?: FieldRole | null; widthMm: number; heightMm: number; depthMm: number; modules?: number; rows?: number }): CommandResult {
  const board = activeBoard(document);
  if (input.widthMm <= 0 || input.heightMm <= 0 || input.depthMm <= 0) return { ok: false, document, message: 'חסרות מידות לשדה' };
  const section: PanelSection = {
    id: newId('section'),
    name: input.name.trim() || `שדה ${board.sections.length + 1}`,
    order: board.sections.length,
    role: input.role ?? null,
    fieldNumber: String(board.sections.length + 1),
    widthMm: input.widthMm,
    heightMm: input.heightMm,
    depthMm: input.depthMm,
    shell: 'cabinet',
    doors: [],
    ducts: [],
    zones: [],
    partitions: [],
    locked: false,
  };
  const rows = Math.max(1, Math.min(24, input.rows ?? 1));
  const modules = Math.max(4, Math.min(72, input.modules ?? 12));
  const rails = Array.from({ length: rows }, (_, index) => ({
    id: newId('rail'),
    sectionId: section.id,
    order: index,
    modules,
  }));
  const drafted: PanelBoard = { ...board, sections: [...board.sections, section], rails: [...board.rails, ...rails] };
  return commit(document, { ...drafted, lineup: computeLineup(drafted) });
}

export function removeField(document: PanelDocument, sectionId: string): CommandResult {
  const board = activeBoard(document);
  if (board.devices.some((device) => device.sectionId === sectionId) || board.circuits.some((circuit) => circuit.sectionId === sectionId)) {
    return { ok: false, document, message: 'בשדה יש ציוד או מעגלים. העבירו אותם לפני המחיקה.' };
  }
  const sections = board.sections.filter((section) => section.id !== sectionId).map((section, index) => ({ ...section, order: index }));
  const drafted: PanelBoard = {
    ...board,
    sections,
    rails: board.rails.filter((rail) => rail.sectionId !== sectionId),
  };
  return commit(document, { ...drafted, lineup: computeLineup(drafted) });
}

export function duplicateField(document: PanelDocument, sectionId: string): CommandResult {
  const board = activeBoard(document);
  const section = board.sections.find((item) => item.id === sectionId);
  if (!section) return { ok: false, document, message: 'השדה לא נמצא' };
  const id = newId('section');
  const copy: PanelSection = {
    ...section,
    id,
    name: `${section.name} עותק`,
    order: board.sections.length,
    fieldNumber: String(board.sections.length + 1),
    doors: (section.doors ?? []).map((door) => ({ ...door, id: newId('door') })),
    ducts: (section.ducts ?? []).map((duct) => ({ ...duct, id: newId('duct') })),
    zones: (section.zones ?? []).map((zone) => ({ ...zone, id: newId('zone') })),
    partitions: (section.partitions ?? []).map((part) => ({ ...part, id: newId('part') })),
  };
  const rails = board.rails.filter((rail) => rail.sectionId === section.id).map((rail) => ({
    ...rail,
    id: newId('rail'),
    sectionId: id,
  }));
  const drafted: PanelBoard = { ...board, sections: [...board.sections, copy], rails: [...board.rails, ...rails] };
  return commit(document, { ...drafted, lineup: computeLineup(drafted) });
}

export function reorderFields(document: PanelDocument, sectionIds: readonly string[]): CommandResult {
  const board = activeBoard(document);
  const byId = new Map(board.sections.map((section) => [section.id, section]));
  if (sectionIds.length !== board.sections.length || sectionIds.some((id) => !byId.has(id))) {
    return { ok: false, document, message: 'סדר השדות אינו שלם' };
  }
  const sections = sectionIds.map((id, index) => ({ ...byId.get(id)!, order: index }));
  const drafted: PanelBoard = { ...board, sections };
  return commit(document, { ...drafted, lineup: computeLineup(drafted) });
}

/**
 * Moves a device into another field. Plate coordinates stay relative to the field,
 * so the device keeps the same offset inside the new field when it fits.
 */
export function moveDeviceToField(document: PanelDocument, deviceId: string, sectionId: string): CommandResult {
  const board = activeBoard(document);
  const device = board.devices.find((item) => item.id === deviceId);
  const section = board.sections.find((item) => item.id === sectionId);
  if (!device || !section) return { ok: false, document, message: 'הציוד או השדה לא נמצאו' };
  if (device.placementLocked) return { ok: false, document, message: `${device.tag} נעול. שחררו את הנעילה לפני ההעברה.` };
  const rail = board.rails.find((item) => item.sectionId === sectionId);
  const offRail = device.layout?.host === 'plate' || device.layout?.host === 'door';
  if (!rail && !offRail) return { ok: false, document, message: 'בשדה היעד אין מסילה' };
  const next: PanelDevice = {
    ...device,
    sectionId,
    railId: offRail ? '' : (rail?.id ?? device.railId),
  };
  const devices = board.devices.map((item) => (item.id === deviceId ? next : item));
  const drafted: PanelBoard = { ...board, devices };
  const overflow = deviceOutsideField(drafted);
  if (overflow) return { ok: false, document, message: `${overflow} אינו נכנס בשדה היעד. הציוד לא הוזז.` };
  return commit(document, drafted);
}

export function setDeviceLocked(document: PanelDocument, deviceId: string, locked: boolean): CommandResult {
  const board = activeBoard(document);
  const device = board.devices.find((item) => item.id === deviceId);
  if (!device) return { ok: false, document, message: 'האביזר לא נמצא' };
  return commit(document, {
    ...board,
    devices: board.devices.map((item) => (item.id === deviceId ? { ...item, placementLocked: locked } : item)),
  });
}

export function addFieldZone(document: PanelDocument, sectionId: string, kind: FieldZoneKind, name: string): CommandResult {
  return patchSection(document, sectionId, (section) => ({
    ...section,
    zones: [...(section.zones ?? []), {
      id: newId('zone'),
      kind,
      name: name.trim() || kind,
      xMm: 20,
      yMm: 20 + (section.zones?.length ?? 0) * 40,
      wMm: 120,
      hMm: 80,
      estimated: true,
    } satisfies FieldZone],
  }));
}

export function addFieldDoor(document: PanelDocument, sectionId: string, style: FieldDoor['style']): CommandResult {
  return patchSection(document, sectionId, (section) => {
    const full = style === 'full';
    const door: FieldDoor = {
      id: newId('door'),
      name: full ? 'דלת מלאה' : 'דלת חלקית',
      style,
      xMm: 0,
      yMm: full ? 0 : Math.round((section.heightMm ?? 400) / 2),
      wMm: section.widthMm ?? 600,
      hMm: full ? (section.heightMm ?? 2000) : Math.round((section.heightMm ?? 800) / 2),
      estimated: true,
    };
    return { ...section, doors: [...(section.doors ?? []), door] };
  });
}

export function addFieldDuct(document: PanelDocument, sectionId: string): CommandResult {
  return patchSection(document, sectionId, (section) => {
    const duct: WiringDuct = {
      id: newId('duct'),
      xMm: 10,
      yMm: 10 + (section.ducts?.length ?? 0) * 50,
      wMm: 40,
      hMm: Math.max(80, (section.heightMm ?? 400) - 20),
      estimated: true,
    };
    return { ...section, ducts: [...(section.ducts ?? []), duct] };
  });
}

export function addFieldPartition(document: PanelDocument, sectionId: string, name: string): CommandResult {
  return patchSection(document, sectionId, (section) => {
    const part: FieldPartition = {
      id: newId('part'),
      name: name.trim() || 'מחיצה',
      xMm: 0,
      yMm: Math.round((section.heightMm ?? 400) / 2),
      wMm: section.widthMm ?? 600,
      hMm: 2,
      note: 'מחיצה שהוגדרה. אינה הצהרת צורת הפרדה.',
      estimated: true,
    };
    return { ...section, partitions: [...(section.partitions ?? []), part] };
  });
}

function patchSection(document: PanelDocument, sectionId: string, map: (section: PanelSection) => PanelSection): CommandResult {
  const board = activeBoard(document);
  if (!board.sections.some((section) => section.id === sectionId)) return { ok: false, document, message: 'השדה לא נמצא' };
  const sections = board.sections.map((section) => (section.id === sectionId ? map(section) : section));
  return commit(document, { ...board, sections });
}

/** Stores a bus only where the user gave millimetres. A box outside its field is refused. */
export function placeBusbar(
  document: PanelDocument,
  busbarId: string,
  box: { xMm: number; yMm: number; wMm: number; hMm: number; sectionId?: string | null },
): CommandResult {
  const board = activeBoard(document);
  const bar = board.busbars.find((item) => item.id === busbarId);
  if (!bar) return { ok: false, document, message: 'הפס לא נמצא' };
  if (box.wMm <= 0 || box.hMm <= 0) return { ok: false, document, message: 'חסרות מידות לפס' };
  const section = box.sectionId ? board.sections.find((item) => item.id === box.sectionId) : null;
  if (box.sectionId && !section) return { ok: false, document, message: 'השדה לא נמצא' };
  if (section?.widthMm && section.heightMm && (box.xMm < 0 || box.yMm < 0 || box.xMm + box.wMm > section.widthMm || box.yMm + box.hMm > section.heightMm)) {
    return { ok: false, document, message: 'הפס יוצא מהשדה' };
  }
  return commit(document, {
    ...board,
    busbars: board.busbars.map((item) => (item.id === busbarId
      ? { ...item, xMm: box.xMm, yMm: box.yMm, wMm: box.wMm, hMm: box.hMm, sectionId: section?.id ?? item.sectionId ?? null, estimated: true as const }
      : item)),
  });
}

/** One line per field: name, width, height, depth. Empty text leaves the board unchanged. */
export function applyFieldSizeLines(document: PanelDocument, text: string): CommandResult {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) return { ok: true, document };
  let current = document;
  for (const [index, line] of lines.entries()) {
    const parts = line.split(/[,;]/).map((part) => part.trim());
    const name = parts[0] || `שדה ${index + 1}`;
    const widthMm = Number(parts[1]);
    const heightMm = Number(parts[2] || 2000);
    const depthMm = Number(parts[3] || 600);
    if (![widthMm, heightMm, depthMm].every((value) => Number.isFinite(value) && value > 0)) {
      return { ok: false, document: current, message: `מידות לא קריאות בשורה ${index + 1}` };
    }
    const board = activeBoard(current);
    const existing = [...board.sections].sort((a, b) => a.order - b.order)[index];
    const result = existing
      ? setFieldSize(current, { sectionId: existing.id, name, widthMm, heightMm, depthMm })
      : addField(current, { name, widthMm, heightMm, depthMm, modules: 12, rows: 2 });
    if (!result.ok) return result;
    current = result.document;
  }
  return current === document ? { ok: true, document } : { ok: true, document: current };
}
