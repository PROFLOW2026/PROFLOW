import type { PanelDevice } from './types';

/** Generic families for the working catalog. Not manufacturer models. */
export type DeviceFamily =
  | 'mcb'
  | 'main'
  | 'rcd'
  | 'rcbo'
  | 'contactor'
  | 'relay'
  | 'timer'
  | 'selector'
  | 'indicator'
  | 'spd'
  | 'terminal';

export interface CatalogItem {
  readonly id: string;
  readonly family: DeviceFamily;
  readonly category: string;
  readonly name: string;
  readonly poles: number;
  readonly widthModules: number;
  readonly amps: number | null;
  readonly curve: string | null;
  readonly residualMa: number | null;
}

export interface CatalogFields {
  readonly amps: boolean;
  readonly poles: boolean;
  readonly curve: boolean;
  readonly breaking: boolean;
  readonly residual: boolean;
  readonly circuit: boolean;
}

const FIELDS: Record<DeviceFamily, CatalogFields> = {
  mcb: { amps: true, poles: true, curve: true, breaking: true, residual: false, circuit: true },
  main: { amps: true, poles: true, curve: true, breaking: true, residual: false, circuit: false },
  rcd: { amps: true, poles: true, curve: false, breaking: false, residual: true, circuit: false },
  rcbo: { amps: true, poles: true, curve: true, breaking: true, residual: true, circuit: true },
  contactor: { amps: true, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  relay: { amps: false, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  timer: { amps: false, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  selector: { amps: true, poles: true, curve: false, breaking: false, residual: false, circuit: false },
  indicator: { amps: false, poles: false, curve: false, breaking: false, residual: false, circuit: false },
  spd: { amps: false, poles: true, curve: false, breaking: false, residual: false, circuit: false },
  terminal: { amps: true, poles: true, curve: false, breaking: false, residual: false, circuit: false },
};

export const CATALOG: readonly CatalogItem[] = [
  item('mcb-1-c10', 'mcb', 'מא״זים', 'מא״ז חד־קוטבי C10', 1, 10, 'C', null),
  item('mcb-1-c16', 'mcb', 'מא״זים', 'מא״ז חד־קוטבי C16', 1, 16, 'C', null),
  item('mcb-1-c20', 'mcb', 'מא״זים', 'מא״ז חד־קוטבי C20', 1, 20, 'C', null),
  item('mcb-1-c25', 'mcb', 'מא״זים', 'מא״ז חד־קוטבי C25', 1, 25, 'C', null),
  item('mcb-1-c32', 'mcb', 'מא״זים', 'מא״ז חד־קוטבי C32', 1, 32, 'C', null),
  item('mcb-3-c16', 'mcb', 'מא״זים', 'מא״ז תלת־קוטבי C16', 3, 16, 'C', null),
  item('mcb-3-c25', 'mcb', 'מא״זים', 'מא״ז תלת־קוטבי C25', 3, 25, 'C', null),
  item('mcb-3-c32', 'mcb', 'מא״זים', 'מא״ז תלת־קוטבי C32', 3, 32, 'C', null),
  item('main-3-40', 'main', 'מפסקים ראשיים', 'מפסק ראשי 3P 40A', 3, 40, null, null),
  item('main-3-63', 'main', 'מפסקים ראשיים', 'מפסק ראשי 3P 63A', 3, 63, null, null),
  item('rcd-2-40-30', 'rcd', 'מפסקי מגן', 'מפסק מגן 2P 40A 30mA', 2, 40, null, 30),
  item('rcd-4-40-30', 'rcd', 'מפסקי מגן', 'מפסק מגן 4P 40A 30mA', 4, 40, null, 30),
  item('rcd-4-63-30', 'rcd', 'מפסקי מגן', 'מפסק מגן 4P 63A 30mA', 4, 63, null, 30),
  item('rcd-4-40-300', 'rcd', 'מפסקי מגן', 'מפסק מגן 4P 40A 300mA', 4, 40, null, 300),
  item('rcbo-1-c16-30', 'rcbo', 'מפסקים משולבים', 'מפסק משולב C16 30mA', 1, 16, 'C', 30),
  item('rcbo-1-c20-30', 'rcbo', 'מפסקים משולבים', 'מפסק משולב C20 30mA', 1, 20, 'C', 30),
  item('contactor-2-25', 'contactor', 'מגען וממסר', 'מגען 2P 25A', 2, 25, null, null),
  item('contactor-4-40', 'contactor', 'מגען וממסר', 'מגען 4P 40A', 4, 40, null, null),
  item('relay-1', 'relay', 'מגען וממסר', 'ממסר', 1, null, null, null),
  item('timer-1', 'timer', 'בקרה', 'שעון', 1, null, null, null),
  item('selector-1', 'selector', 'בקרה', 'בורר', 1, null, null, null),
  item('indicator-1', 'indicator', 'חיווי', 'נורת חיווי', 1, null, null, null),
  item('spd-4', 'spd', 'הגנות', 'מגן מתח יתר', 4, null, null, null),
  item('terminal-1', 'terminal', 'מהדקים', 'מהדק', 1, null, null, null),
];

function item(
  id: string,
  family: DeviceFamily,
  category: string,
  name: string,
  poles: number,
  amps: number | null,
  curve: string | null,
  residualMa: number | null,
): CatalogItem {
  return { id, family, category, name, poles, widthModules: Math.max(1, poles), amps, curve, residualMa };
}

export function catalogById(id: string): CatalogItem | undefined {
  return CATALOG.find((entry) => entry.id === id);
}

export function catalogCategories(): readonly string[] {
  return [...new Set(CATALOG.map((entry) => entry.category))];
}

export function catalogFields(family: DeviceFamily): CatalogFields {
  return FIELDS[family];
}

export function familyOf(device: Pick<PanelDevice, 'libraryItemId' | 'poles' | 'rating'>): DeviceFamily {
  const known = catalogById(device.libraryItemId);
  if (known) return known.family;
  const id = (device.libraryItemId ?? '').toLowerCase();
  if (id.includes('rcbo') || (device.rating.residualMa != null && device.rating.curve)) return 'rcbo';
  if (id.includes('rcd') || device.rating.residualMa != null) return 'rcd';
  if (id.includes('spd') || id.includes('surge')) return 'spd';
  if (id.includes('contactor') || id.includes('contctor')) return 'contactor';
  if (id.includes('relay')) return 'relay';
  if (id.includes('timer') || id.includes('clock')) return 'timer';
  if (id.includes('terminal')) return 'terminal';
  if (id.includes('indicator') || id.includes('lamp')) return 'indicator';
  if (id.includes('selector')) return 'selector';
  if (id.includes('breaker') || device.rating.description.includes('ראשי')) return 'main';
  return 'mcb';
}

const FAMILY_NAME: Record<DeviceFamily, string> = {
  mcb: 'מא״ז',
  main: 'מפסק ראשי',
  rcd: 'מפסק מגן',
  rcbo: 'מפסק משולב',
  contactor: 'מגען',
  relay: 'ממסר',
  timer: 'שעון',
  selector: 'בורר',
  indicator: 'נורת חיווי',
  spd: 'מגן מתח יתר',
  terminal: 'מהדק',
};

export function familyName(family: DeviceFamily): string {
  return FAMILY_NAME[family];
}

/** Equipment description from the live rating, never from a raw block name or a circuit title. */
export function equipmentLabel(device: Pick<PanelDevice, 'libraryItemId' | 'poles' | 'rating'>): string {
  const family = familyOf(device);
  const parts = [FAMILY_NAME[family], `${device.poles}P`];
  if (device.rating.curve) parts.push(device.rating.curve);
  if (device.rating.amps != null) parts.push(`${device.rating.amps}A`);
  if (device.rating.residualMa != null) parts.push(`${device.rating.residualMa}mA`);
  if (device.rating.kiloAmps != null) parts.push(`${device.rating.kiloAmps}kA`);
  return parts.join(' ');
}
