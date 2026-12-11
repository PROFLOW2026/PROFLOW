import { activeBoard, boardsInOrder } from './document';
import { familyOf } from './catalog';
import { circuitDisplayNumber } from './schedule';
import type { PanelDocument } from './types';

export type ScheduleExportKind = 'circuits' | 'controls' | 'cables' | 'terminals' | 'feeds';

export interface ScheduleQuery {
  readonly boardId?: string | null;
  readonly sectionId?: string | null;
  readonly columns?: readonly string[];
  /** Independent list pages, including the circuit list, instead of the drawing sheet. */
  readonly asScheduleList?: boolean;
}

export interface ScheduleTable {
  readonly title: string;
  readonly columns: readonly { title: string; width: number }[];
  readonly rows: readonly (readonly string[])[];
}

function asQuery(scope?: string | ScheduleQuery | null): ScheduleQuery {
  if (!scope) return {};
  if (typeof scope === 'string') return { boardId: scope };
  return scope;
}

function boardsOf(document: PanelDocument, boardId?: string | null) {
  if (!boardId) return boardsInOrder(document).map((item) => activeBoard(item));
  return document.boards.filter((board) => board.id === boardId);
}

function inSection(sectionId: string | null | undefined, value: string | null | undefined): boolean {
  return !sectionId || value === sectionId;
}

function projectColumns(table: ScheduleTable, columns?: readonly string[]): ScheduleTable {
  if (!columns || columns.length === 0) return table;
  const indexes = table.columns
    .map((column, index) => (columns.includes(column.title) ? index : -1))
    .filter((index) => index >= 0);
  if (indexes.length === 0) return table;
  return {
    ...table,
    columns: indexes.map((index) => table.columns[index]!),
    rows: table.rows.map((row) => indexes.map((index) => row[index] ?? '')),
  };
}

export function scheduleTable(document: PanelDocument, kind: ScheduleExportKind, scope?: string | ScheduleQuery | null): ScheduleTable {
  const query = asQuery(scope);
  const table = scheduleTableRows(document, kind, query);
  return projectColumns(table, query.columns);
}

function scheduleTableRows(document: PanelDocument, kind: ScheduleExportKind, query: ScheduleQuery): ScheduleTable {
  const boards = boardsOf(document, query.boardId);
  if (kind === 'circuits') {
    return {
      title: 'רשימת מעגלים',
      columns: [
        { title: 'לוח', width: 70 },
        { title: 'מספר', width: 50 },
        { title: 'תיאור', width: 120 },
        { title: 'כבל', width: 80 },
        { title: 'זרם', width: 40 },
        { title: 'שדה', width: 60 },
      ],
      rows: boards.flatMap((board) => board.circuits.filter((circuit) => circuit.listKind !== 'control' && inSection(query.sectionId, circuit.sectionId)).map((circuit, index) => [
        board.name,
        circuitDisplayNumber(circuit, index),
        circuit.description || circuit.name,
        circuit.cable?.trim() || '',
        circuit.amps != null ? String(circuit.amps) : '',
        board.sections.find((section) => section.id === circuit.sectionId)?.name ?? '',
      ])),
    };
  }
  if (kind === 'controls') {
    return {
      title: 'רשימת פיקודים',
      columns: [
        { title: 'לוח', width: 70 },
        { title: 'מספר', width: 50 },
        { title: 'תיאור', width: 140 },
        { title: 'מעגל משויך', width: 70 },
      ],
      rows: boards.flatMap((board) => board.circuits.filter((circuit) => inSection(query.sectionId, circuit.sectionId) && (circuit.listKind === 'control' || (board.sheets ?? []).some((sheet) => sheet.circuitId === circuit.id))).map((circuit, index) => [
        board.name,
        circuitDisplayNumber(circuit, index),
        circuit.description || circuit.name,
        circuit.linkedCircuitNumber || '',
      ])),
    };
  }
  if (kind === 'cables') {
    return {
      title: 'רשימת כבלים',
      columns: [
        { title: 'לוח', width: 70 },
        { title: 'מספר', width: 50 },
        { title: 'כבל', width: 160 },
      ],
      rows: boards.flatMap((board) => board.circuits.filter((circuit) => circuit.cable?.trim() && inSection(query.sectionId, circuit.sectionId)).map((circuit, index) => [
        board.name,
        circuitDisplayNumber(circuit, index),
        circuit.cable?.trim() ?? '',
      ])),
    };
  }
  if (kind === 'terminals') {
    return {
      title: 'רשימת מהדקים',
      columns: [
        { title: 'לוח', width: 70 },
        { title: 'סימון', width: 50 },
        { title: 'תיאור', width: 160 },
      ],
      rows: boards.flatMap((board) => board.devices.filter((device) => inSection(query.sectionId, device.sectionId) && (familyOf(device) === 'terminal' || /מהדק/.test(device.rating.description))).map((device) => [
        board.name,
        device.tag,
        device.rating.description,
      ])),
    };
  }
  return {
    title: 'רשימת הזנות',
    columns: [
      { title: 'לוח', width: 80 },
      { title: 'ממנו', width: 80 },
      { title: 'אליו', width: 80 },
      { title: 'תפקיד', width: 60 },
    ],
    rows: [
      ...boards.filter((board) => board.fedFromBoardId).map((board) => [
        board.name,
        document.boards.find((item) => item.id === board.fedFromBoardId)?.name ?? board.fedFromBoardId ?? '',
        board.name,
        'לוח',
      ]),
      ...boards.flatMap((board) => board.links.map((link) => [
        board.name,
        link.fromKind === 'source' ? (document.sources.find((source) => source.id === link.fromId)?.name ?? link.fromId) : (board.devices.find((device) => device.id === link.fromId)?.tag ?? link.fromId),
        board.devices.find((device) => device.id === link.toDeviceId)?.tag ?? link.toDeviceId,
        link.draft ? `${link.role} טיוטה` : link.role,
      ])),
    ],
  };
}

export function scheduleCsv(table: ScheduleTable): string {
  const lines = [
    table.columns.map((column) => column.title).join('\t'),
    ...table.rows.map((row) => row.join('\t')),
  ];
  return `\uFEFF${lines.join('\n')}`;
}
