import { activeBoard, newId, type CommandResult } from './document';
import { titledSheet, type DrawingContext, type DrawMark, type DrawnPage } from './drawing';
import type { PanelDocument, SchematicKind, SchematicSymbol, SchematicWire } from './types';

const DRAFT_BANNER = 'טיוטה לא מאומתת. זו אינה תוכנית מאושרת.';

export const SCHEMATIC_KIND_LABEL: Record<SchematicKind, string> = {
  coil: 'סליל',
  contact: 'מגע',
  aux: 'מגע עזר',
  button: 'לחצן',
  lamp: 'נורה',
  terminal: 'הדק',
  generic: 'סימון',
};

/**
 * Conventional control marks drawn for editing. They are not copied from a purchased
 * IEC 60617 sheet, and no symbol number is claimed.
 */
export const SCHEMATIC_SOURCE = 'צורת הסימון היא טיוטה מקובלת לעריכה: סליל כמלבן, מגע כקו, מגע עזר כמגע מסומן. מספר הסמל בתקן לא הועתק כי הגיליון נמכר.';

export interface SchematicTemplate {
  readonly id: string;
  readonly title: string;
  readonly sourceNote: string;
  readonly verified: false;
  readonly symbols: readonly { kind: SchematicKind; label: string; x: number; y: number; terminal: string }[];
  readonly wires: readonly { from: number; to: number; points: readonly { x: number; y: number }[]; note: string }[];
}

function sheetOf(document: PanelDocument, sheetId: string) {
  return (activeBoard(document).sheets ?? []).find((sheet) => sheet.id === sheetId) ?? null;
}

export function createBlankSheet(document: PanelDocument, title: string): CommandResult {
  const board = activeBoard(document);
  const circuitId = newId('cir');
  const sheetId = newId('sheet');
  const name = title.trim() || 'דף פיקוד';
  return {
    ok: true,
    document: {
      ...document,
      boards: document.boards.map((item) => item.id === board.id ? {
        ...item,
        circuits: [...item.circuits, { id: circuitId, name, kind: 'control' as const, description: DRAFT_BANNER, cable: null }],
        sheets: [...(item.sheets ?? []), {
          id: sheetId,
          templateId: 'blank',
          title: name,
          circuitId,
          draft: true as const,
          sourceNote: SCHEMATIC_SOURCE,
        }],
      } : item),
    },
  };
}

export function addSchematicSymbol(document: PanelDocument, sheetId: string, kind: SchematicKind, x: number, y: number): CommandResult {
  if (!sheetOf(document, sheetId)) return { ok: false, document, message: 'דף הפיקוד לא נמצא' };
  const board = activeBoard(document);
  const symbol: SchematicSymbol = {
    id: newId('sym'),
    sheetId,
    kind,
    label: SCHEMATIC_KIND_LABEL[kind],
    x,
    y,
    deviceId: null,
    terminal: '',
    draft: true,
  };
  const schematic = board.schematic ?? { symbols: [], wires: [] };
  return {
    ok: true,
    document: {
      ...document,
      boards: document.boards.map((item) => item.id === board.id ? { ...item, schematic: { ...schematic, symbols: [...schematic.symbols, symbol] } } : item),
    },
  };
}

export function moveSchematicSymbol(document: PanelDocument, symbolId: string, x: number, y: number): CommandResult {
  const board = activeBoard(document);
  const schematic = board.schematic;
  if (!schematic?.symbols.some((symbol) => symbol.id === symbolId)) return { ok: false, document, message: 'הסימון לא נמצא' };
  return {
    ok: true,
    document: {
      ...document,
      boards: document.boards.map((item) => item.id === board.id ? {
        ...item,
        schematic: {
          ...schematic,
          symbols: schematic.symbols.map((symbol) => symbol.id === symbolId ? { ...symbol, x, y, draft: true as const } : symbol),
        },
      } : item),
    },
  };
}

export function setSymbolTerminal(document: PanelDocument, symbolId: string, terminal: string): CommandResult {
  const board = activeBoard(document);
  const schematic = board.schematic;
  if (!schematic) return { ok: false, document, message: 'אין דף פיקוד' };
  return {
    ok: true,
    document: {
      ...document,
      boards: document.boards.map((item) => item.id === board.id ? {
        ...item,
        schematic: {
          ...schematic,
          symbols: schematic.symbols.map((symbol) => symbol.id === symbolId ? { ...symbol, terminal, draft: true as const } : symbol),
        },
      } : item),
    },
  };
}

/** Associates a mark with equipment. It does not create a power feed. */
export function associateSymbol(document: PanelDocument, symbolId: string, deviceId: string | null): CommandResult {
  const board = activeBoard(document);
  const schematic = board.schematic;
  if (!schematic) return { ok: false, document, message: 'אין דף פיקוד' };
  if (deviceId && !board.devices.some((device) => device.id === deviceId)) return { ok: false, document, message: 'הציוד לא נמצא' };
  const before = board.links.length;
  const next: PanelDocument = {
    ...document,
    boards: document.boards.map((item) => item.id === board.id ? {
      ...item,
      schematic: {
        ...schematic,
        symbols: schematic.symbols.map((symbol) => symbol.id === symbolId ? { ...symbol, deviceId, draft: true as const } : symbol),
      },
    } : item),
  };
  if (activeBoard(next).links.length !== before) return { ok: false, document, message: 'השיוך לא אמור ליצור הזנה' };
  return { ok: true, document: next };
}

export function connectSymbols(document: PanelDocument, fromSymbolId: string, toSymbolId: string): CommandResult {
  const board = activeBoard(document);
  const schematic = board.schematic ?? { symbols: [], wires: [] };
  const from = schematic.symbols.find((symbol) => symbol.id === fromSymbolId);
  const to = schematic.symbols.find((symbol) => symbol.id === toSymbolId);
  if (!from || !to || from.sheetId !== to.sheetId || from.id === to.id) return { ok: false, document, message: 'בחרו שני סימונים באותו דף' };
  const wire: SchematicWire = {
    id: newId('wire'),
    sheetId: from.sheetId,
    fromSymbolId,
    toSymbolId,
    points: [{ x: from.x + 28, y: from.y + 16 }, { x: to.x, y: to.y + 16 }],
    note: '',
    draft: true,
  };
  return {
    ok: true,
    document: {
      ...document,
      boards: document.boards.map((item) => item.id === board.id ? { ...item, schematic: { ...schematic, wires: [...schematic.wires, wire] } } : item),
    },
  };
}

export function setWirePath(document: PanelDocument, wireId: string, points: readonly { x: number; y: number }[], note: string): CommandResult {
  const board = activeBoard(document);
  const schematic = board.schematic;
  if (!schematic?.wires.some((wire) => wire.id === wireId)) return { ok: false, document, message: 'החיבור לא נמצא' };
  if (points.length < 2) return { ok: false, document, message: 'לקו דרושות שתי נקודות' };
  return {
    ok: true,
    document: {
      ...document,
      boards: document.boards.map((item) => item.id === board.id ? {
        ...item,
        schematic: {
          ...schematic,
          wires: schematic.wires.map((wire) => wire.id === wireId ? { ...wire, points, note, draft: true as const } : wire),
        },
      } : item),
    },
  };
}

export function deleteWire(document: PanelDocument, wireId: string): CommandResult {
  const board = activeBoard(document);
  const schematic = board.schematic;
  if (!schematic) return { ok: false, document, message: 'אין חיבור' };
  return {
    ok: true,
    document: {
      ...document,
      boards: document.boards.map((item) => item.id === board.id ? {
        ...item,
        schematic: { ...schematic, wires: schematic.wires.filter((wire) => wire.id !== wireId) },
      } : item),
    },
  };
}

export function deleteSymbol(document: PanelDocument, symbolId: string): CommandResult {
  const board = activeBoard(document);
  const schematic = board.schematic;
  if (!schematic) return { ok: false, document, message: 'אין סימון' };
  return {
    ok: true,
    document: {
      ...document,
      boards: document.boards.map((item) => item.id === board.id ? {
        ...item,
        schematic: {
          symbols: schematic.symbols.filter((symbol) => symbol.id !== symbolId),
          wires: schematic.wires.filter((wire) => wire.fromSymbolId !== symbolId && wire.toSymbolId !== symbolId),
        },
      } : item),
    },
  };
}

export function duplicateSheet(document: PanelDocument, sheetId: string): CommandResult {
  const board = activeBoard(document);
  const sheet = sheetOf(document, sheetId);
  if (!sheet) return { ok: false, document, message: 'דף הפיקוד לא נמצא' };
  const circuitId = newId('cir');
  const nextSheetId = newId('sheet');
  const schematic = board.schematic ?? { symbols: [], wires: [] };
  const idMap = new Map<string, string>();
  const symbols = schematic.symbols.filter((symbol) => symbol.sheetId === sheetId).map((symbol) => {
    const id = newId('sym');
    idMap.set(symbol.id, id);
    return { ...symbol, id, sheetId: nextSheetId, deviceId: null, draft: true as const };
  });
  const wires = schematic.wires.filter((wire) => wire.sheetId === sheetId).flatMap((wire) => {
    const fromSymbolId = idMap.get(wire.fromSymbolId);
    const toSymbolId = idMap.get(wire.toSymbolId);
    if (!fromSymbolId || !toSymbolId) return [];
    return [{ ...wire, id: newId('wire'), sheetId: nextSheetId, fromSymbolId, toSymbolId, draft: true as const }];
  });
  return {
    ok: true,
    document: {
      ...document,
      boards: document.boards.map((item) => item.id === board.id ? {
        ...item,
        circuits: [...item.circuits, { id: circuitId, name: `${sheet.title} עותק`, kind: 'control' as const, description: DRAFT_BANNER, cable: null }],
        sheets: [...(item.sheets ?? []), { ...sheet, id: nextSheetId, circuitId, title: `${sheet.title} עותק`, draft: true as const }],
        schematic: { symbols: [...schematic.symbols, ...symbols], wires: [...schematic.wires, ...wires] },
      } : item),
    },
  };
}

export function captureSchematicTemplate(document: PanelDocument, sheetId: string, title: string): SchematicTemplate | null {
  const board = activeBoard(document);
  const symbols = (board.schematic?.symbols ?? []).filter((symbol) => symbol.sheetId === sheetId);
  if (symbols.length === 0) return null;
  const index = new Map(symbols.map((symbol, position) => [symbol.id, position]));
  const wires = (board.schematic?.wires ?? []).filter((wire) => wire.sheetId === sheetId).flatMap((wire) => {
    const from = index.get(wire.fromSymbolId);
    const to = index.get(wire.toSymbolId);
    if (from == null || to == null) return [];
    return [{ from, to, points: wire.points, note: wire.note }];
  });
  return {
    id: `schematic-${sheetId}`,
    title: title.trim() || 'תבנית פיקוד אישית',
    sourceNote: SCHEMATIC_SOURCE,
    verified: false,
    symbols: symbols.map((symbol) => ({ kind: symbol.kind, label: symbol.label, x: symbol.x, y: symbol.y, terminal: symbol.terminal })),
    wires,
  };
}

export function applySchematicTemplate(document: PanelDocument, template: SchematicTemplate): CommandResult {
  const created = createBlankSheet(document, template.title);
  if (!created.ok) return created;
  const board = activeBoard(created.document);
  const sheet = [...(board.sheets ?? [])].reverse().find((item) => item.templateId === 'blank' && item.title === (template.title.trim() || 'דף פיקוד'));
  if (!sheet) return { ok: false, document, message: 'הדף לא נפתח' };
  const ids = template.symbols.map(() => newId('sym'));
  const symbols: SchematicSymbol[] = template.symbols.map((symbol, position) => ({
    id: ids[position]!,
    sheetId: sheet.id,
    kind: symbol.kind,
    label: symbol.label,
    x: symbol.x,
    y: symbol.y,
    deviceId: null,
    terminal: symbol.terminal,
    draft: true,
  }));
  const wires: SchematicWire[] = template.wires.flatMap((wire) => {
    const fromSymbolId = ids[wire.from];
    const toSymbolId = ids[wire.to];
    if (!fromSymbolId || !toSymbolId) return [];
    return [{
      id: newId('wire'),
      sheetId: sheet.id,
      fromSymbolId,
      toSymbolId,
      points: wire.points,
      note: wire.note,
      draft: true as const,
    }];
  });
  const schematic = board.schematic ?? { symbols: [], wires: [] };
  return {
    ok: true,
    document: {
      ...created.document,
      boards: created.document.boards.map((item) => item.id === board.id ? {
        ...item,
        schematic: { symbols: [...schematic.symbols, ...symbols], wires: [...schematic.wires, ...wires] },
      } : item),
    },
  };
}

export function schematicPages(document: PanelDocument, context?: DrawingContext): DrawnPage[] {
  const board = activeBoard(document);
  const schematic = board.schematic;
  if (!schematic || schematic.symbols.length === 0) return [];
  const width = 1191;
  const height = 842;
  const sheets = board.sheets ?? [];
  const ids = [...new Set(schematic.symbols.map((symbol) => symbol.sheetId))];
  return ids.map((sheetId) => {
    const sheet = sheets.find((item) => item.id === sheetId);
    const marks: DrawMark[] = [
      ...titledSheet(document, context, sheet?.title ?? 'פיקוד', 1, ids.length, 'טיוטה', width, height),
    ];
    marks.push({ t: 'text', x: width - 36, y: 40, text: 'תרשים פונקציונלי. טיוטה. אינו חיווט מאומת.', size: 9, anchor: 'end' });
    for (const symbol of schematic.symbols.filter((item) => item.sheetId === sheetId)) {
      const cx = symbol.x + 16;
      const top = symbol.y;
      if (symbol.kind === 'coil') {
        marks.push({ t: 'circle', cx, cy: top + 14, r: 14, stroke: '#111111', sw: 1.2 });
        marks.push({ t: 'text', x: cx, y: top + 17, text: 'סליל', size: 8, anchor: 'middle' });
      } else if (symbol.kind === 'contact' || symbol.kind === 'aux') {
        marks.push({ t: 'line', x1: cx, y1: top, x2: cx, y2: top + 8, sw: 1.2 });
        marks.push({ t: 'line', x1: cx - 8, y1: top + 16, x2: cx + 8, y2: top + 8, sw: 1.3 });
        marks.push({ t: 'line', x1: cx, y1: top + 16, x2: cx, y2: top + 26, sw: 1.2 });
        if (!symbol.terminal.trim()) marks.push({ t: 'text', x: cx + 12, y: top + 14, text: 'מצב לא הוגדר', size: 8, anchor: 'start' });
      } else if (symbol.kind === 'button') {
        marks.push({ t: 'line', x1: cx, y1: top, x2: cx, y2: top + 6, sw: 1.2 });
        marks.push({ t: 'circle', cx, cy: top + 14, r: 8, stroke: '#111111', sw: 1.2 });
        marks.push({ t: 'line', x1: cx, y1: top + 22, x2: cx, y2: top + 28, sw: 1.2 });
      } else if (symbol.kind === 'lamp') {
        marks.push({ t: 'circle', cx, cy: top + 12, r: 10, stroke: '#111111', sw: 1.2 });
        marks.push({ t: 'line', x1: cx - 6, y1: top + 6, x2: cx + 6, y2: top + 18, sw: 1 });
        marks.push({ t: 'line', x1: cx + 6, y1: top + 6, x2: cx - 6, y2: top + 18, sw: 1 });
      } else if (symbol.kind === 'terminal') {
        marks.push({ t: 'circle', cx, cy: top + 8, r: 4, stroke: '#111111', sw: 1.2 });
      } else {
        marks.push({ t: 'circle', cx, cy: top + 8, r: 3, fill: '#111111', stroke: '#111111', sw: 0.6 });
      }
      const device = symbol.deviceId ? board.devices.find((item) => item.id === symbol.deviceId) : null;
      const terminal = symbol.terminal ? ` · ${symbol.terminal}` : '';
      marks.push({ t: 'text', x: symbol.x + 36, y: symbol.y + 16, text: `${symbol.label}${terminal}${device ? ` · ${device.tag}` : ''}`, size: 10, anchor: 'start' });
    }
    for (const wire of schematic.wires.filter((item) => item.sheetId === sheetId)) {
      for (let index = 1; index < wire.points.length; index += 1) {
        const from = wire.points[index - 1]!;
        const to = wire.points[index]!;
        marks.push({ t: 'line', x1: from.x, y1: from.y, x2: to.x, y2: to.y, dash: true, sw: 1.1 });
      }
      if (wire.note) {
        const at = wire.points[0];
        if (at) marks.push({ t: 'text', x: at.x, y: at.y - 4, text: wire.note, size: 9, anchor: 'start' });
      }
    }
    return { width, height, marks, hits: [] };
  });
}
