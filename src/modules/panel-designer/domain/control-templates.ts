import { composeCatalogItem, genericPlateBody, type DeviceFamily } from './catalog';
import { activeBoard, findPlacementRail, newId, placeDevice, structuralIssues, updateDevice, type CommandResult } from './document';
import { DOOR_FAMILIES, nextDoorOrigin, nextPlateOrigin, PLATE_FAMILIES } from './installation';
import { addDoorDevice, addPlateDevice } from './layout';
import { sectionIsPhysical } from './physical';
import type { CircuitKind, PanelDocument } from './types';
export { controlPages, controlRouteFaults, linesCrossSymbols } from './control-schematic';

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
  readonly contact?: 'no' | 'nc';
  readonly join?: 'series' | 'parallel';
  readonly wireRole?: 'feed' | 'contact' | 'coil' | 'hold' | 'lamp' | 'power' | 'supply' | 'load' | 'logic';
  readonly state?: string;
  readonly ofCoil?: string;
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

function placeMounted(
  document: PanelDocument,
  family: DeviceFamily,
  label: string,
  item: { id: string; poles: number; widthModules: number; amps: number | null },
  circuitId: string,
  sectionId: string | null,
  physical: boolean,
): CommandResult | null {
  if (!physical) return null;
  const board = activeBoard(document);
  if (DOOR_FAMILIES.has(family)) {
    const body = genericPlateBody(family) ?? { wMm: 50, hMm: 50, dMm: 30 };
    const origin = nextDoorOrigin(board, sectionId, body);
    if (!origin) return null;
    const placed = addDoorDevice(document, {
        libraryItemId: item.id,
        poles: item.poles,
        widthModules: item.widthModules,
        label,
        sectionId,
        doorId: origin.doorId,
        xMm: origin.xMm,
        yMm: origin.yMm,
        wMm: body.wMm,
        hMm: body.hMm,
        dMm: body.dMm,
        amps: item.amps,
      });
      if (!placed.ok) return placed;
      const device = activeBoard(placed.document).devices.at(-1);
    if (!device) return { ok: false, document, message: 'האביזר לא הוצב' };
    return updateDevice(placed.document, device.id, { circuitId, scheduleRole: label });
  }
  if (!PLATE_FAMILIES.has(family)) return null;
  const body = genericPlateBody(family);
  if (!body) return { ok: false, document, message: 'אין גוף פלטה למשפחה' };
  const origin = nextPlateOrigin(board, sectionId, body);
  if (!origin) return { ok: false, document, message: `${label} לא נכנס בשדה בלי לחפוף ציוד קיים` };
  const placed = addPlateDevice(document, {
    libraryItemId: item.id,
    poles: item.poles,
    widthModules: item.widthModules,
    label,
    sectionId,
    xMm: origin.xMm,
    yMm: origin.yMm,
    wMm: body.wMm,
    hMm: body.hMm,
    dMm: body.dMm,
    amps: item.amps,
  });
  if (!placed.ok) return placed;
  const device = activeBoard(placed.document).devices.at(-1);
  if (!device) return { ok: false, document, message: 'האביזר לא הוצב' };
  return updateDevice(placed.document, device.id, { circuitId, scheduleRole: label });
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
    connectionsDefined?: boolean;
    cable?: string | null;
    railId?: string;
    sectionId?: string | null;
  },
): CommandResult {
  const circuitId = newId('cir');
  const board = activeBoard(document);
  const sectionId = input.sectionId ?? (input.railId ? board.rails.find((rail) => rail.id === input.railId)?.sectionId ?? null : null);
  const section = board.sections.find((item) => item.id === sectionId) ?? null;
  const physical = section != null && sectionIsPhysical(section);
  const dinParts = input.parts.filter((part) => !(physical && PLATE_FAMILIES.has(part.family)));
  const total = templateModuleCount(dinParts);
  const preferredFits = input.railId ? findPlacementRail({ ...board, rails: board.rails.filter((rail) => rail.id === input.railId) }, null, total) : null;
  const together = preferredFits ?? findPlacementRail(board, sectionId, total);
  const sheet = input.controlSheet === false ? [] : [{
    id: newId('sheet'),
    templateId: input.id,
    title: input.title,
    circuitId,
    draft: true as const,
    sourceNote: input.sourceNote,
    connectionsDefined: input.connectionsDefined,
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
  const placeAll = (start: PanelDocument, railId: string | undefined, lock: boolean): CommandResult => {
    let next = start;
    for (const part of input.parts) {
      const item = composeCatalogItem(part);
      const mounted = placeMounted(next, part.family, part.roleLabel, item, circuitId, sectionId, physical);
      if (mounted) {
        if (!mounted.ok) return mounted;
        next = mounted.document;
        continue;
      }
      const placed = placeDevice(next, {
        libraryItemId: item.id,
        poles: item.poles,
        widthModules: item.widthModules,
        amps: item.amps,
        curve: item.curve,
        residualMa: item.residualMa,
        kiloAmps: item.kiloAmps,
        circuitId,
        description: part.roleLabel,
        railId,
        sectionId,
        lockRail: lock,
      });
      if (!placed.ok) return placed;
      next = placed.document;
    }
    return { ok: true, document: next };
  };
  const locked = together ? placeAll(current, together, true) : { ok: false as const, document, message: '' };
  const placedAll = locked.ok ? locked : placeAll(current, undefined, false);
  if (!placedAll.ok) return { ok: false, document, message: placedAll.message };
  current = placedAll.document;
  const wired = activeBoard(current);
  const byRole = new Map(wired.devices.filter((device) => device.circuitId === circuitId).map((device) => [device.rating.description, device.id]));
  const links = (input.wires ?? []).flatMap((wire) => {
    const fromId = byRole.get(wire.from);
    const toDeviceId = byRole.get(wire.to);
    if (!fromId || !toDeviceId || fromId === toDeviceId) return [];
    return [{
      id: newId('link'),
      fromId,
      fromKind: 'device' as const,
      toDeviceId,
      role: 'control' as const,
      draft: true,
      note: wire.note,
      contact: wire.contact,
      join: wire.join,
      wireRole: wire.wireRole,
      state: wire.state,
      ofCoil: wire.ofCoil,
    }];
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
