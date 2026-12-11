import { composeCatalogItem, type DeviceFamily } from './catalog';
import { applyComposition, type DraftWire, type TemplatePart } from './control-templates';
import { activeBoard, addCircuit, addFeedLink, fieldFreeModules, fieldShortage, findPlacementRail, updateCircuit, updateDevice, type CommandResult } from './document';
import { setDeviceHost } from './layout';
import type { CircuitKind, PanelDocument } from './types';

export interface CircuitOption {
  readonly id: string;
  readonly label: string;
}

export interface CircuitChoice {
  readonly id: string;
  readonly label: string;
  readonly options: readonly CircuitOption[];
  readonly when?: { readonly choice: string; readonly is: readonly string[] };
}

export interface ReadyCircuit {
  readonly id: string;
  readonly title: string;
  readonly category: string;
  readonly systems: readonly string[];
  readonly description: string;
  readonly connectionsDefined: boolean;
  readonly choices: readonly CircuitChoice[];
  readonly defaults: Readonly<Record<string, string>>;
}

export const CIRCUIT_CATEGORIES = ['כוח וחלוקה', 'תאורה', 'פיקוד וחיווי', 'מנועים', 'משאבות', 'מדידה', 'לוחות ומערכות'] as const;
export const CIRCUIT_SYSTEMS = ['הכל', 'מגורים', 'ציבור', 'חינוך', 'משרדים', 'מסחר', 'חניון', 'תעשייה'] as const;

const SHORT_DRAFT = 'טיוטה';
const SHORT_OPEN = 'החיבורים טרם הוגדרו';
const POWER_NOTE = 'הזנת כוח מוצעת. אין מספר הדק.';
const phaseChoice: CircuitChoice = {
  id: 'phase',
  label: 'הזנה',
  options: [
    { id: '1', label: 'חד־פאזי' },
    { id: '3', label: 'תלת־פאזי' },
  ],
};
const polesChoice: CircuitChoice = {
  id: 'poles',
  label: 'קטבים',
  options: [
    { id: '1', label: '1' },
    { id: '2', label: '2' },
    { id: '3', label: '3' },
    { id: '4', label: '4' },
  ],
};
const ampsChoice: CircuitChoice = {
  id: 'amps',
  label: 'זרם',
  options: ['6', '10', '16', '20', '25', '32', '40', '63'].map((id) => ({ id, label: `${id}A` })),
};
const curveChoice: CircuitChoice = {
  id: 'curve',
  label: 'אופיין',
  options: ['B', 'C', 'D'].map((id) => ({ id, label: id })),
};
const kaChoice: CircuitChoice = {
  id: 'ka',
  label: 'כושר ניתוק',
  options: [
    { id: '6', label: '6kA' },
    { id: '10', label: '10kA' },
  ],
};
const residualChoice: CircuitChoice = {
  id: 'residual',
  label: 'זרם פחת',
  options: ['30', '100', '300'].map((id) => ({ id, label: `${id}mA` })),
};
const outputsChoice: CircuitChoice = {
  id: 'outputs',
  label: 'יציאות',
  options: ['1', '2', '3', '4', '6', '8'].map((id) => ({ id, label: id })),
};
const countChoice = (id: string, label: string, when?: CircuitChoice['when']): CircuitChoice => ({
  id,
  label,
  options: Array.from({ length: 13 }, (_, index) => ({ id: String(index), label: String(index) })),
  when,
});
const groupAmps = (id: string, label: string, when?: CircuitChoice['when']): CircuitChoice => ({
  id,
  label,
  options: ['6', '10', '16', '20', '25', '32', '40', '63'].map((item) => ({ id: item, label: `${item}A` })),
  when,
});
const fourPole = { choice: 'rcdPoles', is: ['4'] } as const;

function flag(id: string, label: string, when?: CircuitChoice['when']): CircuitChoice {
  return {
    id,
    label,
    options: [
      { id: 'no', label: 'בלי' },
      { id: 'yes', label: 'עם' },
    ],
    when,
  };
}

const rating = [phaseChoice, polesChoice, ampsChoice, curveChoice, kaChoice];

interface Built {
  readonly title: string;
  readonly kind: CircuitKind;
  readonly sourceNote: string;
  readonly disclaimer: string;
  readonly parts: readonly TemplatePart[];
  readonly wires: readonly DraftWire[];
  readonly power: readonly string[];
  readonly branches: readonly string[];
  readonly busBranches?: readonly string[];
  /** Terminals fed from the circuit breaker, not from the distribution bus. */
  readonly headBranches?: readonly string[];
  readonly phases?: readonly { readonly role: string; readonly phase: 'L1' | 'L2' | 'L3' | 'L1L2L3' }[];
  readonly controlSheet: boolean;
  readonly connectionsDefined: boolean;
  /** Role whose contact switches a controlled phase terminal. Absent when no switch exists. */
  readonly switchedFrom?: string | null;
}

function value(spec: ReadyCircuit, values: Readonly<Record<string, string>>, id: string): string {
  return values[id] ?? spec.defaults[id] ?? '';
}

function polesOf(spec: ReadyCircuit, values: Readonly<Record<string, string>>): number {
  const phase = value(spec, values, 'phase') === '3' ? 3 : 1;
  const asked = Number(value(spec, values, 'poles') || (phase === 3 ? '3' : '1'));
  if (phase === 3) return asked === 4 ? 4 : 3;
  return asked === 2 ? 2 : 1;
}

function ampsOf(spec: ReadyCircuit, values: Readonly<Record<string, string>>, fallback = 16): number {
  const amps = Number(value(spec, values, 'amps') || String(fallback));
  return Number.isFinite(amps) ? amps : fallback;
}

function breaker(role: string, poles: number, amps: number, curve: string, ka: number, family: DeviceFamily = 'mcb'): TemplatePart {
  return { family, poles, amps, curve: family === 'mcb' || family === 'rcbo' ? curve : null, kiloAmps: ka, roleLabel: role };
}

function part(family: DeviceFamily, role: string, poles = 1, amps: number | null = null): TemplatePart {
  return { family, poles, amps, roleLabel: role };
}

function wire(from: string, to: string, note: string, extra: Omit<DraftWire, 'from' | 'to' | 'note'> = {}): DraftWire {
  return { from, to, note, ...extra };
}

function definedNote(text: string): string {
  return `${text} אין מספרי הדקים. זהו הרכב מוצע, לא תכנון מאומת.`;
}

function openNote(text: string): string {
  return `${text} החיבורים טרם הוגדרו. זהו הרכב לעריכה, לא סכמה מאומתת.`;
}

function lighting(spec: ReadyCircuit, values: Readonly<Record<string, string>>, mode: string): Built {
  const poles = polesOf(spec, values);
  const amps = ampsOf(spec, values, 10);
  const curve = value(spec, values, 'curve') || 'C';
  const ka = Number(value(spec, values, 'ka') || '6');
  const outputs = Math.max(1, Math.min(8, Number(value(spec, values, 'outputs') || '1') || 1));
  const withContactor = value(spec, values, 'contactor') === 'yes' || mode === 'contactor';
  const withTimer = mode === 'timer' || value(spec, values, 'timer') === 'yes';
  const withSelector = value(spec, values, 'selector') === 'yes';
  const withIndicator = value(spec, values, 'indicator') === 'yes';
  const withPhotocell = mode === 'photocell' || value(spec, values, 'photocell') === 'yes';
  const withPresence = mode === 'presence' || value(spec, values, 'presence') === 'yes';
  const withStep = mode === 'step';
  const parts: TemplatePart[] = [];
  const wires: DraftWire[] = [];
  const power: string[] = [];
  const branches: string[] = [];
  if (value(spec, values, 'rcd') === 'yes') {
    parts.push({ family: 'rcd', poles: poles >= 3 ? 4 : 2, amps: Math.max(amps, 40), residualMa: Number(value(spec, values, 'residual') || '30'), roleLabel: 'מפסק מגן' });
    power.push('מפסק מגן');
  }
  const directTimer = withTimer && !withContactor && !withSelector && !withPhotocell && !withPresence && !withStep;
  const control = !directTimer && (withTimer || withSelector || withPhotocell || withPresence || withStep || mode === 'buttons');
  if (control) parts.push(breaker('מא״ז פיקוד', 1, 6, 'C', ka));
  const buttonCount = Math.max(1, Math.min(4, Number(value(spec, values, 'buttonCount') || '1') || 1));
  if (withStep) {
    for (let index = 0; index < buttonCount; index += 1) parts.push(part('pushbutton', index === 0 ? 'לחצן' : `לחצן ${index + 1}`));
  }
  if (withTimer) parts.push(part('timer', 'שעון'));
  if (withSelector) parts.push(part('selector', 'בורר'));
  if (withPhotocell) parts.push(part('photocell', 'חיישן אור'));
  if (withPresence) parts.push(part('presence', 'גלאי נוכחות'));
  if (withStep) parts.push(part('step', 'ממסר צעד'));
  if (withIndicator) parts.push(part('indicator', 'נורת חיווי'));
  parts.push(breaker('מא״ז כוח', poles, amps, curve, ka));
  power.push('מא״ז כוח');
  if (directTimer) power.push('שעון');
  if (withContactor) {
    parts.push(part('contactor', 'מגען', poles >= 3 ? 3 : 2, Math.max(amps, 25)));
    power.push('מגען');
  }
  if (outputs > 1) {
    for (let index = 0; index < outputs; index += 1) {
      const role = `יציאה ${index + 1}`;
      parts.push(breaker(role, poles, amps, curve, ka));
      branches.push(role);
    }
  }
  const feed = control ? 'מא״ז פיקוד' : 'מא״ז כוח';
  const coil = withContactor ? 'מגען' : '';
  const sensorOutput = value(spec, values, 'sensorOutput') || (withPresence && !withPhotocell ? 'switched' : 'dry');
  const switched = (role: string, note: string) => wire(feed, coil || role, note, coil
    ? { wireRole: 'coil', join: 'parallel', ofCoil: role, ...(sensorOutput === 'switched' ? { state: 'switched' } : { contact: 'no' as const }) }
    : { wireRole: 'load', join: 'parallel', ofCoil: role, ...(sensorOutput === 'switched' ? { state: 'switched' } : { contact: 'no' as const }) });
  if (withTimer) {
    wires.push(wire(feed, 'שעון', 'הזנת מנגנון השעון, נפרדת ממגע המיתוג. טיוטה, בלי מספר הדק.', { wireRole: 'supply', join: 'parallel' }));
    if (withSelector && coil) {
      wires.push(wire(feed, 'בורר', 'הזנה אל בורר ידני/אפס/אוטומטי. טיוטה, בלי מספר הדק.', { wireRole: 'feed', join: 'parallel' }));
      wires.push(wire('בורר', coil, 'מצב ידני: מגע מוחזק אל הסליל. מצב אפס פתוח. טיוטה, בלי מספר הדק.', { contact: 'no', state: 'ידני', wireRole: 'coil' }));
      wires.push(wire('בורר', coil, 'מצב אוטומטי: מגע NO של השעון אל הסליל. טיוטה, בלי מספר הדק.', { contact: 'no', state: 'אוטומטי', wireRole: 'coil', ofCoil: 'שעון' }));
    } else if (coil) {
      wires.push(wire(feed, coil, 'מגע NO של השעון אל סליל המגען. טיוטה, בלי מספר הדק.', { contact: 'no', wireRole: 'coil', ofCoil: 'שעון', join: 'parallel' }));
    } else {
      wires.push(wire(feed, 'שעון', 'מגע NO של השעון אל יציאת המעגל. אין סגירה בלי צרכן. טיוטה, בלי מספר הדק.', { contact: 'no', wireRole: 'load', ofCoil: 'שעון', join: 'parallel' }));
    }
  }
  if (withSelector && !withTimer && coil) {
    wires.push(wire(feed, 'בורר', 'הזנה אל הבורר. מצב אפס פתוח. טיוטה, בלי מספר הדק.', { wireRole: 'feed', join: 'parallel' }));
    wires.push(wire('בורר', coil, 'מצב ידני אל הסליל. טיוטה, בלי מספר הדק.', { contact: 'no', state: 'ידני', wireRole: 'coil' }));
  }
  if (withPhotocell) {
    wires.push(wire(feed, 'חיישן אור', 'הזנת חיישן האור. טיוטה, בלי דגם ובלי מספר הדק.', { wireRole: 'supply', join: 'parallel' }));
    wires.push(switched('חיישן אור', sensorOutput === 'switched'
      ? 'יציאה ממותגת. נסגרת בחושך. טיוטה, בלי דגם ובלי מספר הדק.'
      : 'מגע יבש NO. נסגר בחושך. טיוטה, בלי דגם ובלי מספר הדק.'));
  }
  if (withPresence) {
    wires.push(wire(feed, 'גלאי נוכחות', 'הזנת גלאי הנוכחות. טיוטה, בלי דגם ובלי מספר הדק.', { wireRole: 'supply', join: 'parallel' }));
    wires.push(switched('גלאי נוכחות', sensorOutput === 'dry'
      ? 'מגע יבש NO. נסגר בנוכחות. טיוטה, בלי דגם ובלי מספר הדק.'
      : 'יציאה ממותגת. נסגרת בנוכחות. טיוטה, בלי דגם ובלי מספר הדק.'));
  }
  if (withStep) {
    for (let index = 0; index < buttonCount; index += 1) {
      const role = index === 0 ? 'לחצן' : `לחצן ${index + 1}`;
      wires.push(wire(feed, role, 'לחצן NO רגעי. טיוטה, בלי מספר הדק.', { contact: 'no', wireRole: 'contact', join: index === 0 ? 'series' : 'parallel' }));
      wires.push(wire(role, 'ממסר צעד', 'הלחצן מפעיל את סליל ממסר הצעד. מגע הכוח שייך לאותו ממסר ואינו אביזר נוסף. טיוטה, בלי מספר הדק.', { wireRole: 'coil', join: index === 0 ? 'series' : 'parallel' }));
    }
  }
  if (withIndicator && coil) wires.push(wire(feed, 'נורת חיווי', 'נורת הסימון במקביל לסליל. טיוטה, בלי מספר הדק.', { join: 'parallel', wireRole: 'lamp' }));
  const sheet = wires.length > 0;
  return {
    title: spec.title,
    kind: 'control',
    sourceNote: definedNote('מעגל תאורה. אביזרי הכוח נכנסים לחד־קווי, וקשרי הפיקוד נשארים בגיליון פיקוד.'),
    disclaimer: SHORT_DRAFT,
    parts,
    wires,
    power,
    branches,
    controlSheet: sheet,
    connectionsDefined: true,
  };
}

function indicatorCircuit(spec: ReadyCircuit, values: Readonly<Record<string, string>>): Built {
  const poles = polesOf(spec, values);
  const amps = ampsOf(spec, values, 6);
  const curve = value(spec, values, 'curve') || 'C';
  const ka = Number(value(spec, values, 'ka') || '6');
  const phases = value(spec, values, 'lamps') === 'phases' || spec.id === 'phase-lamps';
  const status = value(spec, values, 'lamps') === 'status' || spec.id === 'breaker-status';
  const withContactor = value(spec, values, 'contactor') === 'yes';
  const parts: TemplatePart[] = [breaker('מא״ז', poles, amps, curve, ka)];
  const wires: DraftWire[] = [];
  if (spec.id === 'run-fault') {
    parts.push(part('indicator', 'חיווי פעולה'), part('indicator', 'חיווי תקלה'));
    wires.push(wire('מא״ז', 'חיווי פעולה', 'מגע הפעולה לא שויך. אין סגירת מסלול. טיוטה, בלי מספר הדק.', { wireRole: 'lamp', state: 'open', join: 'parallel' }));
    wires.push(wire('מא״ז', 'חיווי תקלה', 'מגע התקלה לא שויך. אין סגירת מסלול. טיוטה, בלי מספר הדק.', { wireRole: 'lamp', state: 'open', join: 'parallel' }));
  } else if (phases) {
    for (const role of ['חיווי 1', 'חיווי 2', 'חיווי 3']) {
      parts.push(part('indicator', role));
      wires.push(wire('מא״ז', role, 'נורת חיווי בין הזנה להחזרה. אין מספר הדק ואין שיוך פאזה מאומת.', { wireRole: 'lamp', join: 'parallel' }));
    }
  } else if (status) {
    parts.push(part('indicator', 'נורת חיווי'));
    wires.push(wire('מא״ז', 'נורת חיווי', 'מגע עזר NO של המפסק אל הנורה. אין מספר הדק.', { wireRole: 'lamp', contact: 'no', ofCoil: 'מא״ז' }));
  } else if (withContactor) {
    parts.push(part('indicator', 'נורת חיווי'));
    wires.push(wire('מא״ז', 'נורת חיווי', 'מגע עזר NO של המגען אל הנורה. אין מספר הדק.', { wireRole: 'lamp', contact: 'no', ofCoil: 'מגען' }));
  } else {
    parts.push(part('indicator', 'נורת חיווי'));
    wires.push(wire('מא״ז', 'נורת חיווי', 'הנורה בין הזנת הפיקוד להחזרה. טיוטה, בלי מספר הדק.', { wireRole: 'lamp' }));
    const extra = Math.max(0, Math.min(6, Number(value(spec, values, 'lampCount') || '1') || 1) - 1);
    for (let index = 0; index < extra; index += 1) {
      const role = `נורת חיווי ${index + 2}`;
      parts.push(part('indicator', role));
      wires.push(wire('מא״ז', role, 'הנורה במקביל. טיוטה, בלי מספר הדק.', { wireRole: 'lamp', join: 'parallel' }));
    }
  }
  if (withContactor) parts.push(part('contactor', 'מגען', poles >= 3 ? 3 : 2, 25));
  return {
    title: spec.title,
    kind: 'control',
    sourceNote: definedNote('מעגל חיווי. הנורה אינה דגם יצרן מאומת.'),
    disclaimer: SHORT_DRAFT,
    parts,
    wires,
    power: withContactor ? ['מא״ז', 'מגען'] : ['מא״ז'],
    branches: [],
    controlSheet: true,
    connectionsDefined: true,
  };
}

function motorCircuit(spec: ReadyCircuit, values: Readonly<Record<string, string>>, starter: DeviceFamily | null): Built {
  const amps = ampsOf(spec, values, 16);
  const curve = value(spec, values, 'curve') || 'C';
  const ka = Number(value(spec, values, 'ka') || '6');
  const protector: DeviceFamily = value(spec, values, 'protector') === 'mccb' ? 'mccb' : 'mcb';
  const parts: TemplatePart[] = [breaker('מפסק', 3, amps, curve, ka, protector)];
  const power = ['מפסק'];
  const wires: DraftWire[] = [];
  if (starter) {
    parts.push(part(starter, 'מתנע', 3, amps));
    power.push('מתנע');
  } else {
    parts.push(part('contactor', 'מגען', 3, Math.max(amps, 18)));
    power.push('מגען');
  }
  if (value(spec, values, 'overload') === 'yes') {
    parts.push(part('overload', 'עומס יתר', 3, amps));
    power.push('עומס יתר');
  }
  if (value(spec, values, 'buttons') === 'yes') {
    parts.push(breaker('מא״ז פיקוד', 1, 6, 'C', ka));
    parts.push(part('pushbutton', 'הפסקה'));
    parts.push(part('pushbutton', 'הפעלה'));
    const coil = starter ? 'מתנע' : 'מגען';
    wires.push(
      wire('מא״ז פיקוד', 'הפסקה', 'הזנה אל לחצן הפסקה NC. טיוטה, בלי מספר הדק.', { contact: 'nc', wireRole: 'feed' }),
      wire('הפסקה', 'הפעלה', 'המשך אל לחצן הפעלה NO. טיוטה, בלי מספר הדק.', { contact: 'no', wireRole: 'contact' }),
      wire('הפעלה', coil, 'המשך אל הסליל, בלי אחזקה. טיוטה, בלי מספר הדק.', { wireRole: 'coil' }),
    );
  }
  if (value(spec, values, 'selector') === 'yes') {
    if (!parts.some((item) => item.roleLabel === 'מא״ז פיקוד')) parts.push(breaker('מא״ז פיקוד', 1, 6, 'C', ka));
    parts.push(part('selector', 'בורר'));
    const coil = starter ? 'מתנע' : 'מגען';
    wires.push(wire('מא״ז פיקוד', 'בורר', 'הזנה אל הבורר. מצב אפס פתוח. טיוטה, בלי מספר הדק.', { wireRole: 'feed' }));
    wires.push(wire('בורר', coil, 'מצב ידני אל הסליל. אוטומטי לא שויך כל עוד לא נבחר מקור. טיוטה, בלי מספר הדק.', { contact: 'no', state: 'ידני', wireRole: 'coil' }));
  }
  if (value(spec, values, 'indicator') === 'yes') {
    parts.push(part('indicator', 'חיווי פעולה'));
    parts.push(part('indicator', 'חיווי תקלה'));
  }
  return {
    title: spec.title,
    kind: 'motor',
    sourceNote: definedNote('סדר כוח מוצע של מגן ואחריו אביזר ההתנעה, לפי סדר המתנע ב־IEC 60947-4-1. אין מספרי הדקים ואין אימות שהממסר הוא ממסר עומס יתר של יצרן.'),
    disclaimer: SHORT_DRAFT,
    parts,
    wires,
    power,
    branches: [],
    controlSheet: wires.length > 0 || value(spec, values, 'indicator') === 'yes',
    connectionsDefined: true,
  };
}

function openList(spec: ReadyCircuit, parts: readonly TemplatePart[], head: string): Built {
  return {
    title: spec.title,
    kind: spec.category === 'מנועים' || spec.category === 'משאבות' ? 'motor' : 'power',
    sourceNote: openNote(spec.description),
    disclaimer: SHORT_OPEN,
    parts,
    wires: [],
    power: [head],
    branches: [],
    controlSheet: parts.some((item) => item.family !== 'mcb' && item.family !== 'mccb' && item.family !== 'main'),
    connectionsDefined: false,
  };
}

function build(spec: ReadyCircuit, values: Readonly<Record<string, string>>): Built {
  const poles = polesOf(spec, values);
  const amps = ampsOf(spec, values);
  const curve = value(spec, values, 'curve') || 'C';
  const ka = Number(value(spec, values, 'ka') || '6');
  const mode = spec.defaults.mode ?? 'direct';
  if (mode === 'outgoing' || mode === 'fixed' || mode === 'field' || mode === 'mccb') {
    const family: DeviceFamily = mode === 'mccb' ? 'mccb' : 'mcb';
    const role = mode === 'mccb' ? 'מפסק יצוק' : 'מא״ז';
    const head = breaker(role, mode === 'mccb' ? (poles >= 4 ? 4 : 3) : poles, amps, curve, mode === 'mccb' ? 25 : ka, family);
    const parts = [head];
    const power = [role];
    if (value(spec, values, 'contactor') === 'yes') {
      parts.push(part('contactor', 'מגען', poles >= 3 ? 3 : 2, Math.max(amps, 25)));
      power.push('מגען');
    }
    if (value(spec, values, 'rcd') === 'yes') {
      parts.unshift({ family: 'rcd', poles: poles >= 3 ? 4 : 2, amps: Math.max(amps, 40), residualMa: Number(value(spec, values, 'residual') || '30'), roleLabel: 'מפסק מגן' });
      power.unshift('מפסק מגן');
    }
    return {
      title: spec.title,
      kind: 'power',
      sourceNote: definedNote(spec.description),
      disclaimer: SHORT_DRAFT,
      parts,
      wires: [],
      power,
      branches: [],
      controlSheet: false,
      connectionsDefined: true,
    };
  }
  if (mode === 'rcbo') {
    return {
      title: spec.title,
      kind: 'power',
      sourceNote: definedNote('מפסק משולב למעגל אחד. אין טבלת בחירה ואין אימות תיאום.'),
      disclaimer: SHORT_DRAFT,
      parts: [{ family: 'rcbo', poles, amps, curve, residualMa: Number(value(spec, values, 'residual') || '30'), kiloAmps: ka, roleLabel: 'מפסק משולב' }],
      wires: [],
      power: ['מפסק משולב'],
      branches: [],
      controlSheet: false,
      connectionsDefined: true,
    };
  }
  if (mode === 'rcd-group') {
    const rcdPoles = value(spec, values, 'rcdPoles') === '4' ? 4 : 2;
    const parts: TemplatePart[] = [{ family: 'rcd', poles: rcdPoles, amps: Math.max(amps, 40), residualMa: Number(value(spec, values, 'residual') || '30'), roleLabel: 'מפסק מגן' }];
    const branches: string[] = [];
    const phases: NonNullable<Built['phases']>[number][] = [];
    const order = ['L1', 'L2', 'L3'] as const;
    const start = value(spec, values, 'phaseStart');
    let cursor = start === 'L2' ? 1 : start === 'L3' ? 2 : 0;
    const addGroup = (count: number, groupAmps: number, groupPoles: number) => {
      const total = Math.max(0, Math.min(24, count));
      for (let index = 0; index < total; index += 1) {
        const role = `מעגל ${parts.length}`;
        parts.push(breaker(role, groupPoles, groupAmps, curve, ka));
        branches.push(role);
        const phase = groupPoles >= 3 ? 'L1L2L3' as const : order[cursor % 3]!;
        if (groupPoles < 3) cursor += 1;
        phases.push({ role, phase });
      }
    };
    addGroup(Number(value(spec, values, 'aCount') || value(spec, values, 'outputs') || '4'), Number(value(spec, values, 'aAmps') || String(amps)), 1);
    if (rcdPoles === 4) {
      addGroup(Number(value(spec, values, 'bCount') || '0'), Number(value(spec, values, 'bAmps') || '10'), 1);
      addGroup(Number(value(spec, values, 'cCount') || '0'), Number(value(spec, values, 'cAmps') || '16'), 3);
    }
    if (branches.length === 0) addGroup(1, amps, 1);
    return {
      title: spec.title,
      kind: 'power',
      sourceNote: definedNote('קבוצת מעגלים אחרי מפסק מגן אחד. בחירת הקטבים אינה אישור לתיאום הגנות או עומסים.'),
      disclaimer: SHORT_DRAFT,
      parts,
      wires: [],
      power: ['מפסק מגן'],
      branches,
      phases,
      controlSheet: false,
      connectionsDefined: true,
    };
  }
  if (mode === 'lighting' || mode === 'timer' || mode === 'photocell' || mode === 'presence' || mode === 'step' || mode === 'contactor' || mode === 'buttons') {
    return lighting(spec, values, mode === 'lighting' ? (value(spec, values, 'start') || 'direct') : mode);
  }
  if (mode === 'indicator') return indicatorCircuit(spec, values);
  if (mode === 'control-buttons') {
    const built = lighting({ ...spec, defaults: { ...spec.defaults, contactor: 'yes' } }, { ...values, contactor: 'yes' }, 'contactor');
    const parts = [
      breaker('מא״ז פיקוד', 1, 6, 'C', ka),
      part('pushbutton', 'הפסקה'),
      part('pushbutton', 'הפעלה'),
      ...(spec.id === 'estop' ? [part('estop', 'חירום')] : []),
      ...built.parts,
    ];
    return {
      ...built,
      parts,
      wires: [
        wire('מא״ז פיקוד', 'הפסקה', 'הזנה אל לחצן הפסקה NC, נלחץ לפתיחה. טיוטה, בלי מספר הדק.', { contact: 'nc', wireRole: 'feed' }),
        wire('הפסקה', 'הפעלה', 'המשך אל לחצן הפעלה NO. טיוטה, בלי מספר הדק.', { contact: 'no', wireRole: 'contact' }),
        wire('הפעלה', 'מגען', 'המשך אל סליל המגען. טיוטה, בלי מספר הדק.', { wireRole: 'coil' }),
        ...(value(spec, values, 'hold') === 'yes' ? [wire('הפסקה', 'מגען', 'מגע עזר NO של אותו מגען, במקביל ללחצן ההפעלה. טיוטה, בלי מספר הדק.', { contact: 'no', join: 'parallel', wireRole: 'hold', ofCoil: 'מגען' })] : []),
        ...(spec.id === 'estop' ? [wire('הפסקה', 'חירום', 'לחצן חירום NC בטור. זה אינו מעגל בטיחות מאומת. טיוטה, בלי מספר הדק.', { contact: 'nc', wireRole: 'contact' })] : []),
      ],
      controlSheet: true,
      sourceNote: definedNote(value(spec, values, 'hold') === 'yes'
        ? 'הפסקה NC, הפעלה NO, ומגע עזר NO של אותו מגען לאחזקה. לפי מעגל הפיקוד של מתנע ישיר ב־IEC 60947-4-1. אין מספרי הדקים.'
        : 'הפסקה NC והפעלה NO בטור אל הסליל, בלי אחזקה. טיוטה, בלי מספר הדק.'),
    };
  }
  if (spec.id === 'hoa') {
    const parts: TemplatePart[] = [
      breaker('מא״ז פיקוד', 1, 6, 'C', ka),
      part('selector', 'בורר'),
      breaker('מא״ז כוח', poles, amps, curve, ka),
      part('contactor', 'מגען', poles >= 3 ? 3 : 2, 25),
    ];
    if (value(spec, values, 'indicator') === 'yes') parts.push(part('indicator', 'נורת חיווי'));
    const auto = value(spec, values, 'autoSource') || 'none';
    const autoRole = auto === 'timer' ? 'שעון' : auto === 'photocell' ? 'חיישן אור' : auto === 'presence' ? 'גלאי נוכחות' : auto === 'float' ? 'מצוף' : '';
    if (auto === 'timer') parts.push(part('timer', 'שעון'));
    if (auto === 'photocell') parts.push(part('photocell', 'חיישן אור'));
    if (auto === 'presence') parts.push(part('presence', 'גלאי נוכחות'));
    if (auto === 'float') parts.push(part('float', 'מצוף'));
    const wires: DraftWire[] = [
      wire('מא״ז פיקוד', 'בורר', 'הזנה אל בורר ידני/אפס/אוטומטי. מצב אפס פתוח ואין אליו קשר. טיוטה, בלי מספר הדק.', { wireRole: 'feed' }),
      wire('בורר', 'מגען', 'מצב ידני: מגע מוחזק אל הסליל. טיוטה, בלי מספר הדק.', { contact: 'no', state: 'ידני', wireRole: 'coil' }),
    ];
    if (auto === 'timer' || auto === 'photocell' || auto === 'presence') {
      wires.push(wire('מא״ז פיקוד', autoRole, 'הזנת האביזר האוטומטי, נפרדת ממגע המוצא. טיוטה, בלי מספר הדק.', { wireRole: 'supply', join: 'parallel' }));
    }
    if (autoRole) {
      wires.push(wire('בורר', 'מגען', 'מצב אוטומטי דרך המגע שנבחר. טיוטה, בלי מספר הדק.', { contact: 'no', state: 'אוטומטי', wireRole: 'coil', ofCoil: autoRole }));
    } else if (auto === 'dry' || auto === 'external') {
      wires.push(wire('בורר', 'מגען', auto === 'dry' ? 'מצב אוטומטי דרך מגע יבש. טיוטה, בלי מספר הדק.' : 'מצב אוטומטי דרך מגע מערכת חיצונית. אין ממשק מאומת. טיוטה, בלי מספר הדק.', { contact: 'no', state: 'אוטומטי', wireRole: 'coil', ofCoil: auto === 'dry' ? 'מגע יבש' : 'מערכת חיצונית' }));
    }
    if (value(spec, values, 'indicator') === 'yes') wires.push(wire('בורר', 'נורת חיווי', 'נורה במקביל לסליל במצב ידני. טיוטה, בלי מספר הדק.', { join: 'parallel', wireRole: 'lamp', state: 'ידני' }));
    return {
      title: spec.title,
      kind: 'control',
      sourceNote: definedNote(auto === 'none'
        ? 'בורר שלושה מצבים: ידני מפעיל את הסליל, אפס פתוח, ואוטומטי פתוח כל עוד לא נבחר מקור. אין מספרי הדקים.'
        : `בורר שלושה מצבים: ידני אל הסליל, אפס פתוח, ואוטומטי דרך ${autoRole || (auto === 'dry' ? 'מגע יבש' : 'מערכת חיצונית')}. אין מספרי הדקים.`),
      disclaimer: SHORT_DRAFT,
      parts,
      wires,
      power: ['מא״ז כוח', 'מגען'],
      branches: [],
      controlSheet: true,
      connectionsDefined: true,
    };
  }
  if (mode === 'relay' || mode === 'delay' || mode === 'buzzer' || mode === 'dry' || mode === 'remote') {
    const accessory: DeviceFamily = mode === 'delay' ? 'delay' : mode === 'buzzer' ? 'buzzer' : mode === 'dry' || mode === 'remote' ? 'relay' : 'relay';
    const role = mode === 'delay' ? 'ממסר השהיה' : mode === 'buzzer' ? 'זמזם' : 'ממסר';
    const withContactor = value(spec, values, 'contactor') !== 'no';
    const parts: TemplatePart[] = [breaker('מא״ז פיקוד', 1, 6, 'C', ka), part(accessory, role)];
    const wires: DraftWire[] = [wire('מא״ז פיקוד', role, mode === 'buzzer' ? 'הזמזם הוא הצרכן. אין כניסת תקלה משויכת. טיוטה, בלי מספר הדק.' : mode === 'dry' ? 'מגע יבש חיצוני אל סליל הממסר. טיוטה, בלי מספר הדק.' : 'הזנה אל הסליל. טיוטה, בלי מספר הדק.', mode === 'dry' ? { contact: 'no', wireRole: 'coil', ofCoil: 'מגע יבש' } : { wireRole: 'coil' })];
    const power: string[] = [];
    if (withContactor) {
      parts.push(breaker('מא״ז כוח', poles, amps, curve, ka));
      parts.push(part('contactor', 'מגען', poles >= 3 ? 3 : 2, 25));
      wires.push(wire('מא״ז פיקוד', 'מגען', 'מגע NO של הממסר אל סליל המגען. טיוטה, בלי מספר הדק.', { contact: 'no', wireRole: 'coil', ofCoil: role, join: 'parallel' }));
      power.push('מא״ז כוח', 'מגען');
    }
    if (value(spec, values, 'selector') === 'yes' || mode === 'remote') {
      parts.push(part('selector', 'בורר'));
      wires.push(wire('מא״ז פיקוד', 'בורר', 'הזנה אל הבורר. מצב אפס פתוח. טיוטה, בלי מספר הדק.', { wireRole: 'feed', join: 'parallel' }));
      wires.push(wire('בורר', withContactor ? 'מגען' : role, 'מצב מקומי אל הסליל. מרוחק לא שויך. טיוטה, בלי מספר הדק.', { contact: 'no', state: 'מקומי', wireRole: 'coil' }));
    }
    return {
      title: spec.title,
      kind: 'control',
      sourceNote: definedNote(spec.description),
      disclaimer: SHORT_DRAFT,
      parts,
      wires,
      power,
      branches: [],
      controlSheet: true,
      connectionsDefined: true,
    };
  }
  if (mode === 'dol') return motorCircuit(spec, values, null);
  if (mode === 'soft' || mode === 'vfd') {
    const started = motorCircuit(spec, values, mode === 'soft' ? 'softstarter' : 'vfd');
    return { ...started, sourceNote: definedNote(spec.description) };
  }
  if (mode === 'meter' || mode === 'monitor' || mode === 'spd' || mode === 'ct') {
    const family: DeviceFamily = mode === 'meter' ? 'meter' : mode === 'ct' ? 'ct' : mode === 'spd' ? 'spd' : 'phasemonitor';
    const role = spec.title;
    const head = breaker('מא״ז', poles >= 3 ? 3 : 1, amps, curve, ka);
    return {
      title: spec.title,
      kind: 'power',
      sourceNote: definedNote(`${spec.description} הסדר הוא הצעה בלבד.`),
      disclaimer: SHORT_DRAFT,
      parts: [head, part(family, role, family === 'spd' ? (poles >= 3 ? 4 : 2) : poles >= 3 ? 3 : 1, mode === 'ct' ? amps : null)],
      wires: [],
      power: ['מא״ז', role],
      branches: [],
      controlSheet: false,
      connectionsDefined: true,
    };
  }
  if (mode === 'incomer') {
    return {
      title: spec.title,
      kind: 'power',
      sourceNote: definedNote(spec.description),
      disclaimer: SHORT_DRAFT,
      parts: [{ family: 'main', poles: poles >= 3 ? (value(spec, values, 'poles') === '4' ? 4 : 3) : 2, amps, kiloAmps: ka, roleLabel: 'מפסק ראשי' }],
      wires: [],
      power: ['מפסק ראשי'],
      branches: [],
      controlSheet: false,
      connectionsDefined: true,
    };
  }
  if (mode === 'open-motor') {
    return openList(spec, [
      breaker('מפסק', 3, amps, curve, ka),
      part('contactor', 'מגען 1', 3, amps),
      part('contactor', 'מגען 2', 3, amps),
      ...(spec.defaults.third === 'yes' ? [part('contactor', 'מגען 3', 3, amps)] : []),
      part('overload', 'עומס יתר', 3, amps),
    ], 'מפסק');
  }
  if (mode === 'open-system') {
    return openList(spec, [
      breaker('מפסק', poles >= 3 ? 3 : 1, amps, curve, ka),
      part('contactor', 'מגען', poles >= 3 ? 3 : 2, amps),
      part('relay', 'ממסר'),
      part('indicator', 'חיווי'),
    ], 'מפסק');
  }
  if (mode === 'ats') {
    return openList(spec, [
      { family: 'main', poles: 3, amps, roleLabel: 'רשת' },
      { family: 'main', poles: 3, amps, roleLabel: 'גנרטור' },
      part('ats', 'החלפת מקורות', 4, amps),
    ], 'רשת');
  }
  if (mode === 'pump') {
    const built = motorCircuit(spec, values, null);
    const extra: TemplatePart[] = [];
    const wires = [...built.wires];
    if (value(spec, values, 'float') === 'yes') {
      extra.push(part('float', 'מצוף'));
      if (!built.parts.some((item) => item.roleLabel === 'מא״ז פיקוד') && !extra.some((item) => item.roleLabel === 'מא״ז פיקוד')) extra.push(breaker('מא״ז פיקוד', 1, 6, 'C', ka));
      wires.push(wire('מא״ז פיקוד', 'מצוף', 'מגע NO של המצוף. נסגר לפי מצב המצוף. טיוטה, בלי דגם ובלי מספר הדק.', { contact: 'no', wireRole: 'contact' }));
      wires.push(wire('מצוף', 'מגען', 'המשך אל סליל המגען. טיוטה, בלי מספר הדק.', { wireRole: 'coil' }));
    }
    if (value(spec, values, 'selector') === 'yes' && !built.parts.some((item) => item.roleLabel === 'בורר')) {
      extra.push(part('selector', 'בורר'));
      if (!built.parts.some((item) => item.roleLabel === 'מא״ז פיקוד') && !extra.some((item) => item.roleLabel === 'מא״ז פיקוד')) extra.push(breaker('מא״ז פיקוד', 1, 6, 'C', ka));
      wires.push(wire('מא״ז פיקוד', 'בורר', 'הזנה אל הבורר. מצב אפס פתוח. טיוטה, בלי מספר הדק.', { wireRole: 'feed' }));
      wires.push(wire('בורר', 'מגען', 'מצב ידני אל הסליל. טיוטה, בלי מספר הדק.', { contact: 'no', state: 'ידני', wireRole: 'coil' }));
    }
    return { ...built, parts: [...built.parts, ...extra], wires, controlSheet: wires.length > 0, sourceNote: definedNote(spec.description) };
  }
  return openList(spec, [breaker('מפסק', poles, amps, curve, ka)], 'מפסק');
}

function spec(input: ReadyCircuit): ReadyCircuit {
  return input;
}

const baseDefaults = { phase: '1', poles: '1', amps: '16', curve: 'C', ka: '6', residual: '30', outputs: '1', contactor: 'no', timer: 'no', selector: 'no', indicator: 'no', rcd: 'no' };

const LIBRARY: readonly ReadyCircuit[] = [
  spec({ id: 'power-1', title: 'מעגל חד־פאזי', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מא״ז למעגל כוח או מאור.', connectionsDefined: true, choices: [...rating, flag('rcd', 'מפסק מגן'), residualChoice, flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'outgoing' } }),
  spec({ id: 'power-3', title: 'מעגל תלת־פאזי', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מא״ז תלת־פאזי.', connectionsDefined: true, choices: [...rating, flag('rcd', 'מפסק מגן'), residualChoice, flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'outgoing', phase: '3', poles: '3', amps: '25' } }),
  spec({ id: 'rcbo', title: 'מעגל עם מפסק משולב', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מפסק משולב למעגל יחיד.', connectionsDefined: true, choices: [...rating, residualChoice], defaults: { ...baseDefaults, mode: 'rcbo', amps: '16' } }),
  spec({ id: 'rcd-group', title: 'קבוצת מעגלים תחת מפסק מגן', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מפסק מגן אחד וכמה מעגלים אחריו. סוג המפסק אינו קובע את סוג המא״זים.', connectionsDefined: true, choices: [
    { id: 'rcdPoles', label: 'מפסק מגן', options: [{ id: '2', label: 'דו־קוטבי' }, { id: '4', label: 'ארבעה־קוטבי' }] },
    residualChoice,
    curveChoice,
    kaChoice,
    countChoice('aCount', 'מא״זים חד־פאזיים'),
    groupAmps('aAmps', 'דירוג הקבוצה'),
    countChoice('bCount', 'קבוצה חד־פאזית נוספת', fourPole),
    groupAmps('bAmps', 'דירוג הקבוצה הנוספת', fourPole),
    countChoice('cCount', 'מא״זים תלת־פאזיים', fourPole),
    groupAmps('cAmps', 'דירוג תלת־פאזי', fourPole),
    { id: 'phaseStart', label: 'פאזה ראשונה', options: [{ id: 'L1', label: 'L1' }, { id: 'L2', label: 'L2' }, { id: 'L3', label: 'L3' }] },
  ], defaults: { ...baseDefaults, mode: 'rcd-group', rcdPoles: '2', aCount: '4', aAmps: '16', bCount: '0', bAmps: '10', cCount: '0', cAmps: '16', phaseStart: 'L1', amps: '16' } }),
  spec({ id: 'subfeed', title: 'הזנה ללוח משנה', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מפסק הזנה ללוח משנה. הלוח עצמו נוצר בנפרד.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'outgoing', phase: '3', poles: '3', amps: '40' } }),
  spec({ id: 'fixed', title: 'הזנה לציוד קבוע', category: 'כוח וחלוקה', systems: ['כללי'], description: 'הזנה לצרכן קבוע.', connectionsDefined: true, choices: [...rating, flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'fixed', phase: '3', poles: '3', amps: '20' } }),
  spec({ id: 'field', title: 'מעגל חלוקה לשדה נוסף', category: 'כוח וחלוקה', systems: ['כללי'], description: 'הזנה לשדה נוסף באותו לוח.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'field', phase: '3', poles: '3', amps: '63' } }),
  spec({ id: 'mccb', title: 'הזנה באמצעות מפסק יצוק', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מפסק יצוק כהזנה.', connectionsDefined: true, choices: [phaseChoice, polesChoice, ampsChoice], defaults: { ...baseDefaults, mode: 'mccb', phase: '3', poles: '3', amps: '100' } }),
  spec({ id: 'power-contactor', title: 'מעגל כוח באמצעות מגען', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מא״ז ואחריו מגען.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'outgoing', contactor: 'yes', phase: '3', poles: '3' } }),
  spec({ id: 'light-direct', title: 'מעגל תאורה', category: 'תאורה', systems: ['כללי'], description: 'הפעלה ישירה, או באמצעות מגען, שעון, חיישן, ממסר צעד או גלאי.', connectionsDefined: true, choices: [...rating, { id: 'start', label: 'הפעלה', options: [{ id: 'direct', label: 'רגילה' }, { id: 'contactor', label: 'מגען' }, { id: 'timer', label: 'שעון' }, { id: 'photocell', label: 'חיישן אור' }, { id: 'step', label: 'ממסר צעד' }, { id: 'presence', label: 'גלאי נוכחות' }] }, flag('rcd', 'מפסק מגן'), flag('selector', 'בורר', { choice: 'start', is: ['timer', 'contactor'] }), flag('indicator', 'חיווי'), outputsChoice], defaults: { ...baseDefaults, mode: 'lighting', start: 'direct', amps: '10' } }),
  spec({ id: 'shabbat', title: 'שעון שבת', category: 'תאורה', systems: ['מגורים'], description: 'שעון שבת, עם או בלי מגען, בורר וחיווי.', connectionsDefined: true, choices: [...rating, flag('contactor', 'מגען'), flag('selector', 'בורר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', amps: '10' } }),
  spec({ id: 'shabbat-contactor', title: 'שעון שבת עם מגען', category: 'תאורה', systems: ['מגורים'], description: 'שעון ומגען לתאורה.', connectionsDefined: true, choices: [...rating, flag('selector', 'בורר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', amps: '10' } }),
  spec({ id: 'clock-selector', title: 'שעון ובורר ידני/אוטומטי', category: 'תאורה', systems: ['כללי'], description: 'שעון ובורר במקביל אל סליל.', connectionsDefined: true, choices: [...rating, flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', selector: 'yes', amps: '10' } }),
  spec({ id: 'step', title: 'ממסר צעד', category: 'תאורה', systems: ['כללי'], description: 'הפעלה באמצעות ממסר צעד.', connectionsDefined: true, choices: [...rating, { id: 'buttonCount', label: 'לחצנים', options: ['1', '2', '3', '4'].map((id) => ({ id, label: id })) }], defaults: { ...baseDefaults, mode: 'step', amps: '10', buttonCount: '1' } }),
  spec({ id: 'push-light', title: 'הפעלה באמצעות לחצנים', category: 'תאורה', systems: ['כללי'], description: 'לחצני הפעלה והפסקה אל מגען תאורה. אפשר להוסיף אחזקה.', connectionsDefined: true, choices: [...rating, flag('hold', 'החזקה עצמית')], defaults: { ...baseDefaults, mode: 'control-buttons', amps: '10', hold: 'no' } }),
  spec({ id: 'photocell', title: 'חיישן אור', category: 'תאורה', systems: ['כללי'], description: 'חיישן אור אל מגען.', connectionsDefined: true, choices: [...rating, { id: 'sensorOutput', label: 'סוג יציאה', options: [{ id: 'dry', label: 'מגע יבש' }, { id: 'switched', label: 'יציאה ממותגת' }] }, flag('contactor', 'מגען'), flag('selector', 'בורר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'photocell', contactor: 'yes', sensorOutput: 'dry', amps: '10' } }),
  spec({ id: 'presence', title: 'גלאי נוכחות', category: 'תאורה', systems: ['כללי'], description: 'גלאי נוכחות אל מגען.', connectionsDefined: true, choices: [...rating, { id: 'sensorOutput', label: 'סוג יציאה', options: [{ id: 'switched', label: 'יציאה ממותגת' }, { id: 'dry', label: 'מגע יבש' }] }, flag('contactor', 'מגען'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'presence', contactor: 'yes', sensorOutput: 'switched', amps: '10' } }),
  spec({ id: 'outdoor', title: 'תאורת חוץ', category: 'תאורה', systems: ['ציבור', 'מסחר'], description: 'תאורת חוץ עם שעון ומגען.', connectionsDefined: true, choices: [...rating, flag('selector', 'בורר'), flag('indicator', 'חיווי'), outputsChoice], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', phase: '1', amps: '10' } }),
  spec({ id: 'parking-light', title: 'תאורת חניון', category: 'תאורה', systems: ['חניון'], description: 'קבוצות תאורת חניון.', connectionsDefined: true, choices: [...rating, flag('selector', 'בורר'), outputsChoice], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', phase: '3', poles: '3', outputs: '3', amps: '16' } }),
  spec({ id: 'public-light', title: 'תאורת שטחים ציבוריים', category: 'תאורה', systems: ['ציבור', 'חינוך'], description: 'תאורת שטח עם שעון ומגען.', connectionsDefined: true, choices: [...rating, outputsChoice], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', outputs: '2', amps: '10' } }),
  spec({ id: 'street', title: 'תאורת רחובות', category: 'תאורה', systems: ['ציבור'], description: 'תאורת רחוב עם חיישן אור ומגען.', connectionsDefined: true, choices: [...rating, flag('selector', 'בורר')], defaults: { ...baseDefaults, mode: 'photocell', contactor: 'yes', phase: '3', poles: '3', amps: '16' } }),
  spec({ id: 'light-groups', title: 'מספר קבוצות תאורה', category: 'תאורה', systems: ['כללי'], description: 'כמה יציאות תאורה תחת אותו פיקוד.', connectionsDefined: true, choices: [...rating, outputsChoice, flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'contactor', contactor: 'yes', outputs: '4', amps: '10' } }),
  spec({ id: 'pilot', title: 'מנורת סימון', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'מא״ז ונורת סימון אחת או חיווי פאזות.', connectionsDefined: true, choices: [...rating, { id: 'lamps', label: 'חיווי', options: [{ id: 'one', label: 'מנורה חד־פאזית' }, { id: 'phases', label: 'חיווי שלוש פאזות' }, { id: 'status', label: 'חיווי מצב מפסק' }] }, flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'indicator', lamps: 'one', amps: '6' } }),
  spec({ id: 'phase-lamps', title: 'חיווי פאזות', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'שלוש נורות חיווי.', connectionsDefined: true, choices: [ampsChoice, curveChoice, kaChoice], defaults: { ...baseDefaults, mode: 'indicator', lamps: 'phases', phase: '3', poles: '3', amps: '6' } }),
  spec({ id: 'breaker-status', title: 'חיווי מצב מפסק', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'נורת חיווי ליד המפסק. מגע העזר אינו ממוספר.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'indicator', lamps: 'one' } }),
  spec({ id: 'run-fault', title: 'חיווי פעולה ותקלה', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'שתי נורות, פעולה ותקלה. אין שיוך מגע מאומת.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'indicator', lamps: 'one', indicator: 'yes' } }),
  spec({ id: 'start-stop', title: 'לחצני הפעלה והפסקה', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'הפסקה והפעלה אל סליל. אפשר להוסיף אחזקה ממגע העזר של אותו מגען.', connectionsDefined: true, choices: [...rating, flag('hold', 'החזקה עצמית')], defaults: { ...baseDefaults, mode: 'control-buttons', phase: '3', poles: '3', hold: 'no' } }),
  spec({ id: 'aux-relay', title: 'ממסר עזר', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'ממסר עזר, עם או בלי מגען.', connectionsDefined: true, choices: [...rating, flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'relay', contactor: 'no' } }),
  spec({ id: 'delay', title: 'ממסר השהיה', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'ממסר השהיה. זמן ההשהיה אינו ערך מאומת.', connectionsDefined: true, choices: [...rating, flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'delay', contactor: 'yes' } }),
  spec({ id: 'hoa', title: 'בורר ידני/אפס/אוטומטי', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'בורר מצב אל סליל.', connectionsDefined: true, choices: [...rating, { id: 'autoSource', label: 'מקור אוטומטי', options: [{ id: 'none', label: 'לא שויך' }, { id: 'timer', label: 'שעון שבת' }, { id: 'photocell', label: 'חיישן אור' }, { id: 'presence', label: 'גלאי נוכחות' }, { id: 'float', label: 'מצוף' }, { id: 'dry', label: 'מגע יבש' }, { id: 'external', label: 'מערכת חיצונית' }] }, flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'relay', selector: 'yes', contactor: 'yes', autoSource: 'none' } }),
  spec({ id: 'dry', title: 'פיקוד באמצעות מגע יבש', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'ממסר למגע חיצוני. תפקיד ההדק לא הוגדר.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'dry', contactor: 'yes' } }),
  spec({ id: 'local-remote', title: 'הפעלה מקומית ומרוחקת', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'בורר וממסר להפעלה מקומית או מרוחקת. אין ממשק מערכת מאומת.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'remote', selector: 'yes', contactor: 'yes' } }),
  spec({ id: 'buzzer', title: 'התראה באמצעות זמזם', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'זמזם. אין שיוך לכניסת תקלה ממוספרת.', connectionsDefined: true, choices: [flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'buzzer', contactor: 'no' } }),
  spec({ id: 'dol', title: 'התנעה ישירה', category: 'מנועים', systems: ['תעשייה'], description: 'מגן ומגען להתנעה ישירה.', connectionsDefined: true, choices: [ampsChoice, curveChoice, kaChoice, flag('overload', 'עומס יתר'), flag('buttons', 'לחצנים'), flag('selector', 'בורר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'dol', phase: '3', poles: '3', amps: '16', overload: 'no' } }),
  spec({ id: 'dol-overload', title: 'התנעה עם הגנת עומס יתר', category: 'מנועים', systems: ['תעשייה'], description: 'מגן, מגען וממסר עומס יתר בטור מוצע.', connectionsDefined: true, choices: [ampsChoice, curveChoice, kaChoice, flag('buttons', 'לחצנים'), flag('selector', 'בורר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'dol', phase: '3', poles: '3', overload: 'yes', amps: '16' } }),
  spec({ id: 'reverse', title: 'היפוך כיוון', category: 'מנועים', systems: ['תעשייה'], description: 'שני מגענים. חיבור ההיפוך והנעילה לא הוגדר.', connectionsDefined: false, choices: [ampsChoice, curveChoice, kaChoice], defaults: { ...baseDefaults, mode: 'open-motor', phase: '3', amps: '16' } }),
  spec({ id: 'star-delta', title: 'כוכב־משולש', category: 'מנועים', systems: ['תעשייה'], description: 'שלושה מגענים. חיבור הכוכב־משולש לא הוגדר.', connectionsDefined: false, choices: [ampsChoice, curveChoice, kaChoice], defaults: { ...baseDefaults, mode: 'open-motor', third: 'yes', phase: '3', amps: '25' } }),
  spec({ id: 'soft', title: 'מתנע רך', category: 'מנועים', systems: ['תעשייה'], description: 'מגן ומתנע רך. מעגל הפיקוד של המתנע לא הוגדר.', connectionsDefined: true, choices: [ampsChoice, curveChoice, kaChoice, flag('overload', 'עומס יתר'), flag('buttons', 'לחצנים'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'soft', phase: '3', amps: '25' } }),
  spec({ id: 'vfd', title: 'וסת תדר', category: 'מנועים', systems: ['תעשייה'], description: 'מגן ווסת תדר. חיווט הווסת לא הוגדר.', connectionsDefined: true, choices: [ampsChoice, curveChoice, kaChoice, flag('buttons', 'לחצנים'), flag('selector', 'בורר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'vfd', phase: '3', amps: '12' } }),
  spec({ id: 'motor-lamps', title: 'חיווי מנוע', category: 'מנועים', systems: ['תעשייה'], description: 'חיווי פעולה ותקלה ליד מתנע.', connectionsDefined: true, choices: [ampsChoice, flag('overload', 'עומס יתר')], defaults: { ...baseDefaults, mode: 'dol', indicator: 'yes', phase: '3', amps: '16' } }),
  spec({ id: 'motor-auto', title: 'פיקוד ידני ואוטומטי', category: 'מנועים', systems: ['תעשייה'], description: 'מתנע עם בורר ידני/אוטומטי.', connectionsDefined: true, choices: [ampsChoice, flag('overload', 'עומס יתר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'dol', selector: 'yes', phase: '3', amps: '16' } }),
  spec({ id: 'pump', title: 'משאבה בודדת', category: 'משאבות', systems: ['כללי'], description: 'מגן ומגען למשאבה.', connectionsDefined: true, choices: [ampsChoice, curveChoice, kaChoice, flag('float', 'מצוף'), flag('selector', 'בורר'), flag('indicator', 'חיווי'), flag('overload', 'עומס יתר')], defaults: { ...baseDefaults, mode: 'pump', phase: '3', amps: '10' } }),
  spec({ id: 'pump-float', title: 'פיקוד מצוף', category: 'משאבות', systems: ['כללי'], description: 'מגע מצוף אל סליל. אין מספר הדק ואין דגם מצוף.', connectionsDefined: true, choices: [ampsChoice, flag('selector', 'בורר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'pump', float: 'yes', phase: '3', amps: '10' } }),
  spec({ id: 'pump-pressure', title: 'פיקוד לחץ', category: 'משאבות', systems: ['כללי'], description: 'משאבה עם בורר. מגע הלחץ אינו אביזר בקטלוג והחיבור אליו לא הוגדר.', connectionsDefined: true, choices: [ampsChoice, flag('selector', 'בורר')], defaults: { ...baseDefaults, mode: 'pump', selector: 'yes', phase: '3', amps: '10' } }),
  spec({ id: 'pump-selector', title: 'משאבה עם בורר', category: 'משאבות', systems: ['כללי'], description: 'משאבה עם בורר מצב.', connectionsDefined: true, choices: [ampsChoice, flag('float', 'מצוף'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'pump', selector: 'yes', phase: '3', amps: '10' } }),
  spec({ id: 'duty-standby', title: 'משאבה ראשית ומשאבת גיבוי', category: 'משאבות', systems: ['כללי'], description: 'שתי משאבות. חיבור הגיבוי והתורנות לא הוגדר.', connectionsDefined: false, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'open-motor', phase: '3', amps: '10' } }),
  spec({ id: 'alternate', title: 'שתי משאבות בתורנות', category: 'משאבות', systems: ['כללי'], description: 'שתי משאבות. מעגל התורנות לא הוגדר.', connectionsDefined: false, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'open-motor', phase: '3', amps: '10' } }),
  spec({ id: 'level-fault', title: 'חיווי מפלס ותקלה', category: 'משאבות', systems: ['כללי'], description: 'משאבה, מצוף וחיווי. אין סולם מפלסים מאומת.', connectionsDefined: true, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'pump', float: 'yes', indicator: 'yes', phase: '3', amps: '10' } }),
  spec({ id: 'energy', title: 'מונה אנרגיה', category: 'מדידה', systems: ['כללי'], description: 'מא״ז ומונה. יחס המדידה אינו מחושב.', connectionsDefined: true, choices: [phaseChoice, polesChoice, ampsChoice], defaults: { ...baseDefaults, mode: 'meter', phase: '3', poles: '3', amps: '63' } }),
  spec({ id: 'multimeter', title: 'רב־מודד', category: 'מדידה', systems: ['כללי'], description: 'מא״ז ומכשיר מדידה גנרי. אין דגם.', connectionsDefined: true, choices: [phaseChoice, ampsChoice], defaults: { ...baseDefaults, mode: 'meter', phase: '3', poles: '3' } }),
  spec({ id: 'ct', title: 'שנאי זרם', category: 'מדידה', systems: ['כללי'], description: 'שנאי זרם אחרי מא״ז. היחס אינו בחירה מחושבת.', connectionsDefined: true, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'ct', phase: '3', amps: '100' } }),
  spec({ id: 'voltmeter', title: 'מד מתח', category: 'מדידה', systems: ['כללי'], description: 'מד מתח גנרי אחרי מא״ז.', connectionsDefined: true, choices: [phaseChoice], defaults: { ...baseDefaults, mode: 'meter', phase: '3', poles: '3', amps: '6' } }),
  spec({ id: 'ammeter', title: 'מד זרם', category: 'מדידה', systems: ['כללי'], description: 'מד זרם גנרי אחרי מא״ז.', connectionsDefined: true, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'meter', phase: '3', amps: '63' } }),
  spec({ id: 'phase-loss', title: 'ממסר חוסר פאזה', category: 'מדידה', systems: ['תעשייה'], description: 'ממסר פאזה. ספי הפעולה אינם ערכי יצרן.', connectionsDefined: true, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'monitor', phase: '3', amps: '6' } }),
  spec({ id: 'phase-sequence', title: 'ממסר סדר פאזות', category: 'מדידה', systems: ['תעשייה'], description: 'ממסר פאזה. אין יציאת מגע ממוספרת.', connectionsDefined: true, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'monitor', phase: '3', amps: '6' } }),
  spec({ id: 'voltage-relay', title: 'ממסר מתח', category: 'מדידה', systems: ['תעשייה'], description: 'ממסר פאזה לניטור מתח. אין ספים מאומתים.', connectionsDefined: true, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'monitor', phase: '3', amps: '6' } }),
  spec({ id: 'spd', title: 'מגן מתח יתר', category: 'מדידה', systems: ['כללי'], description: 'מגן מתח יתר. אין סיווג TYPE ואין תיאום מאומת.', connectionsDefined: true, choices: [phaseChoice, polesChoice], defaults: { ...baseDefaults, mode: 'spd', phase: '3', poles: '4', amps: '40' } }),
  spec({ id: 'grid', title: 'הזנת רשת', category: 'לוחות ומערכות', systems: ['כללי'], description: 'מפסק הזנת רשת.', connectionsDefined: true, choices: [polesChoice, ampsChoice, kaChoice], defaults: { ...baseDefaults, mode: 'incomer', phase: '3', poles: '3', amps: '63' } }),
  spec({ id: 'generator', title: 'הזנת גנרטור', category: 'לוחות ומערכות', systems: ['כללי'], description: 'מפסק הזנת גנרטור. אין חיבור לגנרטור.', connectionsDefined: true, choices: [polesChoice, ampsChoice, kaChoice], defaults: { ...baseDefaults, mode: 'incomer', phase: '3', poles: '3', amps: '63' } }),
  spec({ id: 'ats', title: 'החלפת מקורות', category: 'לוחות ומערכות', systems: ['כללי'], description: 'רשת, גנרטור והחלפת מקורות. הנעילה והפיקוד לא הוגדרו.', connectionsDefined: false, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'ats', phase: '3', amps: '100' } }),
  spec({ id: 'ups', title: 'הזנת אל־פסק', category: 'לוחות ומערכות', systems: ['משרדים', 'ציבור'], description: 'מפסק הזנה למערכת אל־פסק. אין ממשק מערכת.', connectionsDefined: true, choices: [polesChoice, ampsChoice], defaults: { ...baseDefaults, mode: 'incomer', phase: '3', poles: '3', amps: '40' } }),
  spec({ id: 'essential', title: 'לוח חיוני ולא חיוני', category: 'לוחות ומערכות', systems: ['ציבור', 'חינוך'], description: 'שתי הזנות. החלוקה לחיוני וללא חיוני לא הוגדרה.', connectionsDefined: false, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'ats', phase: '3', amps: '63' } }),
  spec({ id: 'hvac', title: 'מערכות מיזוג', category: 'לוחות ומערכות', systems: ['משרדים', 'מסחר', 'ציבור'], description: 'הזנת מיזוג. ממשק היצרן לא הוגדר.', connectionsDefined: false, choices: [ampsChoice, flag('selector', 'בורר')], defaults: { ...baseDefaults, mode: 'open-system', phase: '3', amps: '32' } }),
  spec({ id: 'ventilation', title: 'מערכות אוורור', category: 'לוחות ומערכות', systems: ['ציבור', 'תעשייה'], description: 'הזנת אוורור. ממשק הפיקוד לא הוגדר.', connectionsDefined: false, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'open-system', phase: '3', amps: '16' } }),
  spec({ id: 'parking-system', title: 'מערכות חניונים', category: 'לוחות ומערכות', systems: ['חניון'], description: 'הזנה ומגענים לחניון. הממשק לא הוגדר.', connectionsDefined: false, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'open-system', phase: '3', amps: '16' } }),
  spec({ id: 'emergency-interface', title: 'ממשקי פיקוד למערכות חירום', category: 'לוחות ומערכות', systems: ['ציבור'], description: 'ממסר ומגען לממשק. החיבור למערכת החירום לא הוגדר.', connectionsDefined: false, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'open-system', amps: '10' } }),
  spec({ id: 'fire', title: 'ממשקי גילוי אש', category: 'לוחות ומערכות', systems: ['ציבור', 'חינוך', 'משרדים', 'מסחר'], description: 'הרכב לממשק גילוי אש. אין חיבור לרכזת ואין מספר הדק.', connectionsDefined: false, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'open-system', amps: '6' } }),
  spec({ id: 'smoke', title: 'ממשקי פינוי עשן', category: 'לוחות ומערכות', systems: ['ציבור', 'חינוך'], description: 'הרכב לפינוי עשן. החיבור למערכת לא הוגדר.', connectionsDefined: false, choices: [ampsChoice], defaults: { ...baseDefaults, mode: 'open-system', phase: '3', amps: '16' } }),
  spec({ id: 'estop', title: 'הפסקת חירום', category: 'לוחות ומערכות', systems: ['תעשייה', 'ציבור'], description: 'לחצן חירום בפיקוד סליל. זה אינו מעגל בטיחות מאומת.', connectionsDefined: true, choices: [ampsChoice, curveChoice, kaChoice], defaults: { ...baseDefaults, mode: 'control-buttons', phase: '3', poles: '3', amps: '16' } }),
];

function extendSpec(item: ReadyCircuit): ReadyCircuit {
  const has = (id: string) => item.choices.some((choice) => choice.id === id);
  const extra: CircuitChoice[] = [];
  const mode = item.defaults.mode ?? '';
  if (item.category === 'תאורה') {
    if (!has('contactor')) extra.push(flag('contactor', 'מגען'));
    if (!has('timer') && mode !== 'timer') extra.push(flag('timer', 'שעון'));
    if (!has('selector')) extra.push(flag('selector', 'בורר'));
    if (!has('photocell') && mode !== 'photocell') extra.push(flag('photocell', 'חיישן אור'));
    if (!has('presence') && mode !== 'presence') extra.push(flag('presence', 'גלאי נוכחות'));
    if (!has('indicator')) extra.push(flag('indicator', 'חיווי'));
  }
  if (item.category === 'פיקוד וחיווי' && mode === 'indicator') {
    if (!has('contactor')) extra.push(flag('contactor', 'מגען'));
    if (!has('lamps')) extra.push({ id: 'lamps', label: 'סוג חיווי', options: [{ id: 'one', label: 'מנורה' }, { id: 'phases', label: 'חיווי פאזות' }, { id: 'status', label: 'מצב' }] });
    if (!has('lampCount')) extra.push({ id: 'lampCount', label: 'מנורות', options: ['1', '2', '3', '4'].map((id) => ({ id, label: id })) });
  }
  if ((item.category === 'מנועים' || item.category === 'משאבות') && mode !== 'open-motor') {
    if (!has('protector') && (mode === 'dol' || mode === 'pump' || mode === 'soft' || mode === 'vfd')) {
      extra.push({ id: 'protector', label: 'הגנה', options: [{ id: 'mcb', label: 'מא״ז' }, { id: 'mccb', label: 'מפסק יצוק' }] });
    }
    if (!has('overload')) extra.push(flag('overload', 'עומס יתר'));
    if (!has('buttons')) extra.push(flag('buttons', 'לחצנים'));
    if (!has('selector')) extra.push(flag('selector', 'בורר'));
    if (!has('indicator')) extra.push(flag('indicator', 'חיווי'));
  }
  return extra.length === 0 ? item : { ...item, choices: [...item.choices, ...extra] };
}

export function readyCircuits(): readonly ReadyCircuit[] {
  return LIBRARY.map(extendSpec);
}

export function visibleChoices(spec: ReadyCircuit, values: Readonly<Record<string, string>>): readonly CircuitChoice[] {
  return spec.choices.filter((choice) => !choice.when || choice.when.is.includes(value(spec, values, choice.when.choice)));
}

function terminalParts(values: Readonly<Record<string, string>>): { part: TemplatePart; feed: 'output' | 'breaker' | 'none' }[] {
  const count = Math.max(1, Math.min(8, Number(values.termCount || '1') || 1));
  const mark = (values.termMark ?? '').trim();
  const note = (values.termNote ?? '').trim();
  const rows: { role: string; feed: 'output' | 'breaker' | 'none' }[] = [];
  const add = (on: boolean, role: string, feed: 'output' | 'breaker' | 'none') => {
    if (!on) return;
    for (let index = 0; index < count; index += 1) {
      const suffix = count > 1 ? ` ${index + 1}` : '';
      const tagged = mark ? `${role}${suffix} ${mark}` : `${role}${suffix}`;
      rows.push({ role: note ? `${tagged} ${note}` : tagged, feed });
    }
  };
  // Phase and switched terminals belong to the circuit output. A fixed terminal is tapped at the breaker.
  // Neutral, earth and multi-level terminals are not phase-bus feeds.
  add(values.termPhase === 'yes', 'מהדק פאזה', 'output');
  add(values.termNeutral === 'yes', 'מהדק אפס', 'none');
  add(values.termEarth === 'yes', 'מהדק הארקה', 'none');
  add(values.termMulti === 'yes', 'מהדק רב־קומתי', 'none');
  add(values.termFixed === 'yes', 'יציאה קבועה', 'breaker');
  add(values.termSwitched === 'yes', 'יציאה נשלטת', 'output');
  return rows.map((row) => ({ part: part('terminal', row.role), feed: row.feed }));
}

function switchingRole(parts: readonly TemplatePart[]): string | null {
  const order: DeviceFamily[] = ['contactor', 'timer', 'step', 'photocell', 'presence'];
  for (const family of order) {
    const found = parts.find((item) => item.family === family);
    if (found) return found.roleLabel;
  }
  return null;
}

export function shapeReady(spec: ReadyCircuit, values: Readonly<Record<string, string>>, omitControlBreaker = false): Built {
  const built = build(spec, values);
  const parts = omitControlBreaker ? built.parts.filter((item) => item.roleLabel !== 'מא״ז פיקוד') : [...built.parts];
  const switcher = switchingRole(parts);
  const terminals = terminalParts(values).filter((item) => !item.part.roleLabel.includes('נשלט') || Boolean(switcher));
  return {
    ...built,
    switchedFrom: switcher,
    parts: [...parts, ...terminals.map((item) => item.part)],
    branches: [...built.branches, ...terminals.filter((item) => item.feed === 'output').map((item) => item.part.roleLabel)],
    headBranches: terminals.filter((item) => item.feed === 'breaker').map((item) => item.part.roleLabel),
    busBranches: [],
  };
}

export type TemplateClass = 'power' | 'power-control' | 'control' | 'partial' | 'equipment';

const NOT_A_VERIFIED_SYSTEM = new Set(['estop', 'fire', 'smoke', 'ats', 'emergency-interface', 'essential']);

/** Default composition. A power circuit is complete without a control sheet. Safety systems stay partial. */
export function templateClass(spec: ReadyCircuit, values: Readonly<Record<string, string>> = spec.defaults): TemplateClass {
  if (NOT_A_VERIFIED_SYSTEM.has(spec.id)) return 'partial';
  const built = shapeReady(spec, values);
  const control = built.wires.filter((item) => item.wireRole !== 'power');
  const stated = control.length > 0 && control.every((item) => item.wireRole === 'feed' || item.wireRole === 'contact' || item.wireRole === 'coil' || item.wireRole === 'hold' || item.wireRole === 'lamp' || item.wireRole === 'supply' || item.wireRole === 'load' || item.wireRole === 'logic');
  if (!built.connectionsDefined) return 'equipment';
  if (control.length === 0 || !built.controlSheet) return built.power.length > 0 ? 'power' : 'equipment';
  if (!stated) return 'partial';
  return built.power.length > 0 ? 'power-control' : 'control';
}

export function controlDepth(spec: ReadyCircuit, values: Readonly<Record<string, string>> = spec.defaults): 'schematic' | 'partial' | 'equipment' {
  const kind = templateClass(spec, values);
  if (kind === 'partial') return 'partial';
  if (kind === 'power-control' || kind === 'control') return 'schematic';
  return 'equipment';
}

export function previewReady(spec: ReadyCircuit, values: Readonly<Record<string, string>>, omitControlBreaker = false): { parts: readonly TemplatePart[]; connectionsDefined: boolean; sourceNote: string; controlSheet: boolean; circuits: number } {
  const built = shapeReady(spec, values, omitControlBreaker);
  const circuits = 1 + (built.phases?.length ?? 0);
  return { parts: built.parts, connectionsDefined: built.connectionsDefined, sourceNote: built.sourceNote, controlSheet: built.controlSheet, circuits };
}

export function railFreeModules(document: PanelDocument, railId: string | null): number {
  const board = activeBoard(document);
  const rail = railId ? board.rails.find((item) => item.id === railId) : board.rails[0];
  if (!rail) return 0;
  const used = board.devices.filter((device) => device.railId === rail.id && device.layout?.host !== 'plate').reduce((sum, device) => sum + device.widthModules, 0);
  const reserved = (rail.reservedRanges ?? []).reduce((sum, item) => sum + item.width, 0);
  return Math.max(0, rail.modules - used - reserved);
}

const STARTER_SECTIONS: Record<number, readonly number[]> = {
  6: [1.5, 2.5],
  10: [1.5, 2.5],
  16: [2.5, 4],
  20: [4, 6],
  25: [4, 6],
  32: [6, 10],
  40: [10, 16],
  50: [10, 16, 25],
  63: [16, 25],
};
const MORE_SECTIONS = [1.5, 2.5, 4, 6, 10, 16, 25, 35, 50, 70, 95, 120, 150, 185, 240];

export function sectionChoices(amps: number): readonly number[] {
  return [...new Set([...(STARTER_SECTIONS[amps] ?? []), ...MORE_SECTIONS])].sort((left, right) => left - right);
}

export function starterSections(amps: number): readonly number[] {
  return STARTER_SECTIONS[amps] ?? [];
}

export function cableCores(phase: string, neutral: boolean, earth: boolean): number {
  return (phase === '3' ? 3 : 1) + (neutral ? 1 : 0) + (earth ? 1 : 0);
}

export function composeCable(input: { type: string; material: string; cores: number; section: string; manual: string }): string {
  const manual = input.manual.trim();
  if (manual) return manual;
  if (!input.section) return '';
  const type = input.type.trim() ? `${input.type.trim()} ` : '';
  const material = input.material === 'al' ? ' אלומיניום' : input.material === 'cu' ? ' נחושת' : '';
  return `${type}${input.cores}×${input.section}${material}`.trim();
}

function applyOneReady(
  document: PanelDocument,
  specItem: ReadyCircuit,
  input: {
    values: Readonly<Record<string, string>>;
    description: string;
    cable: string;
    busId: string | null;
    sectionId: string | null;
    railId: string | null;
    host: 'din' | 'plate';
    omitControlBreaker: boolean;
    controlDeviceId: string | null;
    titleSuffix: string;
    controlVoltage: string;
    coilVoltage: string;
    controlSupplyKind: 'ac' | 'dc' | '';
  },
): CommandResult & { controlDeviceId?: string } {
  const built = shapeReady(specItem, input.values, input.omitControlBreaker);
  const before = new Set(activeBoard(document).circuits.map((circuit) => circuit.id));
  const placed = applyComposition(document, {
    id: specItem.id,
    title: `${input.description.trim() || built.title}${input.titleSuffix}`,
    kind: built.kind,
    sourceNote: built.sourceNote,
    disclaimer: input.description.trim() || built.disclaimer,
    parts: built.parts,
    wires: built.wires,
    controlSheet: built.controlSheet,
    connectionsDefined: built.connectionsDefined,
    cable: input.cable.trim() || null,
    railId: input.railId ?? undefined,
    sectionId: input.sectionId,
  });
  if (!placed.ok) return placed;
  const circuit = activeBoard(placed.document).circuits.find((item) => !before.has(item.id));
  if (!circuit) return placed;
  let current = placed.document;
  if (input.controlVoltage.trim() || input.coilVoltage.trim() || input.controlSupplyKind) {
    const noted = updateCircuit(current, circuit.id, {
      controlVoltage: input.controlVoltage.trim() || null,
      coilVoltage: input.coilVoltage.trim() || null,
      controlSupplyKind: input.controlSupplyKind || null,
    });
    if (noted.ok) current = noted.document;
  }
  const devices = activeBoard(current).devices.filter((device) => device.circuitId === circuit.id);
  if (input.sectionId) {
    for (const device of devices) {
      const patched = updateDevice(current, device.id, { sectionId: input.sectionId });
      if (!patched.ok) return patched;
      current = patched.document;
    }
  }
  const byRole = new Map(activeBoard(current).devices.filter((device) => device.circuitId === circuit.id).map((device) => [device.rating.description, device.id]));
  const busKind = input.busId && current.sources.some((source) => source.id === input.busId)
    ? 'source' as const
    : input.busId && activeBoard(current).busbars.some((bar) => bar.id === input.busId)
      ? 'busbar' as const
      : 'device' as const;
  const controlSupply = byRole.get('מא״ז פיקוד') ?? (input.controlDeviceId && activeBoard(current).devices.some((device) => device.id === input.controlDeviceId) ? input.controlDeviceId : null);
  if (byRole.get('מא״ז פיקוד') && input.busId && input.busId !== byRole.get('מא״ז פיקוד')) {
    const linked = addFeedLink(current, { fromId: input.busId, fromKind: busKind, toDeviceId: byRole.get('מא״ז פיקוד')!, role: 'power', draft: true, note: POWER_NOTE });
    if (!linked.ok) return linked;
    current = linked.document;
  }
  if (input.omitControlBreaker && input.controlDeviceId) {
    for (const wire of built.wires) {
      if (wire.from !== 'מא״ז פיקוד') continue;
      const toDeviceId = byRole.get(wire.to);
      if (!toDeviceId || toDeviceId === input.controlDeviceId) continue;
      const linked = addFeedLink(current, {
        fromId: input.controlDeviceId,
        fromKind: 'device',
        toDeviceId,
        role: 'control',
        draft: true,
        note: wire.note,
        contact: wire.contact,
        join: wire.join,
        wireRole: wire.wireRole,
        state: wire.state,
        ofCoil: wire.ofCoil,
      });
      if (!linked.ok) return linked;
      current = linked.document;
    }
  }
  let previous: { id: string; kind: 'source' | 'device' | 'busbar' } | null = input.busId ? { id: input.busId, kind: busKind } : null;
  for (const role of built.power) {
    const id = byRole.get(role);
    if (!id) continue;
    if (previous && previous.id !== id) {
      const linked = addFeedLink(current, { fromId: previous.id, fromKind: previous.kind, toDeviceId: id, role: 'power', draft: true, note: POWER_NOTE });
      if (!linked.ok) return linked;
      current = linked.document;
    }
    previous = { id, kind: 'device' };
  }
  const branchParent = built.power.length > 0 ? byRole.get(built.power[built.power.length - 1]!) : input.busId;
  const branchKind = built.power.length > 0 ? 'device' : busKind;
  if (branchParent) {
    for (const role of built.branches) {
      const id = byRole.get(role);
      const switched = role.includes('נשלט');
      const switchId = switched && built.switchedFrom ? byRole.get(built.switchedFrom) : undefined;
      const parentId = switchId ?? branchParent;
      if (!id || !parentId || id === parentId) continue;
      if (switched && !switchId) continue;
      const linked = addFeedLink(current, { fromId: parentId, fromKind: parentId === branchParent ? branchKind : 'device', toDeviceId: id, role: 'power', draft: true, note: switched ? 'יציאה נשלטת מהאביזר הממתג. אין מספר הדק.' : role.includes('פאזה') ? 'מהדק פאזה של היציאה. אין מספר הדק.' : POWER_NOTE });
      if (!linked.ok) return linked;
      current = linked.document;
    }
  }
  const headId = built.power.length > 0 ? byRole.get(built.power[0]!) : undefined;
  if (headId) {
    for (const role of built.headBranches ?? []) {
      const id = byRole.get(role);
      if (!id || id === headId) continue;
      const linked = addFeedLink(current, { fromId: headId, fromKind: 'device', toDeviceId: id, role: 'power', draft: true, note: 'יציאה קבועה מהמפסק. אין מספר הדק.' });
      if (!linked.ok) return linked;
      current = linked.document;
    }
  }
  if (input.busId) {
    for (const role of built.busBranches ?? []) {
      const id = byRole.get(role);
      if (!id || id === input.busId) continue;
      const linked = addFeedLink(current, { fromId: input.busId, fromKind: busKind, toDeviceId: id, role: 'power', draft: true, note: role.includes('קבוע') ? 'יציאה קבועה. אין מספר הדק.' : 'מהדק במעגל. אין מספר הדק.' });
      if (!linked.ok) return linked;
      current = linked.document;
    }
  }
  for (const phase of built.phases ?? []) {
    const id = byRole.get(phase.role);
    if (!id) continue;
    const added = addCircuit(current, `${circuit.name} ${phase.role}`, SHORT_DRAFT);
    if (!added.ok) return added;
    const created = activeBoard(added.document).circuits.at(-1);
    if (!created) return added;
    current = added.document;
    const moved = updateDevice(current, id, { circuitId: created.id });
    if (!moved.ok) return moved;
    current = moved.document;
    const phased = updateCircuit(current, created.id, { phase: phase.phase, cable: input.cable.trim() || null });
    if (!phased.ok) return phased;
    current = phased.document;
  }
  if (input.host === 'plate') {
    for (const device of activeBoard(current).devices.filter((item) => item.circuitId === circuit.id || (built.phases ?? []).some((phase) => byRole.get(phase.role) === item.id))) {
      const moved = setDeviceHost(current, device.id, 'plate');
      if (!moved.ok) return moved;
      current = moved.document;
    }
  }
  return { ok: true, document: current, controlDeviceId: controlSupply ?? undefined };
}

export function applyReadyCircuit(
  document: PanelDocument,
  input: {
    templateId: string;
    values: Readonly<Record<string, string>>;
    description: string;
    cable: string;
    busId: string | null;
    sectionId: string | null;
    railId: string | null;
    host: 'din' | 'plate';
    copies?: number;
    controlMode?: 'new' | 'existing' | 'group' | 'other';
    controlDeviceId?: string | null;
    shareControl?: boolean;
    controlVoltage?: string;
    coilVoltage?: string;
    controlSupplyKind?: 'ac' | 'dc' | '';
  },
): CommandResult {
  const specItem = LIBRARY.find((item) => item.id === input.templateId);
  if (!specItem) return { ok: false, document, message: 'המעגל לא נמצא' };
  const requested = Number(input.copies ?? 1);
  const copies = Number.isFinite(requested) ? Math.max(1, Math.min(50, Math.trunc(requested))) : 1;
  const mode = input.controlMode ?? 'new';
  const share = mode === 'existing' || mode === 'group' || (mode === 'new' && input.shareControl === true && copies > 1);
  const external = mode === 'existing' || mode === 'group' ? input.controlDeviceId ?? null : null;
  if ((mode === 'existing' || mode === 'group') && !external) return { ok: false, document, message: 'בחרו מא״ז פיקוד קיים' };
  const firstOmit = mode === 'existing' || mode === 'group' || mode === 'other';
  const first = shapeReady(specItem, input.values, firstOmit);
  const rest = shapeReady(specItem, input.values, share || firstOmit);
  const widths = [
    ...first.parts.map((part) => composeCatalogItem(part).widthModules),
    ...Array.from({ length: copies - 1 }, () => rest.parts.map((part) => composeCatalogItem(part).widthModules)).flat(),
  ];
  const need = widths.reduce((sum, width) => sum + width, 0);
  const board = activeBoard(document);
  const free = fieldFreeModules(board, input.sectionId);
  const blocked = widths.find((width) => !findPlacementRail(board, input.sectionId, width));
  if (need > free || blocked != null) return { ok: false, document, message: fieldShortage(board, input.sectionId, blocked ?? need) };
  let current = document;
  let sharedId = external;
  for (let index = 0; index < copies; index += 1) {
    const once = applyOneReady(current, specItem, {
      values: input.values,
      description: input.description,
      cable: input.cable,
      busId: input.busId,
      sectionId: input.sectionId,
      railId: input.railId,
      host: input.host,
      omitControlBreaker: index === 0 ? firstOmit : share || firstOmit,
      controlDeviceId: sharedId,
      titleSuffix: copies > 1 ? ` ${index + 1}` : '',
      controlVoltage: input.controlVoltage ?? '',
      coilVoltage: input.coilVoltage ?? '',
      controlSupplyKind: input.controlSupplyKind ?? '',
    });
    if (!once.ok) return { ok: false, document, message: once.message };
    current = once.document;
    if (share && !sharedId && once.controlDeviceId) sharedId = once.controlDeviceId;
  }
  if (sharedId) {
    const marked = updateDevice(current, sharedId, { shared: true });
    if (marked.ok) current = marked.document;
    const board = activeBoard(current);
    for (const circuit of board.circuits) {
      const owns = board.devices.some((device) => device.id === sharedId && device.circuitId === circuit.id);
      const feeds = board.links.some((link) => link.fromId === sharedId && link.role === 'control' && board.devices.some((device) => device.id === link.toDeviceId && device.circuitId === circuit.id));
      if (!owns && !feeds && circuit.sharedControlDeviceId !== sharedId) continue;
      const noted = updateCircuit(current, circuit.id, { sharedControlDeviceId: sharedId });
      if (noted.ok) current = noted.document;
    }
  }
  return { ok: true, document: current };
}

export function readyModuleCount(parts: readonly TemplatePart[]): number {
  return parts.reduce((sum, item) => sum + composeCatalogItem(item).widthModules, 0);
}

/** Module width of every part, repeated for each copy. */
export function readyPartWidths(spec: ReadyCircuit, values: Readonly<Record<string, string>>, copies: number): number[] {
  const parts = shapeReady(spec, values, false).parts.map((part) => composeCatalogItem(part).widthModules);
  const count = Number.isFinite(copies) ? Math.max(1, Math.min(50, Math.trunc(copies))) : 1;
  return Array.from({ length: count }, () => parts).flat();
}
