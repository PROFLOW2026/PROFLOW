/**
 * Standalone aids. They never choose a device, a cable, or a section on the board.
 * Resistivity is a stated calculation value, not a row copied from a purchased standard.
 */

export const AID_STATUS = 'כלי עזר לא מאומת. אינו בוחר ציוד, כבל או חתך בלוח.';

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
