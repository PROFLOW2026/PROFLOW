/**
 * Badge freshness, count, and poll timing. No database and no collectors.
 * The shell uses the stored valid_until. It does not recompute these boundaries.
 */

export const BADGE_REFRESH_MS = 90_000;
/** Whole collect transaction, not one SQL statement. A stuck collect is cancelled and the connection returns. */
export const BADGE_COLLECT_BUDGET_MS = 20_000;

export class BadgeCollectBudgetError extends Error {
  constructor() {
    super('badge-collect-budget');
    this.name = 'BadgeCollectBudgetError';
  }
}

function nestedErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== 'object') return undefined;
  const code = (error as { code?: unknown }).code;
  if (typeof code === 'string') return code;
  return nestedErrorCode((error as { cause?: unknown }).cause);
}

/** The collect transaction ended, or the local time budget cancelled it. */
export function isBadgeCollectAbort(error: unknown): boolean {
  if (error instanceof BadgeCollectBudgetError) return true;
  const code = nestedErrorCode(error);
  if (
    code === '57014' ||
    code === '55P03' ||
    code === '25P04' ||
    code === 'CONNECTION_CLOSED' ||
    code === 'CONNECTION_ENDED' ||
    code === 'CONNECTION_DESTROYED'
  ) {
    return true;
  }
  const message = error instanceof Error ? error.message : '';
  return (
    message.includes('CONNECTION_CLOSED') ||
    message.includes('CONNECTION_ENDED') ||
    message.includes('statement timeout') ||
    message.includes('transaction timeout')
  );
}
export const BADGE_LEASE_MS = 20_000;
export const BADGE_RETRY_START_MS = 30_000;
export const BADGE_RETRY_CAP_MS = 15 * 60_000;

export const NOTIFICATION_SOURCE_FAMILIES = [
  'finance_ar',
  'finance_ap',
  'attendance',
  'expenses',
  'payroll',
  'projects_budget',
  'approvals',
  'planning',
  'compliance',
  'maintenance',
  'boq',
  'ocr',
  'field',
  'closeout',
  'automations',
  'communications',
  'storage',
  'statutory',
  'tasks',
  'dg',
  'item_state',
] as const;

export type NotificationSourceFamily = (typeof NOTIFICATION_SOURCE_FAMILIES)[number];

const FAMILY_READ_PERMISSIONS: Record<NotificationSourceFamily, readonly string[]> = {
  finance_ar: ['billing.read'],
  finance_ap: ['ap.read'],
  attendance: ['attendance.read', 'attendance.self', 'workforce.read'],
  expenses: ['expenses.read'],
  payroll: ['workforce.read', 'workforce.cost.read'],
  projects_budget: ['project_financials.read'],
  approvals: ['approvals.read'],
  planning: ['planning.read'],
  compliance: ['compliance.read'],
  maintenance: ['projects.read'],
  boq: ['boq.read'],
  ocr: ['documents.read'],
  field: ['safety.read'],
  closeout: ['projects.read'],
  automations: ['projects.read'],
  communications: ['projects.read'],
  storage: ['documents.read'],
  statutory: ['documents.read'],
  tasks: ['tasks.read'],
  dg: ['projects.read'],
  item_state: ['command_center.read'],
};

export function isNotificationSourceFamily(value: string): value is NotificationSourceFamily {
  return (NOTIFICATION_SOURCE_FAMILIES as readonly string[]).includes(value);
}

export function readableSourceFamilies(permissions: ReadonlySet<string>): NotificationSourceFamily[] {
  return NOTIFICATION_SOURCE_FAMILIES.filter((family) =>
    FAMILY_READ_PERMISSIONS[family].some((permission) => permissions.has(permission)),
  );
}

export function permissionFingerprint(permissions: Iterable<string>): string {
  return [...new Set(permissions)].sort().join('\n');
}

export function attentionCountFromParts(input: {
  readonly persistedVisible: number;
  readonly ccCount: number;
}): number {
  return Math.max(0, input.persistedVisible) + Math.max(0, input.ccCount);
}

/** Fresh and backoff use the last successful merge. Anything else counts persisted rows only. */
export function badgeEpochsStillMatch(
  start: Readonly<Record<string, number>>,
  current: Readonly<Record<string, number>>,
  readable: readonly string[],
): boolean {
  return readable.every((family) => (start[family] ?? 0) === (current[family] ?? 0));
}

export function shellAttentionCount(input: {
  readonly freshness: BadgeFreshness;
  readonly persistedVisible: number;
  readonly persistedRaw: number;
  readonly ccCount: number;
}): number {
  if (input.freshness === 'fresh' || input.freshness === 'backoff') {
    return attentionCountFromParts({
      persistedVisible: input.persistedVisible,
      ccCount: input.ccCount,
    });
  }
  return Math.max(0, input.persistedRaw);
}

export function nextRetryDelayMs(consecutiveFailures: number): number {
  const steps = Math.max(1, Math.floor(consecutiveFailures));
  const delay = BADGE_RETRY_START_MS * 2 ** (steps - 1);
  return Math.min(delay, BADGE_RETRY_CAP_MS);
}

export type BadgeFreshness = 'missing' | 'fresh' | 'stale' | 'backoff';

export function badgeFreshness(input: {
  readonly validUntil: Date | null;
  readonly fingerprint: string;
  readonly storedFingerprint: string;
  readonly readableFamilies: readonly string[];
  readonly storedEpochs: Readonly<Record<string, number>>;
  readonly watermarks: Readonly<Record<string, number>>;
  readonly dirtyFamilies: readonly string[];
  readonly nextRetryAt: Date | null;
  readonly now: Date;
  readonly accessScope?: string;
  readonly storedAccessScope?: string;
}): BadgeFreshness {
  const fingerprintMoved = input.fingerprint !== input.storedFingerprint;
  const accessMoved = (input.accessScope ?? '') !== (input.storedAccessScope ?? '');
  if (fingerprintMoved || accessMoved) return 'stale';
  const dirty = input.dirtyFamilies.some((family) => input.readableFamilies.includes(family));
  const epochsMoved = input.readableFamilies.some(
    (family) => (input.watermarks[family] ?? 0) !== (input.storedEpochs[family] ?? 0),
  );
  const stillValid = input.validUntil !== null && input.now.getTime() < input.validUntil.getTime();
  if (stillValid && !dirty && !epochsMoved) return 'fresh';
  // A failed collect does not store the new epochs. Those stale epochs must not
  // start another collect while next_retry_at is still in the future.
  if (input.nextRetryAt && input.now.getTime() < input.nextRetryAt.getTime()) return 'backoff';
  if (!input.validUntil) return 'missing';
  if (dirty || epochsMoved || input.now.getTime() >= input.validUntil.getTime()) return 'stale';
  return 'fresh';
}

export function nextZonedMidnight(timeZone: string, now: Date): Date {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [year, month, day] = today.split('-').map(Number) as [number, number, number];
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return zonedMidnightUtc(timeZone, next.getUTCFullYear(), next.getUTCMonth() + 1, next.getUTCDate());
}

function zoneOffsetMs(timeZone: string, instant: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const read = (type: string) => Number(parts.find((part) => part.type === type)?.value ?? '0');
  const asUtc = Date.UTC(read('year'), read('month') - 1, read('day'), read('hour'), read('minute'), read('second'));
  return asUtc - instant.getTime();
}

function zonedMidnightUtc(timeZone: string, year: number, month: number, day: number): Date {
  const guess = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  const corrected = new Date(guess.getTime() - zoneOffsetMs(timeZone, guess));
  return new Date(guess.getTime() - zoneOffsetMs(timeZone, corrected));
}

export function earliestValidUntil(input: {
  readonly now: Date;
  readonly timeZone: string;
  readonly expiresAt: readonly Date[];
  readonly snoozedUntil: readonly Date[];
  readonly recurringCreatedAt: readonly Date[];
  readonly collectorBoundaries: readonly Date[];
}): Date {
  const candidates = [
    nextZonedMidnight(input.timeZone, input.now),
    ...input.expiresAt,
    ...input.snoozedUntil,
    ...input.recurringCreatedAt.map((created) => new Date(created.getTime() + 24 * 60 * 60 * 1000)),
    ...input.collectorBoundaries,
  ].filter((value) => value.getTime() > input.now.getTime());
  candidates.sort((left, right) => left.getTime() - right.getTime());
  return candidates[0] ?? nextZonedMidnight(input.timeZone, input.now);
}

export function profileWriteNeeded(
  existing: { readonly email: string } | null,
  email: string,
): boolean {
  return !existing || existing.email !== email;
}

export function badgeChannelName(organizationId: string, userId: string): string {
  return `pf-badge:${organizationId}:${userId}`;
}

export function nextBadgePollDelay(lastPollAt: number, now: number, interval = BADGE_REFRESH_MS): number {
  const elapsed = now - lastPollAt;
  if (elapsed >= interval) return 0;
  return interval - elapsed;
}

export function badgeScopesMatch(
  left: { readonly organizationId: string; readonly userId: string },
  right: { readonly organizationId: string; readonly userId: string },
): boolean {
  return left.organizationId === right.organizationId && left.userId === right.userId;
}
