/**
 * One takeoff engine, one profile per discipline.
 * A missing discipline is electrical. Anything else is refused. It is never analyzed as electrical.
 * Communications is described here and stays disabled until a separate enablement after real drawings.
 */

export const TAKEOFF_DISCIPLINES = [
  'electrical',
  'communications',
  'security_elv',
  'fire_detection',
  'fire_suppression',
  'plumbing',
  'hvac',
] as const;

export type TakeoffDiscipline = (typeof TAKEOFF_DISCIPLINES)[number];

export type DisciplineAvailability = 'enabled' | 'disabled';

export type DisciplineProfile = {
  readonly id: TakeoffDiscipline;
  readonly labelHe: string;
  readonly availability: DisciplineAvailability;
  /** Electrical layer exclusions are not applied to another discipline. */
  readonly layerPolicy: 'electrical' | 'open';
  readonly measurements: readonly ('count' | 'length')[];
  readonly identityAttrs: readonly string[];
  readonly assembliesEnabled: boolean;
  readonly catalogPrefix: string;
};

const ELECTRICAL: DisciplineProfile = {
  id: 'electrical',
  labelHe: 'חשמל',
  availability: 'enabled',
  layerPolicy: 'electrical',
  measurements: ['count', 'length'],
  identityAttrs: [],
  assembliesEnabled: false,
  catalogPrefix: '',
};

const COMMUNICATIONS: DisciplineProfile = {
  id: 'communications',
  labelHe: 'תקשורת ומתח נמוך',
  availability: 'enabled',
  layerPolicy: 'open',
  measurements: ['count', 'length'],
  identityAttrs: [],
  assembliesEnabled: false,
  catalogPrefix: 'comm.',
};

const CLOSED: DisciplineProfile = {
  id: 'security_elv',
  labelHe: 'מערכות ביטחון',
  availability: 'disabled',
  layerPolicy: 'open',
  measurements: ['count'],
  identityAttrs: [],
  assembliesEnabled: false,
  catalogPrefix: 'security.',
};

export const DISCIPLINE_PROFILES: Readonly<Record<TakeoffDiscipline, DisciplineProfile>> = {
  electrical: ELECTRICAL,
  communications: COMMUNICATIONS,
  security_elv: { ...CLOSED, availability: 'enabled' },
  fire_detection: { ...CLOSED, id: 'fire_detection', labelHe: 'גילוי אש', catalogPrefix: 'fire.', availability: 'enabled' },
  fire_suppression: { ...CLOSED, id: 'fire_suppression', labelHe: 'כיבוי אש', catalogPrefix: 'sprinkler.', availability: 'enabled', measurements: ['count', 'length'], identityAttrs: ['diameter'] },
  plumbing: { ...CLOSED, id: 'plumbing', labelHe: 'אינסטלציה', catalogPrefix: 'plumbing.', availability: 'enabled', measurements: ['count', 'length'], identityAttrs: ['diameter'] },
  hvac: { ...CLOSED, id: 'hvac', labelHe: 'מיזוג אוויר', catalogPrefix: 'hvac.', availability: 'enabled', measurements: ['count', 'length'], identityAttrs: ['diameter'] },
};

export type DisciplineDecision =
  | { readonly ok: true; readonly discipline: TakeoffDiscipline; readonly profile: DisciplineProfile }
  | { readonly ok: false; readonly code: 'discipline_unknown' | 'discipline_not_enabled' | 'worker_discipline_unsupported' };

export function isTakeoffDiscipline(value: string): value is TakeoffDiscipline {
  return (TAKEOFF_DISCIPLINES as readonly string[]).includes(value);
}

/** Absent means an older client. That is the only path that stays electrical. */
export function resolveDiscipline(value: string | null | undefined): DisciplineDecision {
  if (value == null || value.trim() === '') {
    return { ok: true, discipline: 'electrical', profile: ELECTRICAL };
  }
  if (!isTakeoffDiscipline(value)) return { ok: false, code: 'discipline_unknown' };
  const profile = DISCIPLINE_PROFILES[value];
  if (profile.availability !== 'enabled') return { ok: false, code: 'discipline_not_enabled' };
  return { ok: true, discipline: value, profile };
}

/**
 * An old worker ignores an unknown field and would run electrical rules.
 * Non-electrical work is refused here, before a job is posted.
 */
export function workerAllowsDiscipline(input: {
  readonly requested: string | null | undefined;
  readonly capabilities: readonly string[] | null;
}): DisciplineDecision {
  const decision = resolveDiscipline(input.requested);
  if (!decision.ok || decision.discipline === 'electrical') return decision;
  const caps = input.capabilities ?? [];
  if (!caps.includes(decision.discipline) && !caps.includes(`discipline:${decision.discipline}`)) {
    return { ok: false, code: 'worker_discipline_unsupported' };
  }
  return decision;
}

export function disciplineLabel(value: string | null | undefined): string {
  if (value && isTakeoffDiscipline(value)) return DISCIPLINE_PROFILES[value].labelHe;
  return ELECTRICAL.labelHe;
}

/** Electrical keeps the parent type key. Another discipline never inherits it. */
export function libraryTypeForDiscipline(
  entry: { readonly typeKey: string | null; readonly meanings?: readonly { readonly discipline: string; readonly typeKey: string }[] },
  discipline: TakeoffDiscipline,
): string | null {
  if (discipline === 'electrical') return entry.typeKey;
  return entry.meanings?.find((row) => row.discipline === discipline)?.typeKey ?? null;
}
