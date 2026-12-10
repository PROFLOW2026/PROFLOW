import { composeCatalogItem, type DeviceFamily } from './catalog';
import { activeBoard, newId, placeDevice, type CommandResult } from './document';
import type { CircuitKind, PanelDocument } from './types';

export interface TemplatePart {
  readonly family: DeviceFamily;
  readonly poles: number;
  readonly amps?: number | null;
  readonly curve?: string | null;
  readonly residualMa?: number | null;
  readonly kiloAmps?: number | null;
  readonly roleLabel: string;
}

export interface ControlTemplate {
  readonly id: string;
  readonly title: string;
  readonly kind: CircuitKind;
  readonly sourceNote: string;
  readonly disclaimer: string;
  readonly parts: readonly TemplatePart[];
  readonly verified: false;
}

const DRAFT = 'טיוטה. לא הוגדרו תפקידי הדקים ולא אומתה סכמת החיבור.';

/**
 * Compositions only. No terminal numbers and no coil or auxiliary claims.
 * Sources are named in sourceNote. Every template stays unverified.
 */
const TEMPLATES: readonly ControlTemplate[] = [
  {
    id: 'shabbat-lighting',
    title: 'תאורת שעון שבת',
    kind: 'control',
    verified: false,
    sourceNote: 'הרכב אביזרים שמופיע כמעגל מוכן בהדגמת ElectroPanel (epbuilder.app/#demo, 10.12.2026): מא״ז פיקוד, שעון, בורר, מגען ומא״ז כוח. אין תיעוד יצרן שמאמת את החיבור.',
    disclaimer: DRAFT,
    parts: [
      { family: 'mcb', poles: 1, amps: 10, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז פיקוד' },
      { family: 'timer', poles: 1, roleLabel: 'שעון' },
      { family: 'selector', poles: 1, roleLabel: 'בורר' },
      { family: 'contactor', poles: 2, amps: 25, roleLabel: 'מגען' },
      { family: 'mcb', poles: 1, amps: 10, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז כוח' },
    ],
  },
  {
    id: 'timer-selector',
    title: 'שעון ובורר ידני אוטומטי',
    kind: 'control',
    verified: false,
    sourceNote: 'צמצום של אותו הרכב תאורה: שעון ובורר בלבד, בלי מגען. החיבור ביניהם לא הוגדר.',
    disclaimer: DRAFT,
    parts: [
      { family: 'timer', poles: 1, roleLabel: 'שעון' },
      { family: 'selector', poles: 1, roleLabel: 'בורר' },
    ],
  },
  {
    id: 'contactor-control',
    title: 'פיקוד במגען',
    kind: 'control',
    verified: false,
    sourceNote: 'מא״ז ומגען כזוג אביזרים. אין שרטוט סליל או מגע עזר.',
    disclaimer: DRAFT,
    parts: [
      { family: 'mcb', poles: 1, amps: 6, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז פיקוד' },
      { family: 'contactor', poles: 3, amps: 25, roleLabel: 'מגען' },
    ],
  },
  {
    id: 'step-relay',
    title: 'ממסר צעד',
    kind: 'control',
    verified: false,
    sourceNote: 'מא״ז וממסר צעד. ממסר צעד הוא אביזר תאורה מוכר, בלי מספור הדקים מהיצרן.',
    disclaimer: DRAFT,
    parts: [
      { family: 'mcb', poles: 1, amps: 10, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז' },
      { family: 'step', poles: 1, roleLabel: 'ממסר צעד' },
    ],
  },
  {
    id: 'dol-draft',
    title: 'התנעה ישירה — טיוטה',
    kind: 'motor',
    verified: false,
    sourceNote: 'הרכב כללי של מפסק, מגען וממסר. הממסר אינו מסומן כממסר עומס יתר, כי אין נתון יצרן כזה בקטלוג.',
    disclaimer: `${DRAFT} הממסר אינו ממסר עומס יתר מאומת.`,
    parts: [
      { family: 'mcb', poles: 3, amps: 16, curve: 'C', kiloAmps: 6, roleLabel: 'מפסק' },
      { family: 'contactor', poles: 3, amps: 18, roleLabel: 'מגען' },
      { family: 'relay', poles: 1, roleLabel: 'ממסר' },
    ],
  },
];

export function controlTemplates(): readonly ControlTemplate[] {
  return TEMPLATES;
}

export function applyComposition(
  document: PanelDocument,
  input: { id: string; title: string; kind: CircuitKind; sourceNote: string; disclaimer: string; parts: readonly TemplatePart[] },
): CommandResult {
  const circuitId = newId('cir');
  const board = activeBoard(document);
  let current: PanelDocument = {
    ...document,
    boards: document.boards.map((item) => item.id === board.id
      ? {
        ...item,
        circuits: [...item.circuits, { id: circuitId, name: input.title, kind: input.kind, description: input.disclaimer, cable: null }],
        sheets: [...(item.sheets ?? []), {
          id: newId('sheet'),
          templateId: input.id,
          title: input.title,
          circuitId,
          draft: true as const,
          sourceNote: input.sourceNote,
        }],
      }
      : item),
  };
  for (const part of input.parts) {
    const item = composeCatalogItem(part);
    const placed = placeDevice(current, {
      libraryItemId: item.id,
      poles: item.poles,
      widthModules: item.widthModules,
      amps: item.amps,
      curve: item.curve,
      residualMa: item.residualMa,
      kiloAmps: item.kiloAmps,
      circuitId,
      description: part.roleLabel,
    });
    if (!placed.ok) return { ok: false, document, message: placed.message };
    current = placed.document;
  }
  return { ok: true, document: current };
}

export function applyControlTemplate(document: PanelDocument, templateId: string): CommandResult {
  const template = TEMPLATES.find((item) => item.id === templateId);
  if (!template) return { ok: false, document, message: 'התבנית לא נמצאה' };
  return applyComposition(document, template);
}

export interface ControlSheetView {
  readonly title: string;
  readonly sourceNote: string;
  readonly draft: true;
  readonly devices: readonly { tag: string; label: string }[];
}

export function controlSheetViews(document: PanelDocument): readonly ControlSheetView[] {
  const board = activeBoard(document);
  return (board.sheets ?? []).map((sheet) => ({
    title: sheet.title,
    sourceNote: sheet.sourceNote,
    draft: true,
    devices: board.devices
      .filter((device) => device.circuitId === sheet.circuitId)
      .map((device) => ({ tag: device.tag, label: device.rating.description || device.tag })),
  }));
}
