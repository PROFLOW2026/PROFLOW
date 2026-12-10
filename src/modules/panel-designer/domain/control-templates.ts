import { composeCatalogItem, type DeviceFamily } from './catalog';
import { activeBoard, newId, placeDevice, structuralIssues, type CommandResult } from './document';
import { titledSheet, type DrawingContext, type DrawMark, type DrawnPage } from './drawing';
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

export interface DraftWire {
  readonly from: string;
  readonly to: string;
  readonly note: string;
}

export interface ControlTemplate {
  readonly id: string;
  readonly title: string;
  readonly purpose: string;
  readonly kind: CircuitKind;
  readonly sourceNote: string;
  readonly disclaimer: string;
  readonly parts: readonly TemplatePart[];
  readonly wires: readonly DraftWire[];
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
    title: 'תאורה באמצעות שעון ובורר ידני/אוטומטי',
    purpose: 'שעון שבת ומגע ידני במקביל מפעילים סליל מגען לתאורה.',
    kind: 'control',
    verified: false,
    sourceNote: 'הרכב אביזרים שמופיע כמעגל מוכן בהדגמת ElectroPanel (epbuilder.app/#demo, 10.12.2026). קווי הפיקוד הם שרשרת תפקודית: פיקוד אל שעון ובורר, מגעיהם אל סליל המגען, והכוח אל קטבי המגען. אין מספרי הדקים.',
    disclaimer: DRAFT,
    wires: [
      { from: 'מא״ז פיקוד', to: 'שעון', note: 'הזנת הפיקוד אל השעון. אין מספר הדק.' },
      { from: 'מא״ז פיקוד', to: 'בורר', note: 'הזנת הפיקוד אל הבורר. אין מספר הדק.' },
      { from: 'שעון', to: 'מגען', note: 'מגע השעון אל סליל המגען במצב אוטומטי. טיוטה.' },
      { from: 'בורר', to: 'מגען', note: 'מגע הבורר במצב ידני, במקביל לשעון. טיוטה.' },
      { from: 'מא״ז כוח', to: 'מגען', note: 'הזנת הכוח אל קטבי המגען, לא אל הסליל.' },
    ],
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
    title: 'שעון ובורר',
    purpose: 'מגע השעון אל הבורר, בלי מגען.',
    kind: 'control',
    verified: false,
    sourceNote: 'צמצום של הרכב תאורת השעון: מגע השעון אל הבורר. בלי מגען ובלי מספר הדק.',
    disclaimer: DRAFT,
    wires: [
      { from: 'שעון', to: 'בורר', note: 'מגע השעון אל הבורר. טיוטה, בלי מספר הדק.' },
    ],
    parts: [
      { family: 'timer', poles: 1, roleLabel: 'שעון' },
      { family: 'selector', poles: 1, roleLabel: 'בורר' },
    ],
  },
  {
    id: 'contactor-control',
    title: 'הפעלת תאורה באמצעות מגען',
    purpose: 'מא״ז הפיקוד מזין את סליל המגען, ומא״ז הכוח מזין את הקטבים.',
    kind: 'control',
    verified: false,
    sourceNote: 'מא״ז הפיקוד מזין את סליל המגען. אין מגע עזר ואין מספר הדק.',
    disclaimer: DRAFT,
    wires: [
      { from: 'מא״ז פיקוד', to: 'מגען', note: 'הזנת הפיקוד אל סליל המגען. טיוטה, בלי A1/A2.' },
      { from: 'מא״ז כוח', to: 'מגען', note: 'הזנת הכוח אל קטבי המגען, לא אל הסליל.' },
    ],
    parts: [
      { family: 'mcb', poles: 1, amps: 6, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז פיקוד' },
      { family: 'contactor', poles: 3, amps: 25, roleLabel: 'מגען' },
      { family: 'mcb', poles: 1, amps: 10, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז כוח' },
    ],
  },
  {
    id: 'step-relay',
    title: 'פיקוד באמצעות ממסר צעד',
    purpose: 'מא״ז מזין ממסר צעד למעגל תאורה.',
    kind: 'control',
    verified: false,
    sourceNote: 'מא״ז מזין ממסר צעד. ממסר צעד הוא אביזר תאורה מוכר. אין מספור הדקים.',
    disclaimer: DRAFT,
    wires: [
      { from: 'מא״ז', to: 'ממסר צעד', note: 'הזנת המא״ז אל ממסר הצעד. טיוטה, בלי מספר הדק.' },
    ],
    parts: [
      { family: 'mcb', poles: 1, amps: 10, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז' },
      { family: 'step', poles: 1, roleLabel: 'ממסר צעד' },
    ],
  },
  {
    id: 'dol-draft',
    title: 'התנעה ישירה של מנוע',
    purpose: 'שרשרת כוח של מתנע ישיר: מגן, מגען, וממסר בטור.',
    kind: 'motor',
    verified: false,
    sourceNote: 'שרשרת הכוח של מתנע ישיר כפי שהיא מתוארת ב־IEC 60947-4-1: מגן, אחר כך מגען, אחר כך התקן בטור. הממסר כאן אינו מאומת כממסר עומס יתר, ואין מספרי הדקים.',
    disclaimer: `${DRAFT} הממסר אינו ממסר עומס יתר מאומת.`,
    wires: [
      { from: 'מפסק', to: 'מגען', note: 'הזנת הכוח מהמגן אל קטבי המגען. טיוטה לפי שרשרת מתנע ישיר.' },
      { from: 'מגען', to: 'ממסר', note: 'המשך הכוח מהמגען אל הממסר. לא אומת כממסר עומס יתר.' },
    ],
    parts: [
      { family: 'mcb', poles: 3, amps: 16, curve: 'C', kiloAmps: 6, roleLabel: 'מפסק' },
      { family: 'contactor', poles: 3, amps: 18, roleLabel: 'מגען' },
      { family: 'relay', poles: 1, roleLabel: 'ממסר' },
    ],
  },
  {
    id: 'shabbat-clock',
    title: 'תאורה באמצעות שעון שבת',
    purpose: 'מגע השעון מפעיל את סליל המגען של מעגל התאורה.',
    kind: 'control',
    verified: false,
    sourceNote: 'שרשרת תאורה עם שעון: פיקוד אל השעון, מגע השעון אל סליל המגען, והכוח אל קטבי המגען. אין מספרי הדקים. הרכב קרוב למעגל התאורה בהדגמת ElectroPanel.',
    disclaimer: DRAFT,
    wires: [
      { from: 'מא״ז פיקוד', to: 'שעון', note: 'הזנת הפיקוד אל השעון. אין מספר הדק.' },
      { from: 'שעון', to: 'מגען', note: 'מגע השעון אל סליל המגען. טיוטה.' },
      { from: 'מא״ז כוח', to: 'מגען', note: 'הזנת הכוח אל קטבי המגען, לא אל הסליל.' },
    ],
    parts: [
      { family: 'mcb', poles: 1, amps: 10, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז פיקוד' },
      { family: 'timer', poles: 1, roleLabel: 'שעון' },
      { family: 'contactor', poles: 2, amps: 25, roleLabel: 'מגען' },
      { family: 'mcb', poles: 1, amps: 10, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז כוח' },
    ],
  },
  {
    id: 'start-stop',
    title: 'פיקוד באמצעות לחצני הפעלה והפסקה',
    purpose: 'הפסקה והפעלה בטור אל סליל המגען. בלי מגע אחזקה ממוספר.',
    kind: 'control',
    verified: false,
    sourceNote: 'סידור הפעלה והפסקה של סליל, כמקובל במתנע לפי IEC 60947-4-1. אין מספרי הדקים ואין מגע אחזקה מאומת.',
    disclaimer: DRAFT,
    wires: [
      { from: 'מא״ז פיקוד', to: 'הפסקה', note: 'הזנת הפיקוד אל לחצן ההפסקה. טיוטה.' },
      { from: 'הפסקה', to: 'הפעלה', note: 'המשך הפיקוד אל לחצן ההפעלה. טיוטה.' },
      { from: 'הפעלה', to: 'מגען', note: 'המשך אל סליל המגען. טיוטה, בלי מגע אחזקה.' },
    ],
    parts: [
      { family: 'mcb', poles: 1, amps: 6, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז פיקוד' },
      { family: 'pushbutton', poles: 1, roleLabel: 'הפסקה' },
      { family: 'pushbutton', poles: 1, roleLabel: 'הפעלה' },
      { family: 'contactor', poles: 3, amps: 18, roleLabel: 'מגען' },
    ],
  },
  {
    id: 'manual-auto',
    title: 'פיקוד ידני/אוטומטי',
    purpose: 'בורר ידני/אוטומטי בפיקוד הסליל.',
    kind: 'control',
    verified: false,
    sourceNote: 'בורר מצב בין הפעלה ידנית להפעלה אוטומטית. אין מספרי הדקים.',
    disclaimer: DRAFT,
    wires: [
      { from: 'מא״ז פיקוד', to: 'בורר', note: 'הזנת הפיקוד אל הבורר. טיוטה.' },
      { from: 'בורר', to: 'מגען', note: 'מגע הבורר אל סליל המגען. טיוטה.' },
    ],
    parts: [
      { family: 'mcb', poles: 1, amps: 6, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז פיקוד' },
      { family: 'selector', poles: 1, roleLabel: 'בורר' },
      { family: 'contactor', poles: 3, amps: 25, roleLabel: 'מגען' },
    ],
  },
  {
    id: 'pump',
    title: 'פיקוד משאבה',
    purpose: 'מגן, מגען ובורר ידני/אוטומטי למשאבה.',
    kind: 'motor',
    verified: false,
    sourceNote: 'הרכב משאבה: מגן כוח, מגען, ובורר מצב. אין מספרי הדקים ואין מצוף בשרשרת הזו.',
    disclaimer: DRAFT,
    wires: [
      { from: 'מפסק', to: 'מגען', note: 'הזנת הכוח אל קטבי המגען. טיוטה.' },
      { from: 'מא״ז פיקוד', to: 'בורר', note: 'הזנת הפיקוד אל הבורר. טיוטה.' },
      { from: 'בורר', to: 'מגען', note: 'מגע הבורר אל סליל המגען. טיוטה.' },
    ],
    parts: [
      { family: 'mcb', poles: 3, amps: 16, curve: 'C', kiloAmps: 6, roleLabel: 'מפסק' },
      { family: 'contactor', poles: 3, amps: 18, roleLabel: 'מגען' },
      { family: 'mcb', poles: 1, amps: 6, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז פיקוד' },
      { family: 'selector', poles: 1, roleLabel: 'בורר' },
    ],
  },
  {
    id: 'float',
    title: 'פיקוד מצוף',
    purpose: 'מגע מצוף בפיקוד סליל המגען של המשאבה.',
    kind: 'motor',
    verified: false,
    sourceNote: 'מגע מפלס בטור אל סליל המגען. המגע אינו דגם מצוף מאומת, ואין מספרי הדקים.',
    disclaimer: DRAFT,
    wires: [
      { from: 'מא״ז פיקוד', to: 'מצוף', note: 'הזנת הפיקוד אל מגע המצוף. טיוטה.' },
      { from: 'מצוף', to: 'מגען', note: 'מגע המצוף אל סליל המגען. טיוטה.' },
      { from: 'מפסק', to: 'מגען', note: 'הזנת הכוח אל קטבי המגען. טיוטה.' },
    ],
    parts: [
      { family: 'mcb', poles: 3, amps: 16, curve: 'C', kiloAmps: 6, roleLabel: 'מפסק' },
      { family: 'contactor', poles: 3, amps: 18, roleLabel: 'מגען' },
      { family: 'mcb', poles: 1, amps: 6, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז פיקוד' },
      { family: 'float', poles: 1, roleLabel: 'מצוף' },
    ],
  },
  {
    id: 'outdoor-light',
    title: 'פיקוד תאורת חוץ באמצעות שעון או חיישן אור',
    purpose: 'שעון וחיישן אור במקביל מפעילים את סליל המגען.',
    kind: 'control',
    verified: false,
    sourceNote: 'שעון וחיישן אור כשני מגעים במקביל אל סליל תאורת חוץ. החיישן אינו דגם תא פוטו מאומת, ואין מספרי הדקים.',
    disclaimer: DRAFT,
    wires: [
      { from: 'מא״ז פיקוד', to: 'שעון', note: 'הזנת הפיקוד אל השעון. טיוטה.' },
      { from: 'מא״ז פיקוד', to: 'חיישן אור', note: 'הזנת הפיקוד אל חיישן האור. טיוטה.' },
      { from: 'שעון', to: 'מגען', note: 'מגע השעון אל סליל המגען. טיוטה.' },
      { from: 'חיישן אור', to: 'מגען', note: 'מגע החיישן אל סליל המגען, במקביל לשעון. טיוטה.' },
      { from: 'מא״ז כוח', to: 'מגען', note: 'הזנת הכוח אל קטבי המגען. טיוטה.' },
    ],
    parts: [
      { family: 'mcb', poles: 1, amps: 6, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז פיקוד' },
      { family: 'timer', poles: 1, roleLabel: 'שעון' },
      { family: 'photocell', poles: 1, roleLabel: 'חיישן אור' },
      { family: 'contactor', poles: 2, amps: 25, roleLabel: 'מגען' },
      { family: 'mcb', poles: 1, amps: 10, curve: 'C', kiloAmps: 6, roleLabel: 'מא״ז כוח' },
    ],
  },
];

export function controlTemplates(): readonly ControlTemplate[] {
  return TEMPLATES;
}

export function templateModuleCount(parts: readonly TemplatePart[]): number {
  return parts.reduce((sum, part) => sum + composeCatalogItem(part).widthModules, 0);
}

export function applyComposition(
  document: PanelDocument,
  input: {
    id: string;
    title: string;
    kind: CircuitKind;
    sourceNote: string;
    disclaimer: string;
    parts: readonly TemplatePart[];
    wires?: readonly DraftWire[];
    controlSheet?: boolean;
    cable?: string | null;
    railId?: string;
  },
): CommandResult {
  const circuitId = newId('cir');
  const board = activeBoard(document);
  const sheet = input.controlSheet === false ? [] : [{
    id: newId('sheet'),
    templateId: input.id,
    title: input.title,
    circuitId,
    draft: true as const,
    sourceNote: input.sourceNote,
  }];
  let current: PanelDocument = {
    ...document,
    boards: document.boards.map((item) => item.id === board.id
      ? {
        ...item,
        circuits: [...item.circuits, { id: circuitId, name: input.title, kind: input.kind, description: input.disclaimer, cable: input.cable ?? null }],
        sheets: [...(item.sheets ?? []), ...sheet],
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
      railId: input.railId,
    });
    if (!placed.ok) return { ok: false, document, message: placed.message };
    current = placed.document;
  }
  const wired = activeBoard(current);
  const byRole = new Map(wired.devices.filter((device) => device.circuitId === circuitId).map((device) => [device.rating.description, device.id]));
  const links = (input.wires ?? []).flatMap((wire) => {
    const fromId = byRole.get(wire.from);
    const toDeviceId = byRole.get(wire.to);
    if (!fromId || !toDeviceId || fromId === toDeviceId) return [];
    return [{ id: newId('link'), fromId, fromKind: 'device' as const, toDeviceId, role: 'control' as const, draft: true, note: wire.note }];
  });
  if (links.length === 0) return { ok: true, document: current };
  const next: PanelDocument = {
    ...current,
    boards: current.boards.map((item) => item.id === wired.id ? { ...item, links: [...item.links, ...links] } : item),
  };
  const issues = structuralIssues(next);
  if (issues.length > 0) return { ok: true, document: current };
  return { ok: true, document: next };
}

/** A typed terminal mark stays a draft. It never becomes a verified connection. */
export function updateDraftNote(document: PanelDocument, linkId: string, note: string): PanelDocument {
  const board = activeBoard(document);
  return {
    ...document,
    boards: document.boards.map((item) => item.id === board.id
      ? { ...item, links: item.links.map((link) => (link.id === linkId && link.draft ? { ...link, draft: true, note } : link)) }
      : item),
  };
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

/** One draft sheet per saved template. Dashed lines are the stored draft links, not a verified diagram. */
export function controlPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const width = 1191;
  const height = 842;
  const sheets = board.sheets ?? [];
  return sheets.map((sheet, sheetIndex) => {
    const onCircuit = board.devices.filter((device) => device.circuitId === sheet.circuitId);
    const circuit = board.circuits.find((item) => item.id === sheet.circuitId);
    const external = board.devices.filter((device) => device.circuitId !== sheet.circuitId && board.links.some((link) => link.role === 'control' && link.draft === true && link.fromId === device.id && onCircuit.some((item) => item.id === link.toDeviceId)));
    const devices = [...external, ...onCircuit];
    const marks: DrawMark[] = [
      ...titledSheet(document, context, sheet.title, sheetIndex + 1, Math.max(sheets.length, 1), sheet.draft ? 'טיוטה' : null, width, height),
    ];
    if (circuit?.controlVoltage?.trim()) {
      marks.push({ t: 'text', x: width - 36, y: 32, text: circuit.controlVoltage.trim(), size: 9, anchor: 'end' });
    }
    const positions = new Map<string, { x: number; y: number }>();
    devices.forEach((device, index) => {
      const x = 80 + (index % 6) * 180;
      const y = 70 + Math.floor(index / 6) * 120;
      positions.set(device.id, { x: x + 60, y: y + 28 });
      marks.push({ t: 'rect', x, y, w: 120, h: 48, stroke: '#111111', sw: 1.2 });
      marks.push({ t: 'text', x: x + 112, y: y + 18, text: `${device.tag} ${device.rating.description}`, size: 11, anchor: 'end' });
      const onPower = board.links.some((link) => link.role === 'power' && (link.toDeviceId === device.id || link.fromId === device.id));
      if (onPower) marks.push({ t: 'text', x: x + 112, y: y + 36, text: 'חד־קווי', size: 9, anchor: 'end' });
    });
    const onSheet = new Set(devices.map((device) => device.id));
    for (const link of board.links) {
      if (link.role !== 'control' || !link.draft || (!onSheet.has(link.toDeviceId) && !onSheet.has(link.fromId))) continue;
      const from = positions.get(link.fromId);
      const to = positions.get(link.toDeviceId);
      if (from && to) marks.push({ t: 'line', x1: from.x, y1: from.y, x2: to.x, y2: to.y, dash: true, sw: 1.1 });
    }
    return { width, height, marks, hits: [] };
  });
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
