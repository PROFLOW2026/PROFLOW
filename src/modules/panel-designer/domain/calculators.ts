/**
 * Standalone aids. They never choose a device, a cable, or a section on the board.
 * Resistivity is a stated calculation value, not a row copied from a purchased standard.
 */

export const AID_STATUS = 'כלי עזר לא מאומת. אינו בוחר ציוד, כבל או חתך בלוח.';

export const CALCULATOR_NOTES = {
  voltage: {
    units: 'זרם באמפר, אורך במטר, חתך בממ״ר, מתח בוולט, מפל בוולט ובאחוז',
    formula: 'ΔU = k · I · L · (R·cosφ + X·sinφ). k הוא 2 בחד־פאזי ושורש 3 בתלת־פאזי.',
    source: 'נוסחת מפל התנגדותי־היגבי. התנגדות הנחושת היא ערך חישוב, לא שורה שהועתקה מתקן.',
    limit: 'אין טבלת זרם מתמיד. IEC 60364-5-52 ו־ת״י 60364 לא נרכשו, ולכן אין בחירת כבל.',
  },
  sections: {
    units: 'חתך בממ״ר, מפל בוולט, צפיפות באמפר לממ״ר',
    formula: 'אותה נוסחת מפל, לכל חתך ברשימה הקבועה.',
    source: 'הרשימה היא חתכים נפוצים להשוואה. היא אינה טבלת תקן.',
    limit: 'אין שורה נבחרת ואין כתיבה ללוח.',
  },
  loads: {
    units: 'עומס באמפר, סכום באמפר, פאזה באמפר',
    formula: 'סכום העומסים שהוקלדו. עומס תלת־פאזי מתחלק שווה בין הפאזות.',
    source: 'חשבון סכום. אין מקדם ביקוש מהתקן.',
    limit: 'הסכום לא בוחר מפסק ולא כבל.',
  },
  phases: {
    units: 'עומס פאזה באמפר, סטייה באחוז מהממוצע',
    formula: 'הסטייה המרבית מהממוצע חלקי הממוצע.',
    source: 'חשבון איזון. אין גבול אחוזים מאושר.',
    limit: 'אין העברת עומס אוטומטית בין פאזות.',
  },
  conduit: {
    units: 'שטח בממ״ר, יחס מילוי כמספר',
    formula: 'סכום שטחי המוליכים חלקי שטח הצינור.',
    source: 'יחס שטחים. אין אחוז מילוי מאושר.',
    limit: 'היחס אינו אישור שהצינור מתאים.',
  },
  spd: {
    units: 'אין יחידת בחירה. הפלט הוא הצהרה שלא נבחר מגן.',
    formula: 'אין נוסחת בחירה בקוד.',
    source: 'IEC 61643 לא נרכש, ולכן אין סוג, Up או In.',
    limit: 'המחשבון לא בוחר מגן מתח יתר ולא רוכש אותו.',
  },
} as const;

export const STANDARD_GAPS = [
  {
    id: 'iec-60364-5-52',
    title: 'IEC 60364-5-52',
    need: 'מפל מתח וזרם מתמיד של מוליכים',
    purchase: 'נמכר אצל IEC. המחיר לא נבדק, ולא בוצעה רכישה.',
  },
  {
    id: 'si-60364',
    title: 'ת״י 60364',
    need: 'כללי ההתקנה בישראל',
    purchase: 'נמכר במכון התקנים. המחיר לא נבדק, ולא בוצעה רכישה.',
  },
] as const;

export interface AidResult {
  readonly verified: false;
  readonly status: typeof AID_STATUS;
  readonly value: string | null;
  readonly assumptions: readonly string[];
}

const RHO_20 = 0.01724;
const ALPHA = 0.00393;

function fail(assumptions: readonly string[]): AidResult {
  return { verified: false, status: AID_STATUS, value: null, assumptions };
}

function finite(value: number): boolean {
  return Number.isFinite(value);
}

/** Resistive drop with an optional reactance term. The section is an input, never a result. */
export function voltageDrop(input: {
  system: 'single' | 'three';
  currentA: number;
  lengthM: number;
  sectionMm2: number;
  voltageV: number;
  powerFactor: number;
  reactanceOhmPerKm: number;
  temperatureC: number;
}): AidResult {
  const assumptions = [
    AID_STATUS,
    'החתך הוקלד. המחשבון לא מציע חתך.',
    `התנגדות נחושת ${RHO_20} אוהם למ״מ רבוע למטר ב־20 מעלות, עם מקדם ${ALPHA} למעלה. זה ערך חישוב, לא טבלה מהתקן.`,
    'רכיב ההיגב נכנס רק אם הוקלד. בלי היגב החשבון הוא התנגדותי.',
    STANDARD_GAPS[0].purchase,
  ];
  const { currentA, lengthM, sectionMm2, voltageV, powerFactor, reactanceOhmPerKm, temperatureC } = input;
  if (![currentA, lengthM, sectionMm2, voltageV, powerFactor, reactanceOhmPerKm, temperatureC].every(finite)) return fail(assumptions);
  if (currentA < 0 || lengthM < 0 || sectionMm2 <= 0 || voltageV <= 0) return fail(assumptions);
  if (powerFactor < 0 || powerFactor > 1) return fail(assumptions);
  const sine = Math.sqrt(Math.max(0, 1 - powerFactor * powerFactor));
  const rho = RHO_20 * (1 + ALPHA * (temperatureC - 20));
  const resistance = rho / sectionMm2;
  const reactance = reactanceOhmPerKm / 1000;
  const factor = input.system === 'three' ? Math.sqrt(3) : 2;
  const drop = factor * currentA * lengthM * (resistance * powerFactor + reactance * sine);
  const percent = (drop / voltageV) * 100;
  return {
    verified: false,
    status: AID_STATUS,
    value: `${drop.toFixed(2)} וולט, ${percent.toFixed(2)} אחוז`,
    assumptions,
  };
}

/** Area ratio only. No fill limit is treated as compliance. */
export function conduitFill(input: { conduitAreaMm2: number; conductorAreasMm2: readonly number[] }): AidResult {
  const assumptions = [
    AID_STATUS,
    'היחס הוא סכום השטחים שהוקלדו חלקי שטח הצינור. אין אחוז מילוי מאושר במערכת.',
  ];
  if (!finite(input.conduitAreaMm2) || input.conduitAreaMm2 <= 0) return fail(assumptions);
  if (input.conductorAreasMm2.some((area) => !finite(area) || area < 0)) return fail(assumptions);
  const used = input.conductorAreasMm2.reduce((sum, area) => sum + area, 0);
  const percent = (used / input.conduitAreaMm2) * 100;
  return {
    verified: false,
    status: AID_STATUS,
    value: `${percent.toFixed(1)} אחוז מהשטח שהוקלד`,
    assumptions,
  };
}

export function phaseBalance(loadsA: readonly [number, number, number]): AidResult {
  const assumptions = [AID_STATUS, 'הסטייה היא המרחק מהממוצע. אין כלל איזון מאושר במערכת.'];
  if (loadsA.some((load) => !finite(load) || load < 0)) return fail(assumptions);
  const average = (loadsA[0] + loadsA[1] + loadsA[2]) / 3;
  if (average === 0) return { verified: false, status: AID_STATUS, value: 'אין עומס', assumptions };
  const deviation = Math.max(...loadsA.map((load) => Math.abs(load - average))) / average * 100;
  return {
    verified: false,
    status: AID_STATUS,
    value: `סטייה של ${deviation.toFixed(1)} אחוז מהממוצע`,
    assumptions,
  };
}

export const COMPARE_SECTIONS_MM2 = [1.5, 2.5, 4, 6, 10, 16, 25, 35] as const;

export interface CableRow {
  readonly sectionMm2: number;
  readonly drop: string | null;
  readonly ampsPerMm2: string;
}

/** A comparison table. No row is selected and nothing is written back to the board. */
export function cableComparison(input: {
  system: 'single' | 'three';
  currentA: number;
  lengthM: number;
  voltageV: number;
  powerFactor: number;
  reactanceOhmPerKm: number;
  temperatureC: number;
}): { readonly verified: false; readonly status: typeof AID_STATUS; readonly rows: readonly CableRow[]; readonly assumptions: readonly string[] } {
  const assumptions = [
    AID_STATUS,
    'הטבלה משווה חתכים קבועים לזרם ולאורך שהוקלדו. אין שורה נבחרת, ואין כתיבה ללוח.',
    'צפיפות הזרם היא חשבון בלבד. אין גבול מאושר מהתקן.',
  ];
  const rows = COMPARE_SECTIONS_MM2.map((sectionMm2) => {
    const drop = voltageDrop({ ...input, sectionMm2 });
    const density = input.currentA > 0 && sectionMm2 > 0 ? input.currentA / sectionMm2 : 0;
    return {
      sectionMm2,
      drop: drop.value,
      ampsPerMm2: density.toFixed(2),
    };
  });
  return { verified: false, status: AID_STATUS, rows, assumptions };
}

export function loadTotal(loads: readonly { name: string; amps: number; phase: 'a' | 'b' | 'c' | 'three' }[]): AidResult {
  const assumptions = [AID_STATUS, 'הסכום הוא של העומסים שהוקלדו. הוא לא בוחר מפסק ולא כבל.'];
  if (loads.some((load) => !finite(load.amps) || load.amps < 0)) return fail(assumptions);
  const sum = loads.reduce((total, load) => total + load.amps, 0);
  const phases: Record<'a' | 'b' | 'c', number> = { a: 0, b: 0, c: 0 };
  for (const load of loads) {
    if (load.phase === 'three') {
      phases.a += load.amps / 3;
      phases.b += load.amps / 3;
      phases.c += load.amps / 3;
    } else phases[load.phase] += load.amps;
  }
  return {
    verified: false,
    status: AID_STATUS,
    value: `סכום ${sum.toFixed(1)} אמפר. פאזות ${phases.a.toFixed(1)} / ${phases.b.toFixed(1)} / ${phases.c.toFixed(1)}`,
    assumptions,
  };
}

export function spdAid(): AidResult {
  return {
    verified: false,
    status: AID_STATUS,
    value: 'לא נבחר מגן ברק',
    assumptions: [
      AID_STATUS,
      'בחירת מגן ברק דורשת את IEC 61643 ואת נתוני הרשת. המערכת לא בוחרת סוג.',
      'המחיר של התקן לא נבדק, ולא בוצעה רכישה.',
    ],
  };
}
