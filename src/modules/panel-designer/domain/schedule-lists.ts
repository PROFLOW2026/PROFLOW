import { activeBoard, boardsInOrder } from './document';
import { familyOf } from './catalog';
import { circuitRecordState, circuitStateLabel, incomingFeed } from './feed-structure';
import { circuitDisplayNumber } from './schedule';
import type { PanelBoard, PanelDocument } from './types';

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

function reachedOn(document: PanelDocument, board: PanelBoard): Set<string> {
  const children = new Map<string, string[]>();
  for (const bar of board.busbars) {
    if (!bar.fedFromId) continue;
    const list = children.get(bar.fedFromId) ?? [];
    list.push(bar.id);
    children.set(bar.fedFromId, list);
  }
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

function linkFromLabel(document: PanelDocument, board: PanelBoard, link: PanelBoard['links'][number]): string {
  if (link.fromKind === 'source') return document.sources.find((source) => source.id === link.fromId)?.name ?? link.fromId;
  if (link.fromKind === 'busbar') return board.busbars.find((bar) => bar.id === link.fromId)?.name ?? link.fromId;
  return board.devices.find((device) => device.id === link.fromId)?.tag ?? link.fromId;
}

export function scheduleTable(document: PanelDocument, kind: ScheduleExportKind, scope?: string | ScheduleQuery | null, layout: 'full' | 'sheet' = 'full'): ScheduleTable {
  const query = asQuery(scope);
  const table = scheduleTableRows(document, kind, query, layout);
  return projectColumns(table, query.columns);
}

function scheduleTableRows(document: PanelDocument, kind: ScheduleExportKind, query: ScheduleQuery, layout: 'full' | 'sheet' = 'full'): ScheduleTable {
  const boards = boardsOf(document, query.boardId);
  if (kind === 'circuits') {
    const sheet = layout === 'sheet';
    const single = sheet && boards.length === 1;
    const columns = single
      ? [
        { title: 'מספר', width: 48 },
        { title: 'תיאור', width: 84 },
        { title: 'כבל', width: 100 },
        { title: 'זרם', width: 32 },
        { title: 'שדה', width: 52 },
        { title: 'פחת', width: 58 },
        { title: 'פס', width: 48 },
        { title: 'מצב', width: 100 },
      ]
      : sheet
        ? [
          { title: 'לוח', width: 70 },
          { title: 'מספר', width: 40 },
          { title: 'תיאור', width: 58 },
          { title: 'כבל', width: 78 },
          { title: 'זרם', width: 28 },
          { title: 'שדה', width: 46 },
          { title: 'פחת', width: 54 },
          { title: 'פס', width: 46 },
          { title: 'מצב', width: 90 },
        ]
        : [
          { title: 'לוח', width: 70 },
          { title: 'מספר', width: 50 },
          { title: 'תיאור', width: 120 },
          { title: 'כבל', width: 80 },
          { title: 'זרם', width: 40 },
          { title: 'שדה', width: 70 },
          { title: 'פחת', width: 70 },
          { title: 'פס', width: 70 },
          { title: 'מצב', width: 90 },
        ];
    return {
      title: single ? `רשימת מעגלים — ${boards[0]?.name ?? ''}` : 'רשימת מעגלים',
      columns,
      rows: boards.flatMap((board) => {
        const reached = reachedOn(document, board);
        return board.circuits.filter((circuit) => circuit.listKind !== 'control' && circuit.planningRole !== 'supply' && inSection(query.sectionId, circuit.sectionId)).map((circuit, index) => [
          ...(single ? [] : [board.name]),
          circuitDisplayNumber(circuit, index),
          circuit.description || circuit.name,
          circuit.cable?.trim() || '',
          circuit.amps != null ? String(circuit.amps) : '',
          board.sections.find((section) => section.id === circuit.sectionId)?.name ?? '',
          circuit.rcdGroupKey?.trim() || '',
          circuit.busbarName?.trim() || '',
          circuitStateLabel(circuitRecordState(board, circuit, reached)),
        ]);
      }),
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
        { title: 'כבל', width: 110 },
        { title: 'מצב', width: 130 },
      ],
      rows: [
        ...boards.flatMap((board) => {
          const incoming = incomingFeed(document, board);
          if (!incoming) return [];
          return [[board.name, incoming.circuitNumber, incoming.cable ?? '', 'הזנה מלוח']];
        }),
        ...boards.flatMap((board) => {
          const reached = reachedOn(document, board);
          return board.circuits.filter((circuit) => circuit.cable?.trim() && inSection(query.sectionId, circuit.sectionId)).map((circuit, index) => [
            board.name,
            circuitDisplayNumber(circuit, index),
            circuit.cable?.trim() ?? '',
            circuitStateLabel(circuitRecordState(board, circuit, reached)),
          ]);
        }),
      ],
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
      { title: 'כבל', width: 120 },
    ],
      rows: [
      ...boards.flatMap((board) => {
        const incoming = incomingFeed(document, board);
        if (!incoming) return [];
        const from = [incoming.boardName, incoming.circuitNumber].filter(Boolean).join(' ');
        return [[board.name, from, board.name, incoming.circuitNumber ? 'מעגל הזנה' : 'לוח', incoming.cable ?? '']];
      }),
      ...boards.flatMap((board) => board.links.map((link) => [
        board.name,
        linkFromLabel(document, board, link),
        board.devices.find((device) => device.id === link.toDeviceId)?.tag ?? link.toDeviceId,
        link.draft ? `${link.role} טיוטה` : link.role,
        '',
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
