import type { CircuitOrigin, CircuitRawValue, PanelCircuit, ScheduleListKind } from './types';

export type ScheduleField =
  | 'circuitNumber'
  | 'description'
  | 'templateId'
  | 'boardName'
  | 'sectionName'
  | 'busName'
  | 'fedFrom'
  | 'rcdGroupKey'
  | 'phase'
  | 'poles'
  | 'amps'
  | 'curve'
  | 'kiloAmps'
  | 'cable'
  | 'cores'
  | 'sectionMm'
  | 'material'
  | 'powerKw'
  | 'loadAmps'
  | 'outletCount'
  | 'copies'
  | 'linkedCircuitNumber'
  | 'listKind'
  | 'reserve'
  | 'note'
  | 'controlVoltage'
  | 'coilVoltage'
  | 'controlSupply'
  | 'controlGroup'
  | 'feedsBoard'
  | 'options';

export const SCHEDULE_FIELD_LABELS: Record<ScheduleField, string> = {
  circuitNumber: 'מספר מעגל',
  description: 'תיאור',
  templateId: 'סוג מעגל',
  boardName: 'לוח',
  sectionName: 'שדה',
  busName: 'פס',
  fedFrom: 'לוח מזין',
  rcdGroupKey: 'קבוצת פחת',
  phase: 'פאזה',
  poles: 'קטבים',
  amps: 'זרם',
  curve: 'אופיין',
  kiloAmps: 'כושר ניתוק',
  cable: 'כבל',
  cores: 'גידים',
  sectionMm: 'חתך',
  material: 'חומר',
  powerKw: 'הספק',
  loadAmps: 'זרם עומס',
  outletCount: 'יציאות',
  copies: 'עותקים',
  linkedCircuitNumber: 'מעגל משויך',
  listKind: 'סוג רשימה',
  reserve: 'רזרבה',
  note: 'הערה',
  controlVoltage: 'מתח פיקוד',
  coilVoltage: 'מתח סליל',
  controlSupply: 'סוג פיקוד',
  controlGroup: 'קבוצת פיקוד',
  feedsBoard: 'לוח מוזן',
  options: 'מאפייני תבנית',
};

export interface HeaderMap {
  readonly columns: Readonly<Record<number, ScheduleField>>;
  readonly name: string;
}

export interface ImportedScheduleRow {
  readonly circuitNumber: string;
  readonly description: string;
  readonly templateId: string | null;
  readonly boardName: string;
  readonly sectionName: string;
  readonly busName: string;
  readonly fedFrom: string;
  readonly rcdGroupKey: string;
  readonly phase: PanelCircuit['phase'];
  readonly poles: number | null;
  readonly amps: number | null;
  readonly curve: string | null;
  readonly kiloAmps: number | null;
  readonly cable: string;
  readonly powerKw: number | null;
  readonly loadAmps: number | null;
  readonly outletCount: number | null;
  readonly copies: number | null;
  readonly linkedCircuitNumber: string;
  readonly listKind: ScheduleListKind;
  readonly reserve: boolean;
  readonly note: string;
  readonly controlVoltage: string;
  readonly coilVoltage: string;
  readonly controlSupplyKind: 'ac' | 'dc' | null;
  readonly controlGroup: string;
  readonly feedsBoard: string;
  readonly options: string;
  readonly missingKeys: readonly string[];
  readonly raw: readonly CircuitRawValue[];
  readonly origin: CircuitOrigin;
}

export interface TextAnchor {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly style?: string;
}

const ALIASES: Record<ScheduleField, readonly string[]> = {
  circuitNumber: ['מספר מעגל', 'מס מעגל', 'מעגל', 'circuit', 'circuit no', 'no', 'מס׳', 'מספר'],
  description: ['תיאור', 'שם', 'description', 'name', 'ייעוד'],
  templateId: ['סוג מעגל', 'תבנית', 'template', 'type'],
  boardName: ['לוח', 'board', 'panel'],
  sectionName: ['שדה', 'section', 'field'],
  busName: ['פס', 'פס חלוקה', 'bus'],
  fedFrom: ['לוח מזין', 'מוזן מ', 'הזנה מלוח', 'fed from', 'from board'],
  rcdGroupKey: ['קבוצת פחת', 'פחת', 'rcd'],
  phase: ['פאזה', 'phase'],
  poles: ['קטבים', 'poles', 'p'],
  amps: ['זרם', 'אמפר', 'amps', 'in'],
  curve: ['אופיין', 'curve'],
  kiloAmps: ['כושר ניתוק', 'ka', 'icu'],
  cable: ['כבל', 'cable'],
  cores: ['גידים', 'מספר גידים', 'cores'],
  sectionMm: ['חתך', 'חתך מוליכים', 'mm2', 'section'],
  material: ['חומר', 'material'],
  powerKw: ['הספק', 'kw', 'power'],
  loadAmps: ['זרם עומס', 'load'],
  outletCount: ['יציאות', 'outlets'],
  copies: ['עותקים', 'כמות', 'copies', 'qty'],
  linkedCircuitNumber: ['מעגל פיקוד', 'שיוך', 'linked'],
  listKind: ['סוג רשימה', 'list'],
  reserve: ['רזרבה', 'reserve', 'spare'],
  note: ['הערות', 'הערה', 'notes', 'note'],
  controlVoltage: ['מתח פיקוד', 'control voltage'],
  coilVoltage: ['מתח סליל', 'coil'],
  controlSupply: ['סוג פיקוד', 'ac dc'],
  controlGroup: ['קבוצת פיקוד', 'מא״ז פיקוד', 'control group'],
  feedsBoard: ['לוח מוזן', 'feeds board'],
  options: ['מאפייני תבנית', 'options'],
};

function normalHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[."']/g, '').replace(/\s+/g, ' ');
}

export function suggestHeaderMap(headers: readonly string[]): HeaderMap {
  const columns: Record<number, ScheduleField> = {};
  const used = new Set<ScheduleField>();
  headers.forEach((header, index) => {
    const key = normalHeader(header);
    if (!key) return;
    const field = (Object.keys(ALIASES) as ScheduleField[]).find((item) => !used.has(item) && ALIASES[item].some((alias) => normalHeader(alias) === key || key.includes(normalHeader(alias))));
    if (!field) return;
    columns[index] = field;
    used.add(field);
  });
  return { columns, name: '' };
}

export function parseNumberToken(value: string): number | null {
  const match = value.trim().replace(/,/g, '.').match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const number = Number(match[0]);
  return Number.isFinite(number) ? number : null;
}

/** Recognises a cable only when the core count and the section are both present. */
export function parseCableToken(value: string): { cable: string; recognized: boolean } {
  const text = value.trim();
  if (!text) return { cable: '', recognized: false };
  const sized = text.match(/(\d+)\s*[x×]\s*(\d+(?:\.\d+)?)/i);
  if (!sized) return { cable: text, recognized: false };
  const cores = sized[1];
  const section = sized[2];
  const type = /nyy|nym|xlpe|n2xy/i.exec(text)?.[0]?.toUpperCase() ?? '';
  const material = /אלומיניום|aluminum|aluminium|\bal\b/i.test(text) ? 'אלומיניום' : /נחושת|copper|\bcu\b/i.test(text) ? 'נחושת' : '';
  const cable = [type, `${cores}×${section}`, material].filter(Boolean).join(' ');
  return { cable, recognized: true };
}

function phaseOf(value: string): PanelCircuit['phase'] {
  const text = value.trim().toUpperCase().replace(/\s/g, '');
  if (text === 'L1' || text === 'R' || text === 'פאזה1') return 'L1';
  if (text === 'L2' || text === 'S' || text === 'פאזה2') return 'L2';
  if (text === 'L3' || text === 'T' || text === 'פאזה3') return 'L3';
  if (text.includes('3') || text === 'L1L2L3') return 'L1L2L3';
  return null;
}

function cell(row: readonly string[], map: HeaderMap, field: ScheduleField): string {
  const entry = Object.entries(map.columns).find(([, value]) => value === field);
  if (!entry) return '';
  return (row[Number(entry[0])] ?? '').trim();
}

export function parseScheduleMatrix(
  matrix: readonly (readonly string[])[],
  map: HeaderMap,
  origin: CircuitOrigin,
  sourceLabel: string,
): { rows: ImportedScheduleRow[]; warnings: string[] } {
  if (matrix.length === 0) return { rows: [], warnings: ['אין שורות'] };
  const warnings: string[] = [];
  const rows: ImportedScheduleRow[] = [];
  matrix.forEach((line, index) => {
    if (line.every((item) => !item.trim())) return;
    const number = cell(line, map, 'circuitNumber');
    const description = cell(line, map, 'description');
    const note = cell(line, map, 'note');
    const reserveText = cell(line, map, 'reserve');
    const reserve = /רזרבה|spare|reserve/i.test(`${reserveText} ${description} ${note}`) || reserveText === '1' || reserveText.toLowerCase() === 'true';
    if (!number && !description && !reserve) return;
    const cableRaw = cell(line, map, 'cable');
    const cores = cell(line, map, 'cores');
    const sectionMm = cell(line, map, 'sectionMm');
    const material = cell(line, map, 'material');
    const combined = cableRaw || [cores && sectionMm ? `${cores}×${sectionMm}` : '', material].filter(Boolean).join(' ');
    const cable = parseCableToken(combined);
    const listText = cell(line, map, 'listKind');
    const listKind: ScheduleListKind = /פיקוד|control/i.test(listText) ? 'control' : 'circuit';
    const missing: string[] = [];
    if (!number && !reserve) missing.push('circuitNumber');
    if (!description && !reserve) missing.push('description');
    const raw: CircuitRawValue[] = Object.entries(map.columns).map(([column, field]) => ({
      field,
      raw: (line[Number(column)] ?? '').trim(),
      parsed: field === 'cable' ? cable.cable : (line[Number(column)] ?? '').trim(),
      source: `${sourceLabel}:${index + 1}`,
    })).filter((item) => item.raw);
    const seen = rows.some((item) => item.circuitNumber && item.circuitNumber === number && item.listKind === listKind && item.boardName === cell(line, map, 'boardName'));
    if (seen) warnings.push(`מספר ${number} מופיע יותר מפעם אחת`);
    rows.push({
      circuitNumber: number,
      description: description || note,
      templateId: cell(line, map, 'templateId') || null,
      boardName: cell(line, map, 'boardName'),
      sectionName: cell(line, map, 'sectionName'),
      busName: cell(line, map, 'busName'),
      fedFrom: cell(line, map, 'fedFrom'),
      rcdGroupKey: cell(line, map, 'rcdGroupKey'),
      phase: phaseOf(cell(line, map, 'phase')),
      poles: parseNumberToken(cell(line, map, 'poles')),
      amps: parseNumberToken(cell(line, map, 'amps')),
      curve: cell(line, map, 'curve') || null,
      kiloAmps: parseNumberToken(cell(line, map, 'kiloAmps')),
      cable: cable.cable,
      powerKw: parseNumberToken(cell(line, map, 'powerKw')),
      loadAmps: parseNumberToken(cell(line, map, 'loadAmps')),
      outletCount: parseNumberToken(cell(line, map, 'outletCount')),
      copies: parseNumberToken(cell(line, map, 'copies')),
      linkedCircuitNumber: cell(line, map, 'linkedCircuitNumber'),
      listKind,
      reserve,
      note,
      controlVoltage: cell(line, map, 'controlVoltage'),
      coilVoltage: cell(line, map, 'coilVoltage'),
      controlSupplyKind: /dc/i.test(cell(line, map, 'controlSupply')) ? 'dc' : /ac/i.test(cell(line, map, 'controlSupply')) ? 'ac' : null,
      controlGroup: cell(line, map, 'controlGroup'),
      feedsBoard: cell(line, map, 'feedsBoard'),
      options: cell(line, map, 'options'),
      missingKeys: missing,
      raw,
      origin,
    });
  });
  return { rows, warnings };
}

export function parseDelimited(text: string): string[][] {
  return text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((line) => line.trim().length > 0).map((line) => {
    const delimiter = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ',';
    return line.split(delimiter).map((cell) => cell.trim().replace(/^"|"$/g, ''));
  });
}

export interface WorldRect {
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
}

/** Keeps anchors whose insertion point lies inside the rectangle. Order is unchanged. */
export function textsInRect(items: readonly TextAnchor[], rect: WorldRect): TextAnchor[] {
  const left = Math.min(rect.x0, rect.x1);
  const right = Math.max(rect.x0, rect.x1);
  const bottom = Math.min(rect.y0, rect.y1);
  const top = Math.max(rect.y0, rect.y1);
  return items.filter((item) => item.x >= left && item.x <= right && item.y >= bottom && item.y <= top);
}

/** Groups readable text into rows by Y, then columns by X. This is not an AutoCAD TABLE entity. */
export function clusterTextTable(items: readonly TextAnchor[], yTolerance = 8, xGap = 40): string[][] {
  const sorted = items.filter((item) => item.text.trim()).map((item) => ({ ...item, text: item.text.trim() })).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: TextAnchor[][] = [];
  for (const item of sorted) {
    const line = lines.find((group) => Math.abs(group[0]!.y - item.y) <= yTolerance);
    if (line) line.push(item);
    else lines.push([item]);
  }
  return lines.map((line) => {
    const cells = [...line].sort((a, b) => a.x - b.x);
    const merged: string[] = [];
    let lastX = Number.NEGATIVE_INFINITY;
    for (const cell of cells) {
      const distance = cell.x - lastX;
      if (merged.length > 0 && distance < xGap) {
        const glue = cell.text.length <= 1;
        merged[merged.length - 1] = glue ? `${merged[merged.length - 1]}${cell.text}` : `${merged[merged.length - 1]} ${cell.text}`;
      } else merged.push(cell.text);
      lastX = cell.x;
    }
    return merged;
  });
}

export function linkControlRows(rows: readonly ImportedScheduleRow[]): { linked: number; open: string[] } {
  const numbers = new Set(rows.filter((row) => row.listKind === 'circuit').map((row) => row.circuitNumber).filter(Boolean));
  const open = rows.filter((row) => row.listKind === 'control' && row.linkedCircuitNumber && !numbers.has(row.linkedCircuitNumber)).map((row) => row.linkedCircuitNumber);
  const linked = rows.filter((row) => row.listKind === 'control' && row.linkedCircuitNumber && numbers.has(row.linkedCircuitNumber)).length;
  return { linked, open };
}

export const IMPORT_PROFILE_KEY = 'exlfy.panel-designer.import-maps';
export const PANEL_TEMPLATE_KEY = 'exlfy.panel-designer.panel-templates';

export function exportBrowserBackup(profiles: unknown, templates: unknown): string {
  return JSON.stringify({ kind: 'exlfy-panel-schedule-backup', profiles, templates });
}

export function readBrowserBackup(text: string): { profiles: unknown; templates: unknown } | null {
  try {
    const parsed = JSON.parse(text) as { kind?: string; profiles?: unknown; templates?: unknown };
    if (parsed.kind !== 'exlfy-panel-schedule-backup') return null;
    return { profiles: parsed.profiles ?? [], templates: parsed.templates ?? [] };
  } catch {
    return null;
  }
}
