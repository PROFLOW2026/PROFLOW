import { activeBoard, newId } from './document';
import type { BoardKind, PanelBoard, PanelDocument, PanelRail } from './types';
import { PANEL_SCHEMA_VERSION } from './types';

export interface CabinetInput {
  readonly name: string;
  readonly kind: BoardKind;
  readonly rows: number;
  readonly modules: number;
  readonly fields: number;
  readonly sourceName?: string;
  readonly projectId?: string | null;
  readonly projectName?: string | null;
}

const KINDS: readonly BoardKind[] = ['apartment', 'floor', 'main', 'public', 'parking', 'pumps', 'lighting', 'custom'];

export function boardKinds(): readonly BoardKind[] {
  return KINDS;
}

export function boardKindLabel(kind: BoardKind): string {
  const labels: Record<BoardKind, string> = {
    apartment: 'דירה',
    floor: 'קומה',
    main: 'ראשי',
    public: 'ציבורי',
    parking: 'חניון',
    pumps: 'משאבות',
    lighting: 'תאורה',
    custom: 'מותאם',
  };
  return labels[kind];
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function emptyBoard(input: { name: string; kind: BoardKind; rows: number; modules: number; fields: number }): PanelBoard {
  const fields = clamp(input.fields, 1, 8);
  const rows = clamp(input.rows, 1, 24);
  const modules = clamp(input.modules, 4, 36);
  const sections = Array.from({ length: fields }, (_, index) => ({
    id: newId('section'),
    name: fields === 1 ? 'שדה 1' : `שדה ${index + 1}`,
    order: index,
  }));
  const rails: PanelRail[] = sections.flatMap((section) =>
    Array.from({ length: rows }, (_, index) => ({
      id: newId('rail'),
      sectionId: section.id,
      order: index,
      modules,
    })),
  );
  return {
    id: newId('panel'),
    name: input.name.trim() || 'לוח חדש',
    kind: input.kind,
    sections,
    rails,
    busbars: [],
    devices: [],
    circuits: [],
    links: [],
    location: null,
    drawingNumber: null,
    revision: null,
    fedFromBoardId: null,
    sheets: [],
  };
}

/** A new board has an empty cabinet. No sample devices or circuits. */
export function emptyPanelDocument(input: CabinetInput): PanelDocument {
  const board = emptyBoard(input);
  const sourceName = input.sourceName?.trim();
  return {
    schemaVersion: PANEL_SCHEMA_VERSION,
    id: newId('board'),
    name: board.name,
    projectId: input.projectId ?? null,
    projectName: input.projectName?.trim() || null,
    drawingNumber: null,
    revision: 'A',
    sources: sourceName ? [{ id: newId('src'), kind: 'grid', name: sourceName }] : [],
    approvals: {},
    boards: [board],
  };
}

export function cabinetSize(document: PanelDocument): { rows: number; modules: number; fields: number } {
  const board = activeBoard(document);
  if (!board) return { rows: 1, modules: 12, fields: 1 };
  const fields = board.sections.length || 1;
  const first = board.sections[0];
  const rails = first ? board.rails.filter((rail) => rail.sectionId === first.id) : board.rails;
  return {
    fields,
    rows: Math.max(1, rails.length),
    modules: rails[0]?.modules ?? board.rails[0]?.modules ?? 12,
  };
}

/**
 * Rebuilds the cabinet. Devices that would fall off a rail stay where they are
 * and the change is rejected. Nothing is deleted to make the cabinet smaller.
 */
export function resizeCabinet(
  document: PanelDocument,
  rows: number,
  modules: number,
  fields: number,
): { ok: true; document: PanelDocument } | { ok: false; document: PanelDocument; message: string } {
  const board = activeBoard(document);
  if (!board) return { ok: false, document, message: 'אין לוח' };
  const nextFields = clamp(fields, 1, 8);
  const nextRows = clamp(rows, 1, 24);
  const nextModules = clamp(modules, 4, 36);
  const sections = Array.from({ length: nextFields }, (_, index) => board.sections[index] ?? {
    id: newId('section'),
    name: `שדה ${index + 1}`,
    order: index,
  });
  const rails: PanelRail[] = sections.flatMap((section, sectionIndex) => {
    const existing = board.rails.filter((rail) => rail.sectionId === section.id);
    return Array.from({ length: nextRows }, (_, index) => existing[index] ?? {
      id: newId('rail'),
      sectionId: sections[sectionIndex]!.id,
      order: index,
      modules: nextModules,
    });
  }).map((rail) => ({ ...rail, modules: nextModules, order: rail.order }));
  const railIds = new Set(rails.map((rail) => rail.id));
  const lost = board.devices.find((device) => !railIds.has(device.railId) || device.moduleIndex + device.widthModules > nextModules);
  if (lost) {
    return { ok: false, document, message: `${lost.tag} לא נכנס בארון החדש. הזיזו אותו לפני הקטנה.` };
  }
  const nextBoard: PanelBoard = { ...board, sections, rails };
  return { ok: true, document: { ...document, boards: document.boards.map((item) => (item.id === board.id ? nextBoard : item)) } };
}

/** A saved copy with fresh ids so it does not overwrite the source board. */
export function duplicatePanelDocument(document: PanelDocument, name?: string): PanelDocument {
  const raw = structuredClone(document) as PanelDocument;
  const deviceMap = new Map<string, string>();
  const sourceMap = new Map<string, string>();
  const circuitMap = new Map<string, string>();
  const boardMap = new Map(raw.boards.map((board) => [board.id, newId('panel')]));
  raw.sources.forEach((source) => sourceMap.set(source.id, newId('src')));
  const boards = raw.boards.map((board) => {
    const sectionMap = new Map(board.sections.map((section) => [section.id, newId('section')]));
    const railMap = new Map(board.rails.map((rail) => [rail.id, newId('rail')]));
    board.devices.forEach((device) => deviceMap.set(device.id, newId('dev')));
    board.circuits.forEach((circuit) => circuitMap.set(circuit.id, newId('cir')));
    return {
      ...board,
      id: boardMap.get(board.id)!,
      fedFromBoardId: board.fedFromBoardId ? boardMap.get(board.fedFromBoardId) ?? null : board.fedFromBoardId,
      sections: board.sections.map((section) => ({ ...section, id: sectionMap.get(section.id)! })),
      rails: board.rails.map((rail) => ({ ...rail, id: railMap.get(rail.id)!, sectionId: sectionMap.get(rail.sectionId) ?? rail.sectionId })),
      devices: board.devices.map((device) => ({
        ...device,
        id: deviceMap.get(device.id)!,
        sectionId: sectionMap.get(device.sectionId) ?? device.sectionId,
        railId: railMap.get(device.railId) ?? device.railId,
        circuitId: device.circuitId ? circuitMap.get(device.circuitId) ?? null : null,
      })),
      circuits: board.circuits.map((circuit) => ({ ...circuit, id: circuitMap.get(circuit.id)! })),
      links: board.links.map((link) => ({
        ...link,
        id: newId('link'),
        fromId: link.fromKind === 'source' ? sourceMap.get(link.fromId) ?? link.fromId : deviceMap.get(link.fromId) ?? link.fromId,
        toDeviceId: deviceMap.get(link.toDeviceId) ?? link.toDeviceId,
      })),
    };
  });
  const title = name?.trim() || `${document.name} עותק`;
  return {
    ...raw,
    id: newId('board'),
    name: title,
    activeBoardId: raw.activeBoardId ? boardMap.get(raw.activeBoardId) ?? null : raw.activeBoardId,
    boards: boards.map((board) => ({ ...board, name: title })),
  };
}
