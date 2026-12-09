import { equipmentLabel } from './catalog';
import type {
  BoqLine,
  FeedLink,
  PanelBoard,
  PanelCircuit,
  PanelDevice,
  PanelDocument,
  SingleLineGraph,
  SingleLineNode,
  StructuralIssue,
} from './types';
import { PANEL_SCHEMA_VERSION } from './types';

export function newId(prefix: string): string {
  const rand = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(16).slice(2);
  return `${prefix}-${rand}`;
}

export function cloneDocument(document: PanelDocument): PanelDocument {
  return structuredClone(document);
}

export function activeBoard(document: PanelDocument): PanelBoard {
  const board = document.boards[0];
  if (!board) throw new Error('panel_document_has_no_board');
  return board;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function parsePanelDocument(value: unknown): PanelDocument {
  if (!isRecord(value) || value.schemaVersion !== PANEL_SCHEMA_VERSION) {
    throw new Error('panel_schema_version');
  }
  if (!Array.isArray(value.boards) || value.boards.length === 0) {
    throw new Error('panel_document_has_no_board');
  }
  return value as unknown as PanelDocument;
}

function rangesOverlap(aStart: number, aWidth: number, bStart: number, bWidth: number): boolean {
  return aStart < bStart + bWidth && bStart < aStart + aWidth;
}

export function structuralIssues(document: PanelDocument): StructuralIssue[] {
  const issues: StructuralIssue[] = [];
  for (const board of document.boards) {
    const rails = new Map(board.rails.map((rail) => [rail.id, rail]));
    const devices = new Map(board.devices.map((device) => [device.id, device]));
    const sources = new Set(document.sources.map((source) => source.id));
    for (const device of board.devices) {
      const rail = rails.get(device.railId);
      if (!rail || device.moduleIndex < 0 || device.moduleIndex + device.widthModules > rail.modules) {
        issues.push({ code: 'off-rail', message: `${device.tag} יוצא ממסילת ה־DIN` });
      }
    }
    for (let i = 0; i < board.devices.length; i += 1) {
      for (let j = i + 1; j < board.devices.length; j += 1) {
        const a = board.devices[i]!;
        const b = board.devices[j]!;
        if (a.railId === b.railId && rangesOverlap(a.moduleIndex, a.widthModules, b.moduleIndex, b.widthModules)) {
          issues.push({ code: 'overlap', message: `${a.tag} ו־${b.tag} חופפים על המסילה` });
        }
      }
    }
    const outgoing = new Map<string, string[]>();
    for (const link of board.links) {
      if (link.fromKind === 'device' && link.fromId === link.toDeviceId) {
        issues.push({ code: 'self-feed', message: 'אביזר לא יכול להזין את עצמו' });
      }
      const fromKnown = link.fromKind === 'source' ? sources.has(link.fromId) : devices.has(link.fromId);
      if (!fromKnown || !devices.has(link.toDeviceId)) {
        issues.push({ code: 'dangling-link', message: 'קישור הזנה מצביע על פריט חסר' });
      }
      const next = outgoing.get(link.fromId) ?? [];
      next.push(link.toDeviceId);
      outgoing.set(link.fromId, next);
    }
    const visiting = new Set<string>();
    const visited = new Set<string>();
    const walk = (id: string): boolean => {
      if (visiting.has(id)) return true;
      if (visited.has(id)) return false;
      visiting.add(id);
      for (const next of outgoing.get(id) ?? []) {
        if (walk(next)) return true;
      }
      visiting.delete(id);
      visited.add(id);
      return false;
    };
    for (const id of outgoing.keys()) {
      if (walk(id)) {
        issues.push({ code: 'cycle', message: 'קישורי ההזנה יוצרים לולאה' });
        break;
      }
    }
  }
  return issues;
}

function replaceBoard(document: PanelDocument, board: PanelBoard): PanelDocument {
  return { ...document, boards: document.boards.map((item) => (item.id === board.id ? board : item)) };
}

export type CommandResult =
  | { ok: true; document: PanelDocument }
  | { ok: false; document: PanelDocument; message: string };

function commitBoard(document: PanelDocument, board: PanelBoard): CommandResult {
  const next = replaceBoard(document, board);
  const issues = structuralIssues(next);
  if (issues.length > 0) return { ok: false, document, message: issues[0]!.message };
  return { ok: true, document: next };
}

export function deviceLabel(device: PanelDevice): string {
  const amps = device.rating.amps != null ? `${device.rating.amps}A` : '';
  const curve = device.rating.curve ?? '';
  const residual = device.rating.residualMa != null ? ` ${device.rating.residualMa}mA` : '';
  const description = device.rating.description ? ` ${device.rating.description}` : '';
  return `${device.tag} ${device.poles}P ${curve}${amps}${residual}${description}`.replace(/\s+/g, ' ').trim();
}

export function boqLines(document: PanelDocument): BoqLine[] {
  const grouped = new Map<string, BoqLine>();
  for (const board of document.boards) {
    for (const device of board.devices) {
      const key = [
        equipmentLabel(device),
        device.poles,
        device.rating.amps ?? '',
        device.rating.curve ?? '',
        device.rating.residualMa ?? '',
        device.rating.kiloAmps ?? '',
      ].join('|');
      const existing = grouped.get(key);
      if (existing) {
        grouped.set(key, { ...existing, quantity: existing.quantity + 1, tags: [...existing.tags, device.tag] });
        continue;
      }
      grouped.set(key, {
        key,
        libraryItemId: device.libraryItemId,
        label: equipmentLabel(device),
        quantity: 1,
        amps: device.rating.amps,
        poles: device.poles,
        curve: device.rating.curve,
        residualMa: device.rating.residualMa,
        kiloAmps: device.rating.kiloAmps,
        tags: [device.tag],
        widthSource: device.widthSource,
        verified: false,
      });
    }
  }
  return [...grouped.values()];
}

export function singleLine(document: PanelDocument): SingleLineGraph {
  const board = activeBoard(document);
  const depth = new Map<string, number>();
  for (const source of document.sources) depth.set(source.id, 0);
  let changed = true;
  while (changed) {
    changed = false;
    for (const link of board.links) {
      const from = depth.get(link.fromId);
      if (from == null) continue;
      const next = from + 1;
      const current = depth.get(link.toDeviceId);
      if (current == null || next > current) {
        depth.set(link.toDeviceId, next);
        changed = true;
      }
    }
  }
  const nodes: SingleLineNode[] = [
    ...document.sources.map((source) => ({
      id: source.id,
      tag: source.name,
      label: source.name,
      depth: depth.get(source.id) ?? 0,
      kind: 'source' as const,
    })),
    ...board.devices.map((device) => ({
      id: device.id,
      tag: device.tag,
      label: deviceLabel(device),
      depth: depth.get(device.id) ?? 1,
      kind: 'device' as const,
    })),
  ];
  return {
    nodes,
    edges: board.links.map((link) => ({ fromId: link.fromId, toId: link.toDeviceId, role: link.role })),
  };
}

export function updateDevice(
  document: PanelDocument,
  deviceId: string,
  patch: Partial<Pick<PanelDevice, 'tag' | 'rating' | 'circuitId' | 'widthModules' | 'widthSource' | 'poles'>>,
): CommandResult {
  const board = activeBoard(document);
  const devices = board.devices.map((device) => {
    if (device.id !== deviceId) return device;
    return {
      ...device,
      ...patch,
      rating: patch.rating ? { ...device.rating, ...patch.rating } : device.rating,
    };
  });
  return commitBoard(document, { ...board, devices });
}

export function moveDevice(
  document: PanelDocument,
  deviceId: string,
  railId: string,
  moduleIndex: number,
): CommandResult {
  const board = activeBoard(document);
  const devices = board.devices.map((device) =>
    device.id === deviceId ? { ...device, railId, moduleIndex } : device,
  );
  return commitBoard(document, { ...board, devices });
}

export function deleteDevice(document: PanelDocument, deviceId: string): CommandResult {
  const board = activeBoard(document);
  return commitBoard(document, {
    ...board,
    devices: board.devices.filter((device) => device.id !== deviceId),
    links: board.links.filter((link) => link.toDeviceId !== deviceId && link.fromId !== deviceId),
  });
}

function nextTag(board: PanelBoard): string {
  const numbers = board.devices.map((device) => Number(/^Q(\d+)$/.exec(device.tag)?.[1] ?? 0));
  return `Q${Math.max(0, ...numbers) + 1}`;
}

function firstFreeSlot(board: PanelBoard, railId: string, width: number): number | null {
  const rail = board.rails.find((item) => item.id === railId);
  if (!rail) return null;
  const taken = board.devices.filter((device) => device.railId === railId);
  for (let index = 0; index <= rail.modules - width; index += 1) {
    const hit = taken.some((device) => rangesOverlap(index, width, device.moduleIndex, device.widthModules));
    if (!hit) return index;
  }
  return null;
}

export interface PlaceInput {
  readonly libraryItemId: string;
  readonly poles: number;
  readonly widthModules: number;
  readonly railId?: string;
  readonly moduleIndex?: number;
  readonly amps?: number | null;
  readonly curve?: string | null;
  readonly residualMa?: number | null;
  readonly description?: string;
  readonly circuitId?: string | null;
  readonly tag?: string;
}

export function placeDevice(document: PanelDocument, input: PlaceInput): CommandResult {
  const board = activeBoard(document);
  const railId = input.railId ?? board.rails[0]?.id;
  if (!railId) return { ok: false, document, message: 'אין מסילה' };
  const moduleIndex = input.moduleIndex ?? firstFreeSlot(board, railId, input.widthModules);
  if (moduleIndex == null) return { ok: false, document, message: 'אין מקום פנוי על המסילה' };
  const device: PanelDevice = {
    id: newId('dev'),
    libraryItemId: input.libraryItemId,
    tag: input.tag ?? nextTag(board),
    sectionId: board.sections[0]?.id ?? 'section',
    railId,
    moduleIndex,
    widthModules: input.widthModules,
    widthSource: 'estimated',
    poles: input.poles,
    rating: {
      amps: input.amps ?? null,
      curve: input.curve ?? null,
      residualMa: input.residualMa ?? null,
      kiloAmps: null,
      description: input.description ?? '',
    },
    circuitId: input.circuitId ?? null,
  };
  return commitBoard(document, { ...board, devices: [...board.devices, device] });
}

export function duplicateDevice(document: PanelDocument, deviceId: string): CommandResult {
  const board = activeBoard(document);
  const source = board.devices.find((device) => device.id === deviceId);
  if (!source) return { ok: false, document, message: 'האביזר לא נמצא' };
  let placed: CommandResult = { ok: false, document, message: 'אין מקום פנוי על המסילה' };
  for (const rail of board.rails) {
    const moduleIndex = firstFreeSlot(board, rail.id, source.widthModules);
    if (moduleIndex == null) continue;
    placed = placeDevice(document, {
      libraryItemId: source.libraryItemId,
      poles: source.poles,
      widthModules: source.widthModules,
      railId: rail.id,
      moduleIndex,
      amps: source.rating.amps,
      curve: source.rating.curve,
      residualMa: source.rating.residualMa,
      description: source.rating.description,
      circuitId: source.circuitId,
    });
    if (placed.ok) return placed;
  }
  return placed;
}

export function updateCircuit(
  document: PanelDocument,
  circuitId: string,
  patch: Partial<Pick<PanelCircuit, 'name' | 'description' | 'cable'>>,
): CommandResult {
  const board = activeBoard(document);
  return commitBoard(document, {
    ...board,
    circuits: board.circuits.map((circuit) => (circuit.id === circuitId ? { ...circuit, ...patch } : circuit)),
  });
}

export function addCircuit(document: PanelDocument, name: string, description = ''): CommandResult {
  const board = activeBoard(document);
  const circuit = { id: newId('cir'), name, kind: 'power' as const, description };
  return { ok: true, document: replaceBoard(document, { ...board, circuits: [...board.circuits, circuit] }) };
}

export function duplicateCircuit(document: PanelDocument, circuitId: string): CommandResult {
  const board = activeBoard(document);
  const circuit = board.circuits.find((item) => item.id === circuitId);
  if (!circuit) return { ok: false, document, message: 'המעגל לא נמצא' };
  const copyId = newId('cir');
  let next = replaceBoard(document, {
    ...board,
    circuits: [...board.circuits, { ...circuit, id: copyId, name: `${circuit.name} עותק` }],
  });
  for (const device of board.devices.filter((item) => item.circuitId === circuitId)) {
    const placed = duplicateDevice(next, device.id);
    if (!placed.ok) return placed;
    const copied = activeBoard(placed.document).devices.at(-1);
    if (!copied) return placed;
    const updated = updateDevice(placed.document, copied.id, { circuitId: copyId });
    if (!updated.ok) return updated;
    next = updated.document;
  }
  return { ok: true, document: next };
}

export function addFeedLink(document: PanelDocument, link: Omit<FeedLink, 'id'>): CommandResult {
  const board = activeBoard(document);
  const nextLink: FeedLink = { ...link, id: newId('link') };
  return commitBoard(document, { ...board, links: [...board.links, nextLink] });
}

/** Apartment editor: one power parent. The model still stores a link list. */
export function setPowerFeed(
  document: PanelDocument,
  toDeviceId: string,
  fromId: string,
  fromKind: FeedLink['fromKind'],
): CommandResult {
  const board = activeBoard(document);
  const links = board.links.filter((link) => !(link.toDeviceId === toDeviceId && link.role === 'power'));
  return commitBoard(document, {
    ...board,
    links: [...links, { id: newId('link'), fromId, fromKind, toDeviceId, role: 'power' }],
  });
}

export function setApproval(
  document: PanelDocument,
  libraryItemId: string,
  status: 'approved' | 'not_a_symbol' | 'extracted',
): PanelDocument {
  const approvals = { ...document.approvals };
  if (status === 'extracted') delete approvals[libraryItemId];
  else approvals[libraryItemId] = status;
  return { ...document, approvals };
}

export interface HistoryState {
  readonly past: readonly PanelDocument[];
  readonly present: PanelDocument;
  readonly future: readonly PanelDocument[];
}

export function historyFrom(document: PanelDocument): HistoryState {
  return { past: [], present: document, future: [] };
}

export function commitHistory(state: HistoryState, document: PanelDocument): HistoryState {
  return { past: [...state.past, state.present].slice(-50), present: document, future: [] };
}

export function undoHistory(state: HistoryState): HistoryState {
  const previous = state.past.at(-1);
  if (!previous) return state;
  return { past: state.past.slice(0, -1), present: previous, future: [state.present, ...state.future] };
}

export function redoHistory(state: HistoryState): HistoryState {
  const next = state.future[0];
  if (!next) return state;
  return { past: [...state.past, state.present], present: next, future: state.future.slice(1) };
}
