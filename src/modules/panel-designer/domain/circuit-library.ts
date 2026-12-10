import { composeCatalogItem, type DeviceFamily } from './catalog';
import { applyComposition, type DraftWire, type TemplatePart } from './control-templates';
import { activeBoard, addFeedLink, updateDevice, type CommandResult } from './document';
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
const CONTROL_NOTE = 'קשר פיקוד מוצע. אין מספר הדק.';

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
  readonly controlSheet: boolean;
  readonly connectionsDefined: boolean;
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
  const withPhotocell = mode === 'photocell';
  const withPresence = mode === 'presence';
  const withStep = mode === 'step';
  const parts: TemplatePart[] = [];
  const wires: DraftWire[] = [];
  const power: string[] = [];
  const branches: string[] = [];
  if (value(spec, values, 'rcd') === 'yes') {
    parts.push({ family: 'rcd', poles: poles >= 3 ? 4 : 2, amps: Math.max(amps, 40), residualMa: Number(value(spec, values, 'residual') || '30'), roleLabel: 'מפסק מגן' });
    power.push('מפסק מגן');
  }
  const control = withTimer || withSelector || withPhotocell || withPresence || withStep || mode === 'buttons';
  if (control) parts.push(breaker('מא״ז פיקוד', 1, 6, 'C', ka));
  if (withTimer) parts.push(part('timer', 'שעון'));
  if (withSelector) parts.push(part('selector', 'בורר'));
  if (withPhotocell) parts.push(part('photocell', 'חיישן אור'));
  if (withPresence) parts.push(part('presence', 'גלאי נוכחות'));
  if (withStep) parts.push(part('step', 'ממסר צעד'));
  if (withIndicator) parts.push(part('indicator', 'נורת חיווי'));
  parts.push(breaker('מא״ז כוח', poles, amps, curve, ka));
  power.push('מא״ז כוח');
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
  if (withTimer) wires.push({ from: 'מא״ז פיקוד', to: 'שעון', note: CONTROL_NOTE });
  if (withSelector) wires.push({ from: 'מא״ז פיקוד', to: 'בורר', note: CONTROL_NOTE });
  if (withPhotocell) wires.push({ from: 'מא״ז פיקוד', to: 'חיישן אור', note: CONTROL_NOTE });
  if (withPresence) wires.push({ from: 'מא״ז פיקוד', to: 'גלאי נוכחות', note: CONTROL_NOTE });
  if (withTimer && withContactor) wires.push({ from: 'שעון', to: 'מגען', note: 'מגע השעון אל סליל המגען. טיוטה, בלי מספר הדק.' });
  if (withSelector && withContactor) wires.push({ from: 'בורר', to: 'מגען', note: 'מגע הבורר אל סליל המגען. טיוטה, בלי מספר הדק.' });
  if (withPhotocell && withContactor) wires.push({ from: 'חיישן אור', to: 'מגען', note: CONTROL_NOTE });
  if (withPresence && withContactor) wires.push({ from: 'גלאי נוכחות', to: 'מגען', note: CONTROL_NOTE });
  if (withStep) wires.push({ from: 'מא״ז פיקוד', to: 'ממסר צעד', note: CONTROL_NOTE });
  if (withIndicator && control) wires.push({ from: 'מא״ז פיקוד', to: 'נורת חיווי', note: CONTROL_NOTE });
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
  const phases = value(spec, values, 'lamps') === 'phases';
  const withContactor = value(spec, values, 'contactor') === 'yes';
  const parts: TemplatePart[] = [breaker('מא״ז', poles, amps, curve, ka)];
  const wires: DraftWire[] = [];
  if (phases || spec.id === 'run-fault') {
    const roles = spec.id === 'run-fault' ? ['חיווי פעולה', 'חיווי תקלה'] : ['חיווי 1', 'חיווי 2', 'חיווי 3'];
    for (const role of roles) {
      parts.push(part('indicator', role));
      wires.push({ from: 'מא״ז', to: role, note: CONTROL_NOTE });
    }
  } else {
    parts.push(part('indicator', 'נורת חיווי'));
    wires.push({ from: 'מא״ז', to: 'נורת חיווי', note: CONTROL_NOTE });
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
  const parts: TemplatePart[] = [breaker('מפסק', 3, amps, curve, ka)];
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
    wires.push({ from: 'מא״ז פיקוד', to: 'הפסקה', note: CONTROL_NOTE }, { from: 'הפסקה', to: 'הפעלה', note: CONTROL_NOTE });
    const coil = starter ? 'מתנע' : 'מגען';
    wires.push({ from: 'הפעלה', to: coil, note: 'המשך אל הסליל. טיוטה, בלי מגע אחזקה ובלי מספר הדק.' });
  }
  if (value(spec, values, 'selector') === 'yes') {
    if (!parts.some((item) => item.roleLabel === 'מא״ז פיקוד')) parts.push(breaker('מא״ז פיקוד', 1, 6, 'C', ka));
    parts.push(part('selector', 'בורר'));
    wires.push({ from: 'מא״ז פיקוד', to: 'בורר', note: CONTROL_NOTE });
    wires.push({ from: 'בורר', to: starter ? 'מתנע' : 'מגען', note: CONTROL_NOTE });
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
    const count = Math.max(2, Math.min(8, Number(value(spec, values, 'outputs') || '4') || 4));
    const parts: TemplatePart[] = [{ family: 'rcd', poles: poles >= 3 ? 4 : 2, amps: Math.max(amps, 40), residualMa: Number(value(spec, values, 'residual') || '30'), roleLabel: 'מפסק מגן' }];
    const branches: string[] = [];
    for (let index = 0; index < count; index += 1) {
      const role = `מעגל ${index + 1}`;
      parts.push(breaker(role, poles >= 3 ? 3 : 1, amps, curve, ka));
      branches.push(role);
    }
    return {
      title: spec.title,
      kind: 'power',
      sourceNote: definedNote('קבוצת מעגלים אחרי מפסק מגן אחד. השיוך הוא לפי הבחירה, לא לפי המיקום על המסילה.'),
      disclaimer: SHORT_DRAFT,
      parts,
      wires: [],
      power: ['מפסק מגן'],
      branches,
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
        { from: 'מא״ז פיקוד', to: 'הפסקה', note: CONTROL_NOTE },
        { from: 'הפסקה', to: 'הפעלה', note: CONTROL_NOTE },
        { from: 'הפעלה', to: 'מגען', note: CONTROL_NOTE },
        ...(spec.id === 'estop' ? [{ from: 'הפסקה', to: 'חירום', note: CONTROL_NOTE }] : []),
      ],
      controlSheet: true,
      sourceNote: definedNote('לחצני הפעלה והפסקה אל סליל. אין מגע אחזקה ואין מספר הדק.'),
    };
  }
  if (mode === 'relay' || mode === 'delay' || mode === 'buzzer' || mode === 'dry' || mode === 'remote') {
    const accessory: DeviceFamily = mode === 'delay' ? 'delay' : mode === 'buzzer' ? 'buzzer' : mode === 'dry' || mode === 'remote' ? 'relay' : 'relay';
    const role = mode === 'delay' ? 'ממסר השהיה' : mode === 'buzzer' ? 'זמזם' : 'ממסר';
    const withContactor = value(spec, values, 'contactor') !== 'no';
    const parts: TemplatePart[] = [breaker('מא״ז פיקוד', 1, 6, 'C', ka), part(accessory, role)];
    const wires: DraftWire[] = [{ from: 'מא״ז פיקוד', to: role, note: CONTROL_NOTE }];
    const power: string[] = [];
    if (withContactor) {
      parts.push(breaker('מא״ז כוח', poles, amps, curve, ka));
      parts.push(part('contactor', 'מגען', poles >= 3 ? 3 : 2, 25));
      wires.push({ from: role, to: 'מגען', note: CONTROL_NOTE });
      power.push('מא״ז כוח', 'מגען');
    }
    if (value(spec, values, 'selector') === 'yes') {
      parts.push(part('selector', 'בורר'));
      wires.push({ from: 'מא״ז פיקוד', to: 'בורר', note: CONTROL_NOTE });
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
      wires.push({ from: 'מצוף', to: 'מגען', note: CONTROL_NOTE });
    }
    if (value(spec, values, 'selector') === 'yes' && !built.parts.some((item) => item.roleLabel === 'בורר')) {
      extra.push(part('selector', 'בורר'));
      wires.push({ from: 'בורר', to: 'מגען', note: CONTROL_NOTE });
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
  spec({ id: 'rcd-group', title: 'קבוצת מעגלים תחת מפסק מגן', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מפסק מגן אחד וכמה מעגלים אחריו.', connectionsDefined: true, choices: [...rating, residualChoice, outputsChoice], defaults: { ...baseDefaults, mode: 'rcd-group', outputs: '4', amps: '16' } }),
  spec({ id: 'subfeed', title: 'הזנה ללוח משנה', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מפסק הזנה ללוח משנה. הלוח עצמו נוצר בנפרד.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'outgoing', phase: '3', poles: '3', amps: '40' } }),
  spec({ id: 'fixed', title: 'הזנה לציוד קבוע', category: 'כוח וחלוקה', systems: ['כללי'], description: 'הזנה לצרכן קבוע.', connectionsDefined: true, choices: [...rating, flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'fixed', phase: '3', poles: '3', amps: '20' } }),
  spec({ id: 'field', title: 'מעגל חלוקה לשדה נוסף', category: 'כוח וחלוקה', systems: ['כללי'], description: 'הזנה לשדה נוסף באותו לוח.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'field', phase: '3', poles: '3', amps: '63' } }),
  spec({ id: 'mccb', title: 'הזנה באמצעות מפסק יצוק', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מפסק יצוק כהזנה.', connectionsDefined: true, choices: [phaseChoice, polesChoice, ampsChoice], defaults: { ...baseDefaults, mode: 'mccb', phase: '3', poles: '3', amps: '100' } }),
  spec({ id: 'power-contactor', title: 'מעגל כוח באמצעות מגען', category: 'כוח וחלוקה', systems: ['כללי'], description: 'מא״ז ואחריו מגען.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'outgoing', contactor: 'yes', phase: '3', poles: '3' } }),
  spec({ id: 'light-direct', title: 'מעגל תאורה', category: 'תאורה', systems: ['כללי'], description: 'הפעלה ישירה, או באמצעות מגען, שעון, חיישן, ממסר צעד או גלאי.', connectionsDefined: true, choices: [...rating, { id: 'start', label: 'הפעלה', options: [{ id: 'direct', label: 'רגילה' }, { id: 'contactor', label: 'מגען' }, { id: 'timer', label: 'שעון' }, { id: 'photocell', label: 'חיישן אור' }, { id: 'step', label: 'ממסר צעד' }, { id: 'presence', label: 'גלאי נוכחות' }] }, flag('rcd', 'מפסק מגן'), flag('selector', 'בורר', { choice: 'start', is: ['timer', 'contactor'] }), flag('indicator', 'חיווי'), outputsChoice], defaults: { ...baseDefaults, mode: 'lighting', start: 'direct', amps: '10' } }),
  spec({ id: 'shabbat', title: 'שעון שבת', category: 'תאורה', systems: ['מגורים'], description: 'שעון שבת, עם או בלי מגען, בורר וחיווי.', connectionsDefined: true, choices: [...rating, flag('contactor', 'מגען'), flag('selector', 'בורר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', amps: '10' } }),
  spec({ id: 'shabbat-contactor', title: 'שעון שבת עם מגען', category: 'תאורה', systems: ['מגורים'], description: 'שעון ומגען לתאורה.', connectionsDefined: true, choices: [...rating, flag('selector', 'בורר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', amps: '10' } }),
  spec({ id: 'clock-selector', title: 'שעון ובורר ידני/אוטומטי', category: 'תאורה', systems: ['כללי'], description: 'שעון ובורר במקביל אל סליל.', connectionsDefined: true, choices: [...rating, flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', selector: 'yes', amps: '10' } }),
  spec({ id: 'step', title: 'ממסר צעד', category: 'תאורה', systems: ['כללי'], description: 'הפעלה באמצעות ממסר צעד.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'step', amps: '10' } }),
  spec({ id: 'push-light', title: 'הפעלה באמצעות לחצנים', category: 'תאורה', systems: ['כללי'], description: 'לחצני הפעלה והפסקה אל מגען תאורה.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'control-buttons', amps: '10' } }),
  spec({ id: 'photocell', title: 'חיישן אור', category: 'תאורה', systems: ['כללי'], description: 'חיישן אור אל מגען.', connectionsDefined: true, choices: [...rating, flag('selector', 'בורר'), flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'photocell', contactor: 'yes', amps: '10' } }),
  spec({ id: 'presence', title: 'גלאי נוכחות', category: 'תאורה', systems: ['כללי'], description: 'גלאי נוכחות אל מגען.', connectionsDefined: true, choices: [...rating, flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'presence', contactor: 'yes', amps: '10' } }),
  spec({ id: 'outdoor', title: 'תאורת חוץ', category: 'תאורה', systems: ['ציבור', 'מסחר'], description: 'תאורת חוץ עם שעון ומגען.', connectionsDefined: true, choices: [...rating, flag('selector', 'בורר'), flag('indicator', 'חיווי'), outputsChoice], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', phase: '1', amps: '10' } }),
  spec({ id: 'parking-light', title: 'תאורת חניון', category: 'תאורה', systems: ['חניון'], description: 'קבוצות תאורת חניון.', connectionsDefined: true, choices: [...rating, flag('selector', 'בורר'), outputsChoice], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', phase: '3', poles: '3', outputs: '3', amps: '16' } }),
  spec({ id: 'public-light', title: 'תאורת שטחים ציבוריים', category: 'תאורה', systems: ['ציבור', 'חינוך'], description: 'תאורת שטח עם שעון ומגען.', connectionsDefined: true, choices: [...rating, outputsChoice], defaults: { ...baseDefaults, mode: 'timer', timer: 'yes', contactor: 'yes', outputs: '2', amps: '10' } }),
  spec({ id: 'street', title: 'תאורת רחובות', category: 'תאורה', systems: ['ציבור'], description: 'תאורת רחוב עם חיישן אור ומגען.', connectionsDefined: true, choices: [...rating, flag('selector', 'בורר')], defaults: { ...baseDefaults, mode: 'photocell', contactor: 'yes', phase: '3', poles: '3', amps: '16' } }),
  spec({ id: 'light-groups', title: 'מספר קבוצות תאורה', category: 'תאורה', systems: ['כללי'], description: 'כמה יציאות תאורה תחת אותו פיקוד.', connectionsDefined: true, choices: [...rating, outputsChoice, flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'contactor', contactor: 'yes', outputs: '4', amps: '10' } }),
  spec({ id: 'pilot', title: 'מנורת סימון', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'מא״ז ונורת סימון אחת או חיווי פאזות.', connectionsDefined: true, choices: [...rating, { id: 'lamps', label: 'חיווי', options: [{ id: 'one', label: 'נורה אחת' }, { id: 'phases', label: 'חיווי פאזות' }] }, flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'indicator', lamps: 'one', amps: '6' } }),
  spec({ id: 'phase-lamps', title: 'חיווי פאזות', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'שלוש נורות חיווי.', connectionsDefined: true, choices: [ampsChoice, curveChoice, kaChoice], defaults: { ...baseDefaults, mode: 'indicator', lamps: 'phases', phase: '3', poles: '3', amps: '6' } }),
  spec({ id: 'breaker-status', title: 'חיווי מצב מפסק', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'נורת חיווי ליד המפסק. מגע העזר אינו ממוספר.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'indicator', lamps: 'one' } }),
  spec({ id: 'run-fault', title: 'חיווי פעולה ותקלה', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'שתי נורות, פעולה ותקלה. אין שיוך מגע מאומת.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'indicator', lamps: 'one', indicator: 'yes' } }),
  spec({ id: 'start-stop', title: 'לחצני הפעלה והפסקה', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'הפסקה והפעלה אל סליל.', connectionsDefined: true, choices: rating, defaults: { ...baseDefaults, mode: 'control-buttons', phase: '3', poles: '3' } }),
  spec({ id: 'aux-relay', title: 'ממסר עזר', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'ממסר עזר, עם או בלי מגען.', connectionsDefined: true, choices: [...rating, flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'relay', contactor: 'no' } }),
  spec({ id: 'delay', title: 'ממסר השהיה', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'ממסר השהיה. זמן ההשהיה אינו ערך מאומת.', connectionsDefined: true, choices: [...rating, flag('contactor', 'מגען')], defaults: { ...baseDefaults, mode: 'delay', contactor: 'yes' } }),
  spec({ id: 'hoa', title: 'בורר ידני/אפס/אוטומטי', category: 'פיקוד וחיווי', systems: ['כללי'], description: 'בורר מצב אל סליל.', connectionsDefined: true, choices: [...rating, flag('indicator', 'חיווי')], defaults: { ...baseDefaults, mode: 'relay', selector: 'yes', contactor: 'yes' } }),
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

export function readyCircuits(): readonly ReadyCircuit[] {
  return LIBRARY;
}

export function visibleChoices(spec: ReadyCircuit, values: Readonly<Record<string, string>>): readonly CircuitChoice[] {
  return spec.choices.filter((choice) => !choice.when || choice.when.is.includes(value(spec, values, choice.when.choice)));
}

export function previewReady(spec: ReadyCircuit, values: Readonly<Record<string, string>>): { parts: readonly TemplatePart[]; connectionsDefined: boolean; sourceNote: string; controlSheet: boolean } {
  const built = build(spec, values);
  return { parts: built.parts, connectionsDefined: built.connectionsDefined, sourceNote: built.sourceNote, controlSheet: built.controlSheet };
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
  },
): CommandResult {
  const specItem = LIBRARY.find((item) => item.id === input.templateId);
  if (!specItem) return { ok: false, document, message: 'המעגל לא נמצא' };
  const built = build(specItem, input.values);
  const before = new Set(activeBoard(document).circuits.map((circuit) => circuit.id));
  const placed = applyComposition(document, {
    id: specItem.id,
    title: input.description.trim() || built.title,
    kind: built.kind,
    sourceNote: built.sourceNote,
    disclaimer: input.description.trim() || built.disclaimer,
    parts: built.parts,
    wires: built.wires,
    controlSheet: built.controlSheet,
    cable: input.cable.trim() || null,
    railId: input.railId ?? undefined,
  });
  if (!placed.ok) return placed;
  const circuit = activeBoard(placed.document).circuits.find((item) => !before.has(item.id));
  if (!circuit) return placed;
  let current = placed.document;
  const devices = activeBoard(current).devices.filter((device) => device.circuitId === circuit.id);
  if (input.sectionId) {
    for (const device of devices) {
      const patched = updateDevice(current, device.id, { sectionId: input.sectionId });
      if (!patched.ok) return patched;
      current = patched.document;
    }
  }
  const byRole = new Map(activeBoard(current).devices.filter((device) => device.circuitId === circuit.id).map((device) => [device.rating.description, device.id]));
  const busKind = input.busId && current.sources.some((source) => source.id === input.busId) ? 'source' as const : 'device' as const;
  const controlSupply = byRole.get('מא״ז פיקוד');
  if (controlSupply && input.busId && input.busId !== controlSupply) {
    const linked = addFeedLink(current, { fromId: input.busId, fromKind: busKind, toDeviceId: controlSupply, role: 'power', draft: true, note: POWER_NOTE });
    if (!linked.ok) return linked;
    current = linked.document;
  }
  let previous: { id: string; kind: 'source' | 'device' } | null = input.busId ? { id: input.busId, kind: busKind } : null;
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
      if (!id || id === branchParent) continue;
      const linked = addFeedLink(current, { fromId: branchParent, fromKind: branchKind, toDeviceId: id, role: 'power', draft: true, note: POWER_NOTE });
      if (!linked.ok) return linked;
      current = linked.document;
    }
  }
  if (input.host === 'plate') {
    for (const device of activeBoard(current).devices.filter((item) => item.circuitId === circuit.id)) {
      const moved = setDeviceHost(current, device.id, 'plate');
      if (!moved.ok) return moved;
      current = moved.document;
    }
  }
  return { ok: true, document: current };
}

export function readyModuleCount(parts: readonly TemplatePart[]): number {
  return parts.reduce((sum, item) => sum + composeCatalogItem(item).widthModules, 0);
}
