import { cabinetSize, emptyBoard } from './cabinet';
import { activeBoard, newId, type CommandResult } from './document';
import type { BoardKind, PanelBoard, PanelDocument } from './types';

function withBoard(document: PanelDocument, board: PanelBoard): PanelDocument {
  return { ...document, boards: document.boards.map((item) => (item.id === board.id ? board : item)) };
}

export function selectBoard(document: PanelDocument, boardId: string): CommandResult {
  if (!document.boards.some((board) => board.id === boardId)) {
    return { ok: false, document, message: 'הלוח לא נמצא' };
  }
  return { ok: true, document: { ...document, activeBoardId: boardId } };
}

export function renameActiveBoard(document: PanelDocument, name: string): PanelDocument {
  const board = activeBoard(document);
  const next = withBoard(document, { ...board, name });
  return document.boards.length === 1 ? { ...next, name } : next;
}

export function updateActiveBoard(document: PanelDocument, patch: Partial<Pick<PanelBoard, 'kind' | 'location' | 'drawingNumber' | 'revision' | 'envelope' | 'mountDirection'>>): PanelDocument {
  const board = activeBoard(document);
  return withBoard(document, { ...board, ...patch });
}

export function addEmptyBoard(document: PanelDocument, name = 'לוח נוסף'): CommandResult {
  const size = cabinetSize(document);
  const board = emptyBoard({ name, kind: 'custom', rows: size.rows, modules: size.modules, fields: size.fields });
  return { ok: true, document: { ...document, activeBoardId: board.id, boards: [...document.boards, board] } };
}

export function deleteBoard(document: PanelDocument, boardId: string): CommandResult {
  if (document.boards.length < 2) return { ok: false, document, message: 'המסמך חייב להכיל לוח אחד לפחות' };
  const boards = document.boards
    .filter((board) => board.id !== boardId)
    .map((board) => (board.fedFromBoardId === boardId ? { ...board, fedFromBoardId: null } : board));
  const active = document.activeBoardId === boardId || activeBoard(document).id === boardId ? boards[0]?.id ?? null : document.activeBoardId;
  return { ok: true, document: { ...document, boards, activeBoardId: active } };
}

function cloneBoard(board: PanelBoard, name: string): PanelBoard {
  const sectionMap = new Map(board.sections.map((section) => [section.id, newId('section')]));
  const railMap = new Map(board.rails.map((rail) => [rail.id, newId('rail')]));
  const deviceMap = new Map(board.devices.map((device) => [device.id, newId('dev')]));
  const circuitMap = new Map(board.circuits.map((circuit) => [circuit.id, newId('cir')]));
  const busMap = new Map(board.busbars.map((bar) => [bar.id, newId('bus')]));
  const sheetMap = new Map((board.sheets ?? []).map((sheet) => [sheet.id, newId('sheet')]));
  const symbolMap = new Map((board.schematic?.symbols ?? []).map((symbol) => [symbol.id, newId('sym')]));
  return {
    ...board,
    id: newId('panel'),
    name,
    fedFromBoardId: null,
    sections: board.sections.map((section) => ({ ...section, id: sectionMap.get(section.id)! })),
    rails: board.rails.map((rail) => ({ ...rail, id: railMap.get(rail.id)!, sectionId: sectionMap.get(rail.sectionId) ?? rail.sectionId })),
    busbars: board.busbars.map((bar) => ({ ...bar, id: busMap.get(bar.id)! })),
    rcdGroups: (board.rcdGroups ?? []).map((group) => ({
      ...group,
      id: newId('rcd'),
      sectionId: group.sectionId ? sectionMap.get(group.sectionId) ?? group.sectionId : group.sectionId,
      busbarId: group.busbarId ? busMap.get(group.busbarId) ?? null : group.busbarId,
      deviceId: group.deviceId ? deviceMap.get(group.deviceId) ?? null : group.deviceId,
    })),
    devices: board.devices.map((device) => ({
      ...device,
      id: deviceMap.get(device.id)!,
      sectionId: sectionMap.get(device.sectionId) ?? device.sectionId,
      railId: railMap.get(device.railId) ?? device.railId,
      circuitId: device.circuitId ? circuitMap.get(device.circuitId) ?? null : null,
    })),
    circuits: board.circuits.map((circuit) => ({
      ...circuit,
      id: circuitMap.get(circuit.id)!,
      busbarId: circuit.busbarId ? busMap.get(circuit.busbarId) ?? circuit.busbarId : circuit.busbarId,
    })),
    links: board.links.map((link) => ({
      ...link,
      id: newId('link'),
      fromId: link.fromKind === 'device'
        ? deviceMap.get(link.fromId) ?? link.fromId
        : link.fromKind === 'busbar'
          ? busMap.get(link.fromId) ?? link.fromId
          : link.fromId,
      toDeviceId: deviceMap.get(link.toDeviceId) ?? link.toDeviceId,
    })),
    sheets: (board.sheets ?? []).map((sheet) => ({
      ...sheet,
      id: sheetMap.get(sheet.id)!,
      circuitId: circuitMap.get(sheet.circuitId) ?? sheet.circuitId,
    })),
    envelope: board.envelope ? {
      ...board.envelope,
      doorDevices: (board.envelope.doorDevices ?? []).map((device) => ({ ...device, id: newId('door') })),
    } : board.envelope,
    industrial: board.industrial ? {
      ...board.industrial,
      ducts: board.industrial.ducts.map((duct) => ({ ...duct, id: newId('duct') })),
    } : board.industrial,
    schematic: board.schematic ? {
      symbols: board.schematic.symbols.map((symbol) => ({
        ...symbol,
        id: symbolMap.get(symbol.id)!,
        sheetId: sheetMap.get(symbol.sheetId) ?? symbol.sheetId,
        deviceId: symbol.deviceId ? deviceMap.get(symbol.deviceId) ?? null : null,
      })),
      wires: board.schematic.wires.map((wire) => ({
        ...wire,
        id: newId('wire'),
        sheetId: sheetMap.get(wire.sheetId) ?? wire.sheetId,
        fromSymbolId: symbolMap.get(wire.fromSymbolId) ?? wire.fromSymbolId,
        toSymbolId: symbolMap.get(wire.toSymbolId) ?? wire.toSymbolId,
      })),
    } : board.schematic,
  };
}

export function duplicateBoard(document: PanelDocument, boardId?: string, name?: string): CommandResult {
  const source = document.boards.find((board) => board.id === (boardId ?? activeBoard(document).id));
  if (!source) return { ok: false, document, message: 'הלוח לא נמצא' };
  const copy = cloneBoard(source, name?.trim() || `${source.name} עותק`);
  return { ok: true, document: { ...document, activeBoardId: copy.id, boards: [...document.boards, copy] } };
}

/** Copies one board once per label. Used for apartments or floors. Feeds stay unset. */
export function duplicateTypical(document: PanelDocument, labels: readonly string[], boardId?: string): CommandResult {
  const names = labels.map((label) => label.trim()).filter(Boolean).slice(0, 40);
  if (names.length === 0) return { ok: false, document, message: 'אין שמות לשכפול' };
  const sourceId = boardId ?? activeBoard(document).id;
  let current = document;
  for (const label of names) {
    const result = duplicateBoard(current, sourceId, label);
    if (!result.ok) return result;
    current = result.document;
  }
  return { ok: true, document: current };
}

function wouldCycle(document: PanelDocument, boardId: string, fromBoardId: string): boolean {
  let cursor: string | null = fromBoardId;
  const seen = new Set<string>();
  while (cursor) {
    if (cursor === boardId || seen.has(cursor)) return true;
    seen.add(cursor);
    cursor = document.boards.find((board) => board.id === cursor)?.fedFromBoardId ?? null;
  }
  return false;
}

export function setBoardFeed(document: PanelDocument, boardId: string, fromBoardId: string | null): CommandResult {
  const board = document.boards.find((item) => item.id === boardId);
  if (!board) return { ok: false, document, message: 'הלוח לא נמצא' };
  if (fromBoardId && !document.boards.some((item) => item.id === fromBoardId)) {
    return { ok: false, document, message: 'לוח ההזנה לא נמצא' };
  }
  if (fromBoardId && wouldCycle(document, boardId, fromBoardId)) {
    return { ok: false, document, message: 'הזנה זו יוצרת מעגל בין לוחות' };
  }
  return { ok: true, document: withBoard(document, { ...board, fedFromBoardId: fromBoardId }) };
}

/** A scenario feed between boards. It is not a second copy of fedFromBoardId. */
export function addBoardScenarioFeed(
  document: PanelDocument,
  boardId: string,
  fromBoardId: string,
  scenarioIds: readonly string[] | null,
): CommandResult {
  const board = document.boards.find((item) => item.id === boardId);
  if (!board) return { ok: false, document, message: 'הלוח לא נמצא' };
  if (!document.boards.some((item) => item.id === fromBoardId)) return { ok: false, document, message: 'לוח ההזנה לא נמצא' };
  if (fromBoardId === boardId || wouldCycle(document, boardId, fromBoardId)) {
    return { ok: false, document, message: 'הזנה זו יוצרת מעגל בין לוחות' };
  }
  return {
    ok: true,
    document: withBoard(document, {
      ...board,
      boardFeeds: [...(board.boardFeeds ?? []), { id: newId('bfeed'), fromBoardId, scenarioIds }],
    }),
  };
}

export interface FeedTreeNode {
  readonly id: string;
  readonly name: string;
  readonly kind: BoardKind;
  readonly fedFromBoardId: string | null;
}

/** Only stored feed links. A board without a link is independent. */
export function feedTree(document: PanelDocument): readonly FeedTreeNode[] {
  return document.boards.map((board) => ({
    id: board.id,
    name: board.name,
    kind: board.kind,
    fedFromBoardId: board.fedFromBoardId && document.boards.some((item) => item.id === board.fedFromBoardId)
      ? board.fedFromBoardId
      : null,
  }));
}
