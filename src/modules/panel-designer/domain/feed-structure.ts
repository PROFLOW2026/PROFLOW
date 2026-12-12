import { familyOf, type DeviceFamily } from './catalog';
import { activeBoard, newId, structuralIssues, type CommandResult } from './document';
import { reconcileBusFeed } from './scenarios';
import type { PanelBoard, PanelCircuit, PanelDevice, PanelDocument, RcdGroup } from './types';

const METER_TEMPLATES = new Set(['energy', 'multimeter', 'ct', 'voltmeter', 'ammeter', 'phase-lamps', 'phase-loss', 'phase-sequence', 'voltage-relay']);

export function busRole(name: string): 'power' | 'neutral' | 'earth' {
  if (/אפס|neutral|\bn\b/i.test(name)) return 'neutral';
  if (/הארק|earth|\bpe\b/i.test(name)) return 'earth';
  return 'power';
}

export function isMeterTemplate(templateId: string | null | undefined): boolean {
  return Boolean(templateId && METER_TEMPLATES.has(templateId));
}

/** A main breaker is recognized by its role, including an MCCB whose text says it is the main. */
export function isMainDevice(device: PanelDevice): boolean {
  return device.libraryItemId === 'wizard-main' || /מפסק ראשי/.test(device.rating.description);
}

function isMain(device: PanelDevice): boolean {
  return isMainDevice(device);
}

function isProtection(device: PanelDevice): boolean {
  return device.libraryItemId === 'wizard-rcd' || device.libraryItemId === 'wizard-rcbo' || /מפסק מגן/.test(device.rating.description);
}

function powerBus(board: PanelBoard, busbarId: string | null | undefined, busbarName: string | null | undefined) {
  if (busbarId) {
    const byId = board.busbars.find((bar) => bar.id === busbarId);
    if (byId && (byId.role ?? busRole(byId.name)) === 'power') return byId;
  }
  const name = busbarName?.trim();
  if (!name) return null;
  return board.busbars.find((bar) => bar.name === name && (bar.role ?? busRole(bar.name)) === 'power') ?? null;
}

function unanimousMemberBus(board: PanelBoard, groupName: string) {
  const names = new Set(board.circuits
    .filter((circuit) => circuit.rcdGroupKey?.trim() === groupName && circuit.busbarName?.trim())
    .map((circuit) => circuit.busbarName!.trim()));
  if (names.size !== 1) return null;
  return powerBus(board, null, [...names][0]);
}

function unanimousMemberSection(board: PanelBoard, groupName: string): string | null {
  const ids = new Set(board.circuits
    .filter((circuit) => circuit.rcdGroupKey?.trim() === groupName && circuit.sectionId)
    .map((circuit) => circuit.sectionId!));
  if (ids.size !== 1) return null;
  return [...ids][0] ?? null;
}

/** Links only the supply the user placed: source, main, named buses, defined RCD devices, and control feeds. */
export function connectDefinedSupply(document: PanelDocument): PanelDocument {
  const board = activeBoard(document);
  const source = document.sources[0];
  const main = board.devices.find(isMain);
  const circuits = board.circuits.map((circuit) => {
    const bus = powerBus(board, circuit.busbarId, circuit.busbarName);
    return bus && circuit.busbarId !== bus.id ? { ...circuit, busbarId: bus.id } : circuit;
  });
  const linkedBoard: PanelBoard = { ...board, circuits };
  const links = [...board.links];
  const add = (fromId: string, fromKind: 'source' | 'device' | 'busbar', toDeviceId: string) => {
    if (!fromId || !toDeviceId || fromId === toDeviceId) return;
    if (links.some((link) => link.role === 'power' && link.toDeviceId === toDeviceId)) return;
    links.push({
      id: newId('link'),
      fromId,
      fromKind,
      toDeviceId,
      role: 'power',
      draft: true,
      note: 'הזנה לפי המבנה שהוגדר. טיוטה.',
    });
  };
  if (source && main) add(source.id, 'source', main.id);
  const groups: RcdGroup[] = [...(board.rcdGroups ?? [])];
  for (const device of board.devices.filter(isProtection)) {
    const circuit = circuits.find((item) => item.id === device.circuitId);
    const name = circuit?.rcdGroupKey?.trim() || circuit?.description?.trim() || device.rating.description;
    const bus = powerBus(linkedBoard, circuit?.busbarId, circuit?.busbarName) ?? unanimousMemberBus(linkedBoard, name);
    const sectionId = circuit?.sectionId ?? unanimousMemberSection(linkedBoard, name);
    const existing = groups.find((group) => group.deviceId === device.id);
    if (existing) {
      const index = groups.indexOf(existing);
      groups[index] = {
        ...existing,
        name,
        sectionId: sectionId ?? existing.sectionId,
        busbarId: bus?.id ?? existing.busbarId,
      };
    } else {
      groups.push({
        id: newId('rcd'),
        name,
        sectionId: sectionId ?? null,
        busbarId: bus?.id ?? null,
        deviceId: device.id,
        poles: device.poles,
        amps: device.rating.amps,
        residualMa: device.rating.residualMa,
        kind: device.libraryItemId === 'wizard-rcbo' ? 'rcbo' : 'rcd',
      });
    }
  }
  for (const group of groups) {
    if (!group.deviceId) continue;
    if (group.busbarId) {
      const skip = links.filter((link) => !(link.role === 'power' && link.toDeviceId === group.deviceId && link.fromId !== group.busbarId));
      links.length = 0;
      links.push(...skip);
      add(group.busbarId, 'busbar', group.deviceId);
      continue;
    }
    if (main) add(main.id, 'device', group.deviceId);
    else if (source) add(source.id, 'source', group.deviceId);
  }
  for (const circuit of circuits) {
    if (circuit.listKind !== 'control') continue;
    const device = board.devices.find((item) => item.circuitId === circuit.id);
    if (!device || isProtection(device)) continue;
    if (main) add(main.id, 'device', device.id);
    else if (source) add(source.id, 'source', device.id);
  }
  const busbars = board.busbars.map((bar) => {
    const role = bar.role ?? busRole(bar.name);
    if (role !== 'power') return { ...bar, role, fedFromId: null, fedFromKind: null };
    if (bar.fedFromId) return { ...bar, role };
    if (main) return { ...bar, role, fedFromId: main.id, fedFromKind: 'device' as const };
    if (source) return { ...bar, role, fedFromId: source.id, fedFromKind: 'source' as const };
    return { ...bar, role };
  });
  const nextBoard: PanelBoard = reconcileBusFeed({ ...linkedBoard, links, rcdGroups: groups, busbars });
  const next = { ...document, boards: document.boards.map((item) => (item.id === board.id ? nextBoard : item)) };
  if (structuralIssues(next).length > 0) return document;
  return next;
}

function groupOf(board: PanelBoard, circuit: PanelCircuit): RcdGroup | null {
  const key = circuit.rcdGroupKey?.trim();
  if (!key) return null;
  return (board.rcdGroups ?? []).find((group) => group.id === key || group.name === key) ?? null;
}

/**
 * The parent the user named. A named group or bus that is not on the board stays missing.
 * A circuit with neither uses the main breaker when one was defined, otherwise the source.
 */
export function supplyParentFor(document: PanelDocument, circuit: PanelCircuit): { id: string; kind: 'source' | 'device' | 'busbar' } | null {
  const board = activeBoard(document);
  const group = groupOf(board, circuit);
  if (circuit.rcdGroupKey?.trim()) {
    if (group?.deviceId && board.devices.some((device) => device.id === group.deviceId)) {
      return { id: group.deviceId, kind: 'device' };
    }
    return null;
  }
  const bus = powerBus(board, circuit.busbarId, circuit.busbarName);
  if (circuit.busbarName?.trim() || circuit.busbarId) {
    return bus ? { id: bus.id, kind: 'busbar' } : null;
  }
  const main = board.devices.find(isMain);
  if (main) return { id: main.id, kind: 'device' };
  const sourceId = circuit.sourceId ?? document.sources[0]?.id ?? null;
  return sourceId ? { id: sourceId, kind: 'source' } : null;
}

export type FeedGapKind = 'rcd' | 'busbar' | 'source' | 'control';

export interface FeedGap {
  readonly kind: FeedGapKind;
  readonly name: string;
  readonly circuitIds: readonly string[];
  readonly circuitNumbers: readonly string[];
}

const FEED_GAP_KEY = /^(פחת|פס|מקור|פיקוד):/;

export function isFeedGapKey(key: string): boolean {
  return FEED_GAP_KEY.test(key);
}

export function feedGapPrefix(kind: FeedGapKind): string {
  if (kind === 'rcd') return 'פחת';
  if (kind === 'busbar') return 'פס';
  if (kind === 'control') return 'פיקוד';
  return 'מקור';
}

function outgoingCircuit(circuit: PanelCircuit): boolean {
  return circuit.planningRole !== 'supply'
    && circuit.planningRole !== 'auxiliary'
    && circuit.listKind !== 'control'
    && circuit.reserve !== true
    && !isMeterTemplate(circuit.templateId);
}

/** Named feed links that the user required and the board does not contain. No device is created here. */
export function collectFeedGaps(document: PanelDocument): FeedGap[] {
  const board = activeBoard(document);
  const buckets = new Map<string, { kind: FeedGapKind; name: string; circuitIds: string[]; circuitNumbers: string[] }>();
  const add = (kind: FeedGapKind, name: string, circuit: PanelCircuit) => {
    const id = `${kind}:${name}`;
    const current = buckets.get(id) ?? { kind, name, circuitIds: [], circuitNumbers: [] };
    current.circuitIds.push(circuit.id);
    current.circuitNumbers.push(circuit.circuitNumber?.trim() || circuit.name);
    buckets.set(id, current);
  };
  const outgoing = board.circuits.filter(outgoingCircuit);
  for (const circuit of outgoing) {
    const rcd = circuit.rcdGroupKey?.trim();
    if (rcd) {
      const group = groupOf(board, circuit);
      if (!group?.deviceId || !board.devices.some((device) => device.id === group.deviceId)) add('rcd', rcd, circuit);
    }
    const busName = circuit.busbarName?.trim();
    if (busName || circuit.busbarId) {
      if (!powerBus(board, circuit.busbarId, circuit.busbarName)) add('busbar', busName || circuit.busbarId || 'פס', circuit);
    }
    const control = circuit.controlGroupKey?.trim();
    if (control && !sharedControlDeviceId(board, circuit)) add('control', control, circuit);
  }
  for (const circuit of outgoing) {
    if (circuit.sourceId && !document.sources.some((source) => source.id === circuit.sourceId)) add('source', 'מקור הזנה', circuit);
  }
  return [...buckets.values()];
}

export function sharedControlDeviceId(board: PanelBoard, circuit: PanelCircuit): string | null {
  if (circuit.sharedControlDeviceId && board.devices.some((device) => device.id === circuit.sharedControlDeviceId)) {
    return circuit.sharedControlDeviceId;
  }
  const key = circuit.controlGroupKey?.trim();
  if (!key) return null;
  const peer = board.circuits.find((item) => item.id !== circuit.id && item.controlGroupKey === key && item.sharedControlDeviceId);
  if (peer?.sharedControlDeviceId && board.devices.some((device) => device.id === peer.sharedControlDeviceId)) {
    return peer.sharedControlDeviceId;
  }
  const named = board.devices.find((device) => device.rating.description.trim() === key);
  return named?.id ?? null;
}

export type CircuitRecordState =
  | 'reserve'
  | 'supply'
  | 'auxiliary'
  | 'auxiliary-open'
  | 'built'
  | 'built-aux'
  | 'entry'
  | 'entry-open'
  | 'open-control'
  | 'partial'
  | 'unbuilt'
  | 'defined';

/** Control and indication devices. They are not the circuit's power chain. */
const CONTROL_ACCESSORY = new Set<DeviceFamily>([
  'timer', 'selector', 'pushbutton', 'estop', 'indicator', 'float', 'photocell', 'presence', 'relay', 'delay', 'buzzer', 'step', 'overload', 'terminal',
]);

const METER_GEAR = new Set<DeviceFamily>(['meter', 'ct', 'phasemonitor']);

function controlTemplateOpen(board: PanelBoard, circuit: PanelCircuit): boolean {
  return (board.sheets ?? []).some((sheet) => sheet.circuitId === circuit.id && (
    sheet.connectionsDefined === false || sheet.sourceNote.includes('החיבורים טרם הוגדרו')
  ));
}

export function circuitRecordState(board: PanelBoard, circuit: PanelCircuit, reached: ReadonlySet<string>): CircuitRecordState {
  if (circuit.reserve) return 'reserve';
  if (circuit.planningRole === 'supply' || circuit.listKind === 'control') return 'supply';
  const devices = board.devices.filter((device) => device.circuitId === circuit.id);
  if (circuit.planningRole === 'auxiliary' || isMeterTemplate(circuit.templateId)) {
    if (devices.length > 0 && !devices.some((device) => reached.has(device.id))) return 'auxiliary-open';
    return 'auxiliary';
  }
  if (devices.length === 0) return circuit.templateId ? 'unbuilt' : 'defined';
  if (circuit.rcdGroupKey?.trim() && !groupOf(board, circuit)?.deviceId) return 'partial';
  const power = devices.filter((device) => {
    const family = familyOf(device);
    return !CONTROL_ACCESSORY.has(family) && !METER_GEAR.has(family);
  });
  const reachedPower = power.filter((device) => reached.has(device.id));
  if (reachedPower.length === 0) return 'partial';
  const openControl = controlTemplateOpen(board, circuit);
  const auxOpen = devices.some((device) => METER_GEAR.has(familyOf(device)) && !reached.has(device.id));
  if (reachedPower.length < power.length) return openControl ? 'entry-open' : 'entry';
  if (openControl) return 'open-control';
  if (auxOpen) return 'built-aux';
  return 'built';
}

const STATE_LABEL: Record<CircuitRecordState, string> = {
  reserve: 'רזרבה',
  supply: 'ציוד ראשי',
  auxiliary: 'ציוד עזר',
  'auxiliary-open': 'ציוד נלווה לא מחובר',
  built: 'מחובר',
  'built-aux': 'מחובר, ציוד נלווה לא מחובר',
  entry: 'הזנה בכניסה',
  'entry-open': 'הזנה בכניסה, פיקוד חלקי',
  'open-control': 'פיקוד חלקי',
  partial: 'קשרים חסרים',
  unbuilt: 'לא נבנה',
  defined: 'הוגדר בלי ציוד',
};

export function circuitStateLabel(state: CircuitRecordState): string {
  return STATE_LABEL[state];
}

/** The circuit that feeds this board. Its cable is the only incoming cable. */
export function incomingFeed(document: PanelDocument, board: PanelBoard): { readonly boardName: string; readonly circuitNumber: string; readonly cable: string | null } | null {
  if (!board.fedFromBoardId) return null;
  const parent = document.boards.find((item) => item.id === board.fedFromBoardId);
  if (!parent) return null;
  const circuit = board.fedFromCircuitId ? parent.circuits.find((item) => item.id === board.fedFromCircuitId) : undefined;
  return {
    boardName: parent.name,
    circuitNumber: circuit?.circuitNumber?.trim() ?? '',
    cable: circuit?.cable?.trim() || null,
  };
}

/** Writes the sub-board incoming cable onto the feeding circuit. It does not store a second cable. */
export function setIncomingFeedCable(document: PanelDocument, boardId: string, cable: string): CommandResult {
  const board = document.boards.find((item) => item.id === boardId);
  if (!board?.fedFromBoardId || !board.fedFromCircuitId) {
    return { ok: false, document, message: 'הלוח אינו מוזן ממעגל בלוח אחר.' };
  }
  const trimmed = cable.trim();
  const parentId = board.fedFromBoardId;
  const circuitId = board.fedFromCircuitId;
  return {
    ok: true,
    document: {
      ...document,
      boards: document.boards.map((item) => (item.id === parentId
        ? { ...item, circuits: item.circuits.map((circuit) => (circuit.id === circuitId ? { ...circuit, cable: trimmed || null } : circuit)) }
        : item)),
    },
  };
}

/** Points a child board at the outgoing circuit the user named. */
export function assignNamedBoardFeeds(document: PanelDocument): PanelDocument {
  let boards = document.boards.map((board) => ({ ...board }));
  for (const board of boards) {
    for (const circuit of board.circuits) {
      const name = circuit.feedsBoardName?.trim();
      if (!name) continue;
      const childIndex = boards.findIndex((item) => item.name === name && item.id !== board.id);
      if (childIndex < 0) continue;
      boards = boards.map((item, index) => (index === childIndex
        ? { ...item, fedFromBoardId: board.id, fedFromCircuitId: circuit.id }
        : item));
    }
  }
  return { ...document, boards };
}
