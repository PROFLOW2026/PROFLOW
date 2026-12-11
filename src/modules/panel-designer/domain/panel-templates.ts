import { apartmentBoardDocument } from './apartment';
import { emptyPanelDocument, structuralPanelTemplate } from './cabinet';
import { addScheduleRow } from './schedule';
import type { BoardKind, PanelDocument, ScheduleListKind } from './types';

export interface ExampleRow {
  readonly description: string;
  readonly templateId: string;
  readonly listKind?: ScheduleListKind;
}

export interface ExamplePanel {
  readonly id: string;
  readonly title: string;
  readonly kind: BoardKind;
  readonly rows: readonly ExampleRow[];
}

/** Example rows use an existing circuit family. Current is left empty for the user. */
export const EXAMPLE_PANELS: readonly ExamplePanel[] = [
  {
    id: 'public',
    title: 'לוח ציבורי',
    kind: 'public',
    rows: [
      { description: 'תאורת שטחים', templateId: 'public-light' },
      { description: 'תאורה', templateId: 'light-direct' },
      { description: 'שקעים', templateId: 'power-1' },
      { description: 'חיווי', templateId: 'pilot', listKind: 'control' },
    ],
  },
  {
    id: 'lighting',
    title: 'לוח תאורה',
    kind: 'lighting',
    rows: [
      { description: 'תאורה פנימית', templateId: 'light-direct' },
      { description: 'תאורת חוץ', templateId: 'outdoor' },
      { description: 'חיישן אור', templateId: 'photocell' },
      { description: 'קבוצות תאורה', templateId: 'light-groups' },
    ],
  },
  {
    id: 'parking',
    title: 'לוח חניון',
    kind: 'parking',
    rows: [
      { description: 'תאורת חניון', templateId: 'parking-light' },
      { description: 'כוח', templateId: 'power-3' },
      { description: 'תאורה', templateId: 'light-direct' },
    ],
  },
  {
    id: 'pumps',
    title: 'לוח משאבות',
    kind: 'pumps',
    rows: [
      { description: 'משאבה', templateId: 'pump' },
      { description: 'מצוף', templateId: 'pump-float', listKind: 'control' },
      { description: 'בורר', templateId: 'pump-selector', listKind: 'control' },
    ],
  },
  {
    id: 'hvac',
    title: 'לוח מיזוג',
    kind: 'hvac',
    rows: [
      { description: 'מיזוג', templateId: 'hvac' },
      { description: 'הזנה', templateId: 'power-3' },
    ],
  },
  {
    id: 'office',
    title: 'לוח משרדים',
    kind: 'office',
    rows: [
      { description: 'תאורה', templateId: 'light-direct' },
      { description: 'שקעים', templateId: 'power-1' },
      { description: 'מיזוג', templateId: 'hvac' },
    ],
  },
  {
    id: 'power',
    title: 'לוח כוח',
    kind: 'main',
    rows: [
      { description: 'מעגל חד־פאזי', templateId: 'power-1' },
      { description: 'מעגל תלת־פאזי', templateId: 'power-3' },
      { description: 'הזנה ללוח משנה', templateId: 'subfeed' },
      { description: 'מפסק יצוק', templateId: 'mccb' },
    ],
  },
  {
    id: 'industrial',
    title: 'לוח תעשייתי',
    kind: 'industrial',
    rows: [
      { description: 'הזנה', templateId: 'mccb' },
      { description: 'כוח', templateId: 'power-3' },
      { description: 'משאבה', templateId: 'pump' },
      { description: 'הפעלה והפסקה', templateId: 'start-stop', listKind: 'control' },
    ],
  },
];

export function examplePanelDocument(id: string): PanelDocument {
  if (id === 'apartment') return apartmentBoardDocument();
  const example = EXAMPLE_PANELS.find((item) => item.id === id);
  if (!example) return structuralPanelTemplate('custom');
  let document = emptyPanelDocument({
    name: example.title,
    kind: example.kind,
    rows: 4,
    modules: 18,
    fields: example.kind === 'industrial' ? 3 : 2,
    sourceName: 'הזנה',
  });
  for (const row of example.rows) {
    const added = addScheduleRow(document, {
      description: row.description,
      name: row.description,
      templateId: row.templateId,
      listKind: row.listKind ?? 'circuit',
      origin: 'template',
      missingKeys: ['amps'],
    });
    if (added.ok) document = added.document;
  }
  return document;
}
