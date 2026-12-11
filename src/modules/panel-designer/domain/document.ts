import { equipmentLabel, familyOf } from './catalog';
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
  const selected = document.activeBoardId
    ? document.boards.find((board) => board.id === document.activeBoardId)
    : undefined;
  const board = selected ?? document.boards[0];
  if (!board) throw new Error('panel_document_has_no_board');
  return board;
}

/** A set export walks every board. A single sheet stays on the board that is open. */
export function boardsInOrder(document: PanelDocument): PanelDocument[] {
  if (document.boards.length < 2) return [document];
  return document.boards.map((board) => ({ ...document, activeBoardId: board.id }));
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
      if (device.layout?.host === 'plate') continue;
      const rail = rails.get(device.railId);
      if (!rail || device.moduleIndex < 0 || device.moduleIndex + device.widthModules > rail.modules) {
        issues.push({ code: 'off-rail', message: `${device.tag} יוצא ממסילת ה־DIN` });
      }
    }
    for (let i = 0; i < board.devices.length; i += 1) {
      for (let j = i + 1; j < board.devices.length; j += 1) {
        const a = board.devices[i]!;
        const b = board.devices[j]!;
        if (a.layout?.host === 'plate' || b.layout?.host === 'plate') continue;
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

export function boqLines(document: PanelDocument, boardId?: string): BoqLine[] {
  const grouped = new Map<string, BoqLine>();
  const boards = boardId ? document.boards.filter((board) => board.id === boardId) : document.boards;
  for (const board of boards) {
    for (const device of board.devices) {
      const section = board.sections.length > 1 ? board.sections.find((item) => item.id === device.sectionId)?.name : null;
      const tag = [boards.length > 1 ? board.name : null, section, device.tag].filter(Boolean).join(' - ');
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
        grouped.set(key, { ...existing, quantity: existing.quantity + 1, tags: [...existing.tags, tag] });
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
        tags: [tag],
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
  patch: Partial<Pick<PanelDevice, 'tag' | 'rating' | 'circuitId' | 'widthModules' | 'widthSource' | 'poles' | 'libraryItemId' | 'sectionId' | 'scheduleRole' | 'shared'>>,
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

export function deviceSharedWithOthers(board: PanelBoard, deviceId: string, circuitId: string): boolean {
  const device = board.devices.find((item) => item.id === deviceId);
  if (!device) return false;
  if (board.circuits.some((circuit) => circuit.id !== circuitId && (
    circuit.sharedControlDeviceId === deviceId
    || (circuit.bindings ?? []).some((binding) => binding.deviceId === deviceId)
  ))) return true;
  return board.links.some((link) => {
    if (link.fromId !== deviceId && link.toDeviceId !== deviceId) return false;
    const otherId = link.fromId === deviceId ? link.toDeviceId : link.fromId;
    const other = board.devices.find((item) => item.id === otherId);
    return Boolean(other?.circuitId && other.circuitId !== circuitId);
  }) || (device.shared === true && board.circuits.some((circuit) => circuit.id !== circuitId && circuit.sharedControlDeviceId === deviceId));
}

export function deleteDevice(document: PanelDocument, deviceId: string): CommandResult {
  const board = activeBoard(document);
  const ownerId = board.devices.find((item) => item.id === deviceId)?.circuitId ?? '';
  if (deviceSharedWithOthers(board, deviceId, ownerId)) {
    return { ok: false, document, message: 'האביזר משותף למעגל אחר ולא נמחק' };
  }
  return commitBoard(document, {
    ...board,
    devices: board.devices.filter((device) => device.id !== deviceId),
    links: board.links.filter((link) => link.toDeviceId !== deviceId && link.fromId !== deviceId),
    schematic: board.schematic ? {
      ...board.schematic,
      symbols: board.schematic.symbols.map((symbol) => symbol.deviceId === deviceId ? { ...symbol, deviceId: null } : symbol),
    } : board.schematic,
  });
}

function nextTag(board: PanelBoard): string {
  const numbers = board.devices.map((device) => Number(/^Q(\d+)$/.exec(device.tag)?.[1] ?? 0));
  return `Q${Math.max(0, ...numbers) + 1}`;
}

function firstFreeSlot(board: PanelBoard, railId: string, width: number): number | null {
  const rail = board.rails.find((item) => item.id === railId);
  if (!rail) return null;
  const taken = board.devices.filter((device) => device.railId === railId && device.layout?.host !== 'plate');
  const free = (index: number) => !taken.some((device) => rangesOverlap(index, width, device.moduleIndex, device.widthModules))
    && !(rail.reservedRanges ?? []).some((reserve) => rangesOverlap(index, width, reserve.start, reserve.width));
  if (board.mountDirection === 'ltr') {
    for (let index = rail.modules - width; index >= 0; index -= 1) {
      if (free(index)) return index;
    }
    return null;
  }
  for (let index = 0; index <= rail.modules - width; index += 1) {
    if (free(index)) return index;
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
  readonly kiloAmps?: number | null;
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
      kiloAmps: input.kiloAmps ?? null,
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

export function duplicateDevices(document: PanelDocument, deviceIds: readonly string[]): CommandResult {
  let current = document;
  let placed = 0;
  for (const id of deviceIds) {
    const result = duplicateDevice(current, id);
    if (!result.ok) continue;
    current = result.document;
    placed += 1;
  }
  if (placed === 0) return { ok: false, document, message: 'אין מקום פנוי על המסילה' };
  return { ok: true, document: current };
}

export function updateDevices(
  document: PanelDocument,
  deviceIds: readonly string[],
  patch: { rating?: Partial<PanelDevice['rating']>; circuitId?: string | null },
): CommandResult {
  const ids = new Set(deviceIds);
  const board = activeBoard(document);
  const devices = board.devices.map((device) => {
    if (!ids.has(device.id)) return device;
    return {
      ...device,
      circuitId: patch.circuitId === undefined ? device.circuitId : patch.circuitId,
      rating: patch.rating ? { ...device.rating, ...patch.rating } : device.rating,
    };
  });
  return commitBoard(document, { ...board, devices });
}

export function updateCircuit(
  document: PanelDocument,
  circuitId: string,
  patch: Partial<Omit<PanelCircuit, 'id'>>,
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
  const originals = board.devices.filter((item) => item.circuitId === circuitId && item.shared !== true && !deviceSharedWithOthers(board, item.id, circuitId));
  const idMap = new Map<string, string>();
  for (const device of originals) {
    const placed = duplicateDevice(next, device.id);
    if (!placed.ok) return placed;
    const copied = activeBoard(placed.document).devices.at(-1);
    if (!copied) return placed;
    idMap.set(device.id, copied.id);
    const updated = updateDevice(placed.document, copied.id, { circuitId: copyId, sectionId: device.sectionId });
    if (!updated.ok) return updated;
    next = updated.document;
  }
  const links = board.links.flatMap((link) => {
    const toDeviceId = idMap.get(link.toDeviceId);
    if (!toDeviceId) return [];
    const mappedFrom = idMap.get(link.fromId);
    if (!mappedFrom && link.fromKind === 'device') return [];
    return [{ ...link, id: newId('link'), fromId: mappedFrom ?? link.fromId, toDeviceId }];
  });
  const sheets = (board.sheets ?? []).filter((sheet) => sheet.circuitId === circuitId).map((sheet) => ({
    ...sheet,
    id: newId('sheet'),
    circuitId: copyId,
  }));
  const bindings = (circuit.bindings ?? []).flatMap((binding) => {
    const deviceId = idMap.get(binding.deviceId);
    if (!deviceId) return [];
    return [{ ...binding, bindingId: newId('bind'), deviceId }];
  });
  const withBindings = replaceBoard(next, {
    ...activeBoard(next),
    circuits: activeBoard(next).circuits.map((item) => (item.id === copyId ? { ...item, bindings, sharedControlDeviceId: null } : item)),
  });
  const copiedBoard = activeBoard(withBindings);
  return {
    ok: true,
    document: replaceBoard(withBindings, {
      ...copiedBoard,
      links: [...copiedBoard.links, ...links],
      sheets: [...(copiedBoard.sheets ?? []), ...sheets],
    }),
  };
}

export function discardCircuitRecord(document: PanelDocument, circuitId: string, adoptSheetsTo: string | null): CommandResult {
  const board = activeBoard(document);
  if (!board.circuits.some((circuit) => circuit.id === circuitId)) return { ok: false, document, message: 'המעגל לא נמצא' };
  const sheets = (board.sheets ?? []).flatMap((sheet) => {
    if (sheet.circuitId !== circuitId) return [sheet];
    if (!adoptSheetsTo) return [];
    return [{ ...sheet, circuitId: adoptSheetsTo }];
  });
  return {
    ok: true,
    document: replaceBoard(document, {
      ...board,
      circuits: board.circuits.filter((circuit) => circuit.id !== circuitId),
      sheets,
    }),
  };
}

export function deleteCircuit(document: PanelDocument, circuitId: string): CommandResult {
  const board = activeBoard(document);
  const circuit = board.circuits.find((item) => item.id === circuitId);
  if (!circuit) return { ok: false, document, message: 'המעגל לא נמצא' };
  const owned = board.devices.filter((device) => device.circuitId === circuitId);
  const keptIds = new Set(owned.filter((device) => device.shared === true || deviceSharedWithOthers(board, device.id, circuitId)).map((device) => device.id));
  const removedIds = new Set(owned.filter((device) => !keptIds.has(device.id)).map((device) => device.id));
  return commitBoard(document, {
    ...board,
    circuits: board.circuits.filter((item) => item.id !== circuitId),
    devices: board.devices.flatMap((device) => {
      if (removedIds.has(device.id)) return [];
      if (keptIds.has(device.id)) return [{ ...device, circuitId: null, shared: true }];
      return [device];
    }),
    links: board.links.filter((link) => !removedIds.has(link.toDeviceId) && !removedIds.has(link.fromId)),
    sheets: (board.sheets ?? []).filter((sheet) => sheet.circuitId !== circuitId),
    schematic: board.schematic ? {
      ...board.schematic,
      symbols: board.schematic.symbols.map((symbol) => (symbol.deviceId && removedIds.has(symbol.deviceId) ? { ...symbol, deviceId: null } : symbol)),
    } : board.schematic,
  });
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

export interface FeedStep {
  readonly toDeviceId: string;
  readonly fromId: string;
  readonly fromKind: FeedLink['fromKind'];
}

/** One history step for a whole group. Physical position is not a feed. */
export function setPowerFeeds(document: PanelDocument, steps: readonly FeedStep[]): CommandResult {
  const board = activeBoard(document);
  let links = [...board.links];
  for (const step of steps) {
    if (step.fromKind === 'device' && step.fromId === step.toDeviceId) continue;
    if (!board.devices.some((device) => device.id === step.toDeviceId)) continue;
    links = links.filter((link) => !(link.toDeviceId === step.toDeviceId && link.role === 'power'));
    links.push({ id: newId('link'), fromId: step.fromId, fromKind: step.fromKind, toDeviceId: step.toDeviceId, role: 'power' });
  }
  return commitBoard(document, { ...board, links });
}

export function clearPowerFeeds(document: PanelDocument, deviceIds: readonly string[]): CommandResult {
  const board = activeBoard(document);
  const ids = new Set(deviceIds);
  return commitBoard(document, {
    ...board,
    links: board.links.filter((link) => !(link.role === 'power' && ids.has(link.toDeviceId))),
  });
}

/** Devices reached by walking power links from a supply source. */
export function supplyReach(document: PanelDocument): Set<string> {
  const board = activeBoard(document);
  const children = new Map<string, string[]>();
  for (const link of board.links) {
    if (link.role !== 'power') continue;
    const list = children.get(link.fromId) ?? [];
    list.push(link.toDeviceId);
    children.set(link.fromId, list);
  }
  const seen = new Set<string>();
  const queue = document.sources.map((source) => source.id);
  while (queue.length > 0) {
    const id = queue.pop();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    for (const child of children.get(id) ?? []) queue.push(child);
  }
  return seen;
}

export function devicesWithoutSupply(document: PanelDocument): PanelDevice[] {
  const reach = supplyReach(document);
  return activeBoard(document).devices.filter((device) => !reach.has(device.id));
}

/**
 * A proposal only. Nothing is written until the user confirms.
 * One protector receives the unfed MCBs.
 * Several protectors split those MCBs by placement order into editable groups.
 * Placement is only a draft grouping. It is not a verified connection.
 */
export function suggestPowerFeeds(document: PanelDocument): { summary: string; steps: FeedStep[] } | null {
  const board = activeBoard(document);
  const fed = new Set(board.links.filter((link) => link.role === 'power').map((link) => link.toDeviceId));
  const mains = board.devices.filter((device) => familyOf(device) === 'main');
  const protectors = board.devices.filter((device) => familyOf(device) === 'rcd' || familyOf(device) === 'rcbo');
  const branches = board.devices.filter((device) => familyOf(device) === 'mcb' && !device.libraryItemId.startsWith('plate-generic'));
  const source = document.sources.length === 1 ? document.sources[0] : null;
  const main = mains.length === 1 ? mains[0] : null;
  const protector = protectors.length === 1 ? protectors[0] : null;
  const steps: FeedStep[] = [];
  if (main && source && !fed.has(main.id)) steps.push({ toDeviceId: main.id, fromId: source.id, fromKind: 'source' });
  if (protector && main && !fed.has(protector.id)) steps.push({ toDeviceId: protector.id, fromId: main.id, fromKind: 'device' });
  if (protector && !main && source && !fed.has(protector.id)) steps.push({ toDeviceId: protector.id, fromId: source.id, fromKind: 'source' });
  if (protectors.length > 1) {
    const parentId = main?.id ?? source?.id ?? null;
    const parentKind = main ? 'device' as const : 'source' as const;
    if (parentId) {
      for (const item of protectors) {
        if (fed.has(item.id) || item.id === parentId) continue;
        steps.push({ toDeviceId: item.id, fromId: parentId, fromKind: parentKind });
      }
    }
    const railOrder = new Map(board.rails.map((rail) => [rail.id, rail.order]));
    const open = branches
      .filter((branch) => !fed.has(branch.id))
      .sort((a, b) => (railOrder.get(a.railId) ?? 0) - (railOrder.get(b.railId) ?? 0) || a.moduleIndex - b.moduleIndex);
    const size = Math.ceil(open.length / protectors.length);
    protectors.forEach((item, index) => {
      for (const branch of open.slice(index * size, (index + 1) * size)) {
        steps.push({ toDeviceId: branch.id, fromId: item.id, fromKind: 'device' });
      }
    });
  }
  const parent = protector ?? (protectors.length === 0 ? main : null);
  if (parent) {
    for (const branch of branches) {
      if (fed.has(branch.id) || branch.id === parent.id) continue;
      steps.push({ toDeviceId: branch.id, fromId: parent.id, fromKind: 'device' });
    }
  }
  if (!parent && protectors.length === 0 && source) {
    for (const branch of branches) {
      if (fed.has(branch.id)) continue;
      steps.push({ toDeviceId: branch.id, fromId: source.id, fromKind: 'source' });
    }
  }
  if (steps.length === 0) return null;
  const summary = protectors.length > 1
    ? 'טיוטה: ראשי, ואז מגן לכל קבוצה לפי סדר ההצבה. אפשר לערוך לפני האישור. המיקום אינו חיבור מאומת.'
    : protector
      ? 'טיוטה: מקור, מפסק ראשי, מפסק מגן, וכל המא״זים בלי הזנה. אפשר לערוך לפני האישור.'
      : 'טיוטה: מקור, מפסק ראשי, ופס חלוקה אל המא״זים בלי הזנה. אפשר לערוך לפני האישור.';
  return { summary, steps };
}

/** In-memory proposal used to draw a draft schematic. It is not saved. */
export function draftFeedDocument(document: PanelDocument): PanelDocument | null {
  const base = document.sources.length === 0
    ? { ...document, sources: [{ id: 'draft-src', kind: 'grid' as const, name: 'מקור' }] }
    : document;
  const proposal = suggestPowerFeeds(base);
  if (!proposal) return null;
  const applied = setPowerFeeds(base, proposal.steps);
  return applied.ok ? applied.document : null;
}

export function setSupplyCable(document: PanelDocument, cable: string): CommandResult {
  const current = document.sources[0];
  if (!current) return { ok: false, document, message: 'קודם מגדירים מקור הזנה.' };
  const trimmed = cable.trim();
  return { ok: true, document: { ...document, sources: [{ ...current, cable: trimmed || null }, ...document.sources.slice(1)] } };
}

export function setSupplyVoltage(document: PanelDocument, voltage: string): CommandResult {
  const current = document.sources[0];
  if (!current) return { ok: false, document, message: 'קודם מגדירים מקור הזנה.' };
  const trimmed = voltage.trim();
  return { ok: true, document: { ...document, sources: [{ ...current, voltage: trimmed || null }, ...document.sources.slice(1)] } };
}

export function setSupplySource(document: PanelDocument, name: string): CommandResult {
  const trimmed = name.trim();
  const board = activeBoard(document);
  if (!trimmed) {
    const source = document.sources[0];
    if (source && board.links.some((link) => link.fromId === source.id)) {
      return { ok: false, document, message: 'יש אביזרים שמחוברים למקור. נתקו אותם לפני המחיקה.' };
    }
    return { ok: true, document: { ...document, sources: document.sources.slice(1) } };
  }
  const current = document.sources[0];
  const source = current
    ? { ...current, name: trimmed }
    : { id: newId('src'), kind: 'grid' as const, name: trimmed };
  return { ok: true, document: { ...document, sources: current ? [source, ...document.sources.slice(1)] : [source] } };
}

export function toggleBusbar(document: PanelDocument, name: string): CommandResult {
  const board = activeBoard(document);
  const exists = board.busbars.some((bar) => bar.name === name);
  const busbars = exists
    ? board.busbars.filter((bar) => bar.name !== name)
    : [...board.busbars, { id: newId('bus'), name }];
  return commitBoard(document, { ...board, busbars });
}

export function enclosureNotes(document: PanelDocument): { label: string; quantity: number }[] {
  const many = document.boards.length > 1;
  const grouped = new Map<string, number>();
  const push = (label: string) => grouped.set(label, (grouped.get(label) ?? 0) + 1);
  for (const board of document.boards) {
    const prefix = many ? `${board.name} - ` : '';
    if (board.rails.length > 0) {
      const modules = board.rails[0]?.modules ?? 0;
      const uniform = board.rails.every((rail) => rail.modules === modules);
      push(prefix + (uniform ? `ארון ${board.rails.length} שורות × ${modules} מודולים` : `ארון ${board.rails.length} מסילות`));
    }
    for (const bar of board.busbars) {
      const sized = bar.wMm != null && bar.hMm != null ? ` ${bar.wMm}×${bar.hMm} מ״מ, מידה משוערת` : '';
      push(`${prefix}${bar.name}${sized}`);
    }
    for (const duct of board.industrial?.ducts ?? []) {
      push(`${prefix}תעלת חיווט ${duct.wMm}×${duct.hMm} מ״מ, מידה משוערת`);
    }
  }
  return [...grouped].map(([label, quantity]) => ({ label, quantity }));
}

export function moveDevices(
  document: PanelDocument,
  placements: readonly { id: string; railId: string; moduleIndex: number }[],
): CommandResult {
  const board = activeBoard(document);
  const map = new Map(placements.map((item) => [item.id, item]));
  const devices = board.devices.map((device) => {
    const next = map.get(device.id);
    return next ? { ...device, railId: next.railId, moduleIndex: next.moduleIndex } : device;
  });
  return commitBoard(document, { ...board, devices });
}

function slotFrom(board: PanelBoard, width: number, preferredRailId?: string): { railId: string; moduleIndex: number } | null {
  const rails = [...board.rails].sort((a, b) => a.order - b.order);
  const start = preferredRailId ? Math.max(0, rails.findIndex((rail) => rail.id === preferredRailId)) : 0;
  const ordered = start > 0 ? [...rails.slice(start), ...rails.slice(0, start)] : rails;
  for (const rail of ordered) {
    const moduleIndex = firstFreeSlot(board, rail.id, width);
    if (moduleIndex != null) return { railId: rail.id, moduleIndex };
  }
  return null;
}

/** Places several copies in one document update. The screen stores that as one undo step. */
export function placeCopies(document: PanelDocument, input: PlaceInput, count: number): CommandResult {
  const requested = Math.max(1, Math.min(40, Math.floor(count) || 1));
  let current = document;
  for (let index = 0; index < requested; index += 1) {
    const board = activeBoard(current);
    const explicit = index === 0 && input.railId != null && input.moduleIndex != null;
    const slot = explicit
      ? { railId: input.railId as string, moduleIndex: input.moduleIndex as number }
      : slotFrom(board, input.widthModules, input.railId);
    if (!slot) {
      if (index === 0) return { ok: false, document, message: 'אין מקום פנוי בארון' };
      return { ok: true, document: current };
    }
    const result = placeDevice(current, { ...input, railId: slot.railId, moduleIndex: slot.moduleIndex, tag: undefined });
    if (!result.ok) return index === 0 ? result : { ok: true, document: current };
    current = result.document;
  }
  return { ok: true, document: current };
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
