import type { PanelDevice } from './types';

/**
 * Generic families. A composed item is not a verified commercial model.
 * Manufacturer catalogs can be added later beside these ranges.
 */
export type DeviceFamily =
  | 'mcb'
  | 'main'
  | 'isolator'
  | 'mccb'
  | 'rcd'
  | 'rcbo'
  | 'contactor'
  | 'relay'
  | 'step'
  | 'timer'
  | 'selector'
  | 'indicator'
  | 'pushbutton'
  | 'estop'
  | 'float'
  | 'photocell'
  | 'presence'
  | 'delay'
  | 'overload'
  | 'softstarter'
  | 'vfd'
  | 'meter'
  | 'ct'
  | 'phasemonitor'
  | 'ats'
  | 'buzzer'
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
  readonly kiloAmps: number | null;
  /** Always generic until a manufacturer record is verified. */
  readonly verifiedModel: false;
}

export interface CatalogFields {
  readonly amps: boolean;
  readonly poles: boolean;
  readonly curve: boolean;
  readonly breaking: boolean;
  readonly residual: boolean;
  readonly circuit: boolean;
}

const FAMILIES: readonly DeviceFamily[] = [
  'mcb', 'main', 'isolator', 'mccb', 'rcd', 'rcbo', 'contactor', 'relay', 'step', 'timer', 'selector', 'indicator',
  'pushbutton', 'estop', 'float', 'photocell', 'presence', 'delay', 'overload', 'softstarter', 'vfd', 'meter', 'ct', 'phasemonitor', 'ats', 'buzzer',
  'spd', 'terminal',
];

const FIELDS: Record<DeviceFamily, CatalogFields> = {
  mcb: { amps: true, poles: true, curve: true, breaking: true, residual: false, circuit: true },
  main: { amps: true, poles: true, curve: false, breaking: true, residual: false, circuit: false },
  isolator: { amps: true, poles: true, curve: false, breaking: false, residual: false, circuit: false },
  mccb: { amps: true, poles: true, curve: false, breaking: true, residual: false, circuit: true },
  rcd: { amps: true, poles: true, curve: false, breaking: false, residual: true, circuit: false },
  rcbo: { amps: true, poles: true, curve: true, breaking: true, residual: true, circuit: true },
  contactor: { amps: true, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  relay: { amps: false, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  step: { amps: false, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  timer: { amps: false, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  selector: { amps: false, poles: true, curve: false, breaking: false, residual: false, circuit: false },
  indicator: { amps: false, poles: false, curve: false, breaking: false, residual: false, circuit: false },
  pushbutton: { amps: false, poles: false, curve: false, breaking: false, residual: false, circuit: true },
  estop: { amps: false, poles: false, curve: false, breaking: false, residual: false, circuit: true },
  float: { amps: false, poles: false, curve: false, breaking: false, residual: false, circuit: true },
  photocell: { amps: false, poles: false, curve: false, breaking: false, residual: false, circuit: true },
  presence: { amps: false, poles: false, curve: false, breaking: false, residual: false, circuit: true },
  delay: { amps: false, poles: false, curve: false, breaking: false, residual: false, circuit: true },
  overload: { amps: true, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  softstarter: { amps: true, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  vfd: { amps: true, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  meter: { amps: false, poles: true, curve: false, breaking: false, residual: false, circuit: false },
  ct: { amps: true, poles: false, curve: false, breaking: false, residual: false, circuit: false },
  phasemonitor: { amps: false, poles: true, curve: false, breaking: false, residual: false, circuit: true },
  ats: { amps: true, poles: true, curve: false, breaking: false, residual: false, circuit: false },
  buzzer: { amps: false, poles: false, curve: false, breaking: false, residual: false, circuit: true },
  spd: { amps: false, poles: true, curve: false, breaking: false, residual: false, circuit: false },
  terminal: { amps: true, poles: true, curve: false, breaking: false, residual: false, circuit: false },
};

const FAMILY_NAME: Record<DeviceFamily, string> = {
  mcb: 'מא״ז',
  main: 'מפסק ראשי',
  isolator: 'מנתק',
  mccb: 'מפסק יצוק',
  rcd: 'מפסק מגן',
  rcbo: 'מפסק משולב',
  contactor: 'מגען',
  relay: 'ממסר',
  step: 'ממסר צעד',
  timer: 'שעון',
  selector: 'בורר',
  indicator: 'נורת חיווי',
  pushbutton: 'לחצן',
  estop: 'לחצן חירום',
  float: 'מצוף',
  photocell: 'חיישן אור',
  presence: 'גלאי נוכחות',
  delay: 'ממסר השהיה',
  overload: 'ממסר עומס יתר',
  softstarter: 'מתנע רך',
  vfd: 'וסת תדר',
  meter: 'מונה',
  ct: 'שנאי זרם',
  phasemonitor: 'ממסר פאזה',
  ats: 'החלפת מקורות',
  buzzer: 'זמזם',
  spd: 'מגן מתח יתר',
  terminal: 'מהדק',
};

const CATEGORY: Record<DeviceFamily, string> = {
  mcb: 'מא״זים',
  main: 'מפסקים ראשיים',
  isolator: 'מנתקים',
  mccb: 'מפסקים יצוקים',
  rcd: 'מפסקי מגן',
  rcbo: 'מפסקים משולבים',
  contactor: 'מגענים',
  relay: 'ממסרים',
  step: 'ממסרים',
  timer: 'שעונים',
  selector: 'בוררים',
  indicator: 'אביזרי פיקוד והגנה',
  pushbutton: 'אביזרי פיקוד והגנה',
  estop: 'אביזרי פיקוד והגנה',
  float: 'אביזרי פיקוד והגנה',
  photocell: 'אביזרי פיקוד והגנה',
  presence: 'אביזרי פיקוד והגנה',
  delay: 'ממסרים',
  overload: 'ממסרים',
  softstarter: 'מנועים',
  vfd: 'מנועים',
  meter: 'מדידה',
  ct: 'מדידה',
  phasemonitor: 'ממסרים',
  ats: 'הזנות',
  buzzer: 'אביזרי פיקוד והגנה',
  spd: 'אביזרי פיקוד והגנה',
  terminal: 'מהדקים ופסי צבירה',
};

/** Common modular ratings. Not a manufacturer range and not a certified selection table. */
export const CATALOG_AMPS: Record<DeviceFamily, readonly number[]> = {
  mcb: [2, 4, 6, 10, 16, 20, 25, 32, 40, 50, 63],
  main: [25, 32, 40, 50, 63, 80, 100, 125],
  isolator: [20, 32, 40, 63, 80, 100, 125],
  mccb: [16, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 400, 630],
  rcd: [25, 40, 63, 80, 100],
  rcbo: [6, 10, 16, 20, 25, 32, 40, 50, 63],
  contactor: [9, 12, 18, 25, 32, 40, 63, 80],
  relay: [],
  step: [],
  timer: [],
  selector: [],
  indicator: [],
  pushbutton: [],
  estop: [],
  float: [],
  photocell: [],
  presence: [],
  delay: [],
  overload: [0.4, 1, 2.5, 4, 6, 10, 16, 25, 32],
  softstarter: [12, 25, 32, 45, 75],
  vfd: [4, 7, 12, 18, 25, 32],
  meter: [],
  ct: [50, 100, 150, 200, 400],
  phasemonitor: [],
  ats: [40, 63, 100, 160, 250],
  buzzer: [],
  spd: [],
  terminal: [32, 63, 125],
};

export const CATALOG_POLES: Record<DeviceFamily, readonly number[]> = {
  mcb: [1, 2, 3, 4],
  main: [1, 2, 3, 4],
  isolator: [1, 2, 3, 4],
  mccb: [3, 4],
  rcd: [2, 4],
  rcbo: [1, 2, 3, 4],
  contactor: [2, 3, 4],
  relay: [1, 2, 4],
  step: [1],
  timer: [1, 2],
  selector: [1, 3],
  indicator: [1],
  pushbutton: [1],
  estop: [1],
  float: [1],
  photocell: [1],
  presence: [1],
  delay: [1],
  overload: [3],
  softstarter: [3],
  vfd: [3],
  meter: [1, 3],
  ct: [1],
  phasemonitor: [3],
  ats: [3, 4],
  buzzer: [1],
  spd: [1, 2, 3, 4],
  terminal: [1],
};

export const CATALOG_CURVES: Record<DeviceFamily, readonly string[]> = {
  mcb: ['B', 'C', 'D', 'K'],
  main: [],
  isolator: [],
  mccb: [],
  rcd: [],
  rcbo: ['B', 'C', 'D'],
  contactor: [],
  relay: [],
  step: [],
  timer: [],
  selector: [],
  indicator: [],
  pushbutton: [],
  estop: [],
  float: [],
  photocell: [],
  presence: [],
  delay: [],
  overload: [],
  softstarter: [],
  vfd: [],
  meter: [],
  ct: [],
  phasemonitor: [],
  ats: [],
  buzzer: [],
  spd: [],
  terminal: [],
};

export const CATALOG_RESIDUAL: Record<DeviceFamily, readonly number[]> = {
  mcb: [],
  main: [],
  isolator: [],
  mccb: [],
  rcd: [10, 30, 100, 300, 500],
  rcbo: [10, 30, 100, 300],
  contactor: [],
  relay: [],
  step: [],
  timer: [],
  selector: [],
  indicator: [],
  pushbutton: [],
  estop: [],
  float: [],
  photocell: [],
  presence: [],
  delay: [],
  overload: [],
  softstarter: [],
  vfd: [],
  meter: [],
  ct: [],
  phasemonitor: [],
  ats: [],
  buzzer: [],
  spd: [],
  terminal: [],
};

export const CATALOG_KA: Record<DeviceFamily, readonly number[]> = {
  mcb: [6, 10],
  main: [6, 10, 15],
  isolator: [],
  mccb: [25, 36, 50],
  rcd: [],
  rcbo: [6, 10],
  contactor: [],
  relay: [],
  step: [],
  timer: [],
  selector: [],
  indicator: [],
  pushbutton: [],
  estop: [],
  float: [],
  photocell: [],
  presence: [],
  delay: [],
  overload: [],
  softstarter: [],
  vfd: [],
  meter: [],
  ct: [],
  phasemonitor: [],
  ats: [],
  buzzer: [],
  spd: [],
  terminal: [],
};

export function catalogFields(family: DeviceFamily): CatalogFields {
  return FIELDS[family];
}

export function familyName(family: DeviceFamily): string {
  return FAMILY_NAME[family];
}

export function catalogCategories(): readonly string[] {
  return [...new Set(FAMILIES.map((family) => CATEGORY[family]))];
}

export function catalogFamilies(): readonly { family: DeviceFamily; category: string }[] {
  return FAMILIES.map((family) => ({ family, category: CATEGORY[family] }));
}

const SINGLE_MODULE = new Set<DeviceFamily>([
  'indicator', 'pushbutton', 'estop', 'float', 'photocell', 'presence', 'buzzer', 'delay', 'ct', 'meter', 'phasemonitor',
]);

function widthFor(family: DeviceFamily, poles: number): number {
  return Math.max(1, SINGLE_MODULE.has(family) ? 1 : poles);
}

export function composeCatalogItem(input: {
  family: DeviceFamily;
  poles?: number;
  amps?: number | null;
  curve?: string | null;
  residualMa?: number | null;
  kiloAmps?: number | null;
}): CatalogItem {
  const fields = FIELDS[input.family];
  const poles = CATALOG_POLES[input.family].includes(input.poles ?? 0)
    ? input.poles!
    : CATALOG_POLES[input.family][0] ?? 1;
  const amps = fields.amps ? input.amps ?? CATALOG_AMPS[input.family][0] ?? null : null;
  const curve = fields.curve ? (input.curve ?? CATALOG_CURVES[input.family][0] ?? null) : null;
  const residualMa = fields.residual ? input.residualMa ?? CATALOG_RESIDUAL[input.family][0] ?? null : null;
  const kiloAmps = fields.breaking ? input.kiloAmps ?? CATALOG_KA[input.family][0] ?? null : null;
  const id = catalogId({ family: input.family, poles, curve, amps, residualMa });
  const bits = [FAMILY_NAME[input.family], `${poles}P`];
  if (curve) bits.push(curve);
  if (amps != null) bits.push(`${amps}A`);
  if (residualMa != null) bits.push(`${residualMa}mA`);
  if (kiloAmps != null) bits.push(`${kiloAmps}kA`);
  return {
    id,
    family: input.family,
    category: CATEGORY[input.family],
    name: `${bits.join(' ')} · גנרי`,
    poles,
    widthModules: widthFor(input.family, poles),
    amps,
    curve,
    residualMa,
    kiloAmps,
    verifiedModel: false,
  };
}

/** Stable id. Legacy boards keep ids such as `mcb-1-c10` and `rcd-4-40-30`. */
export function catalogId(input: {
  family: DeviceFamily;
  poles: number;
  curve?: string | null;
  amps?: number | null;
  residualMa?: number | null;
}): string {
  if (input.curve && input.amps != null) {
    const base = `${input.family}-${input.poles}-${input.curve.toLowerCase()}${input.amps}`;
    return input.residualMa != null ? `${base}-${input.residualMa}` : base;
  }
  if (input.amps != null) {
    return input.residualMa != null
      ? `${input.family}-${input.poles}-${input.amps}-${input.residualMa}`
      : `${input.family}-${input.poles}-${input.amps}`;
  }
  return `${input.family}-${input.poles}`;
}

function parseCatalogId(id: string): CatalogItem | undefined {
  const parts = id.split('-');
  const family = parts[0] as DeviceFamily;
  if (!FAMILIES.includes(family)) return undefined;
  const poles = Number(parts[1]);
  if (!Number.isFinite(poles) || poles < 1) return undefined;
  let curve: string | null = null;
  let amps: number | null = null;
  let residualMa: number | null = null;
  const rated = parts[2];
  if (rated && /^[bcdk]\d+$/i.test(rated)) {
    curve = rated[0]!.toUpperCase();
    amps = Number(rated.slice(1));
    if (parts[3] && /^\d+$/.test(parts[3])) residualMa = Number(parts[3]);
  } else if (rated && /^\d+$/.test(rated)) {
    amps = Number(rated);
    if (parts[3] && /^\d+$/.test(parts[3])) residualMa = Number(parts[3]);
  }
  return composeCatalogItem({ family, poles, amps, curve, residualMa });
}

function preset(family: DeviceFamily, poles: number, amps: number | null = null, curve: string | null = null, residualMa: number | null = null): CatalogItem {
  return composeCatalogItem({ family, poles, amps, curve, residualMa });
}

/** Shortcuts shown as cards. Any other rating is composed by the picker, not missing from the library. */
export const CATALOG: readonly CatalogItem[] = [
  preset('mcb', 1, 6, 'C'),
  preset('mcb', 1, 10, 'C'),
  preset('mcb', 1, 16, 'C'),
  preset('mcb', 1, 16, 'B'),
  preset('mcb', 1, 20, 'C'),
  preset('mcb', 1, 25, 'C'),
  preset('mcb', 1, 32, 'C'),
  preset('mcb', 1, 40, 'C'),
  preset('mcb', 1, 63, 'C'),
  preset('mcb', 3, 16, 'C'),
  preset('mcb', 3, 25, 'C'),
  preset('mcb', 3, 32, 'C'),
  preset('mcb', 3, 40, 'C'),
  preset('mcb', 3, 63, 'C'),
  preset('main', 3, 40),
  preset('main', 3, 63),
  preset('main', 3, 100),
  preset('main', 4, 63),
  preset('isolator', 3, 63),
  preset('isolator', 4, 125),
  preset('mccb', 3, 100),
  preset('mccb', 3, 250),
  preset('rcd', 2, 40, null, 30),
  preset('rcd', 4, 40, null, 30),
  preset('rcd', 4, 63, null, 30),
  preset('rcd', 4, 40, null, 300),
  preset('rcbo', 1, 16, 'C', 30),
  preset('rcbo', 1, 20, 'C', 30),
  preset('rcbo', 3, 32, 'C', 30),
  preset('contactor', 2, 25),
  preset('contactor', 4, 40),
  preset('relay', 1),
  preset('step', 1),
  preset('timer', 1),
  preset('selector', 1),
  preset('selector', 3),
  preset('indicator', 1),
  preset('pushbutton', 1),
  preset('estop', 1),
  preset('float', 1),
  preset('photocell', 1),
  preset('presence', 1),
  preset('delay', 1),
  preset('overload', 3, 10),
  preset('softstarter', 3, 25),
  preset('vfd', 3, 12),
  preset('meter', 3),
  preset('ct', 1, 100),
  preset('phasemonitor', 3),
  preset('ats', 4, 100),
  preset('buzzer', 1),
  preset('spd', 4),
  preset('terminal', 1, 63),
];

export function catalogById(id: string): CatalogItem | undefined {
  return CATALOG.find((entry) => entry.id === id) ?? parseCatalogId(id);
}

export function familyOf(device: Pick<PanelDevice, 'libraryItemId' | 'poles' | 'rating'>): DeviceFamily {
  const known = catalogById(device.libraryItemId);
  if (known) return known.family;
  const id = (device.libraryItemId ?? '').toLowerCase();
  if (id.includes('rcbo') || (device.rating.residualMa != null && device.rating.curve)) return 'rcbo';
  if (id.includes('rcd') || device.rating.residualMa != null) return 'rcd';
  if (id.includes('mccb') || id.includes('mould') || id.includes('mold')) return 'mccb';
  if (id.includes('isolat') || id.includes('2psw')) return 'isolator';
  if (id.includes('spd') || id.includes('surge')) return 'spd';
  if (id.includes('contactor') || id.includes('contctor')) return 'contactor';
  if (id.includes('pushbutton') || id.includes('startstop')) return 'pushbutton';
  if (id.includes('estop') || id.includes('emergency')) return 'estop';
  if (id.includes('float')) return 'float';
  if (id.includes('photocell') || id.includes('lightsensor')) return 'photocell';
  if (id.includes('presence')) return 'presence';
  if (id.includes('overload')) return 'overload';
  if (id.includes('softstarter') || id.includes('softstart')) return 'softstarter';
  if (id.includes('vfd') || id.includes('inverter')) return 'vfd';
  if (id.includes('phasemonitor') || id.includes('phasefail')) return 'phasemonitor';
  if (id.includes('buzzer')) return 'buzzer';
  if (id.startsWith('ats') || id.includes('-ats')) return 'ats';
  if (id.startsWith('ct') || id.includes('currenttransformer')) return 'ct';
  if (id.includes('meter') && !id.includes('parameter')) return 'meter';
  if (id.includes('delay')) return 'delay';
  if (id.startsWith('step') || id.includes('steprelay')) return 'step';
  if (id.includes('relay')) return 'relay';
  if (id.includes('timer') || id.includes('clock')) return 'timer';
  if (id.includes('terminal') || id === 'dot') return 'terminal';
  if (id.includes('indicator') || id.includes('lamp') || id.includes('phaseled')) return 'indicator';
  if (id.includes('selector') || id.includes('changeover')) return 'selector';
  if (id.includes('breaker') || device.rating.description.includes('ראשי')) return 'main';
  return 'mcb';
}

/** Equipment description from the live rating, never from a raw block name or a circuit title. */
export function equipmentLabel(device: Pick<PanelDevice, 'libraryItemId' | 'poles' | 'rating'>): string {
  if (device.libraryItemId.startsWith('plate-generic')) return device.rating.description.trim() || 'אביזר גנרי';
  const family = familyOf(device);
  const parts = [FAMILY_NAME[family], `${device.poles}P`];
  if (device.rating.curve) parts.push(device.rating.curve);
  if (device.rating.amps != null) parts.push(`${device.rating.amps}A`);
  if (device.rating.residualMa != null) parts.push(`${device.rating.residualMa}mA`);
  if (device.rating.kiloAmps != null) parts.push(`${device.rating.kiloAmps}kA`);
  return parts.join(' ');
}
