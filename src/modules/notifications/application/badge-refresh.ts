import type { OrgContext } from '@/shared/auth/context';
import { cancelExecutorWork } from '@/shared/db/client';
import type { CommandCenterInbox, CommandCenterItem } from '@/modules/command-center/domain/types';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import type { NotificationInbox } from '../domain/types';
import {
  BADGE_COLLECT_BUDGET_MS,
  BadgeCollectBudgetError,
  badgeEpochsStillMatch,
  isBadgeCollectAbort,
  badgeFreshness,
  earliestValidUntil,
  permissionFingerprint,
  readableSourceFamilies,
  shellAttentionCount,
  type BadgeFreshness,
} from '../domain/badge-sync';
import { actionableReplacesPersistedNotification, buildMergedNotificationInbox } from './merged-inbox';
import { listNotifications } from './list';
import {
  badgeSyncColumnsReady,
  claimBadgeRefresh,
  extendBadgeRefreshLease,
  setBadgeCollectStatementTimeout,
  readBadgeBoundaries,
  readBadgeSyncRow,
  recordBadgeRefreshFailure,
  releaseBadgeRefresh,
  writeBadgeRefresh,
  epochsForFamilies,
  type ReplacedNotificationKey,
} from '../data/badge-sync.repository';

function replacedKeys(
  persisted: NotificationInbox,
  items: readonly CommandCenterItem[],
): ReplacedNotificationKey[] {
  const keys: ReplacedNotificationKey[] = [];
  for (const item of persisted.items) {
    if (!item.entityId || !item.entityType) continue;
    if (!actionableReplacesPersistedNotification(item, items)) continue;
    keys.push({ type: item.type, entityType: item.entityType, entityId: item.entityId });
  }
  return keys;
}

function recurringCreatedAt(items: readonly CommandCenterItem[]): Date[] {
  const dates: Date[] = [];
  for (const item of items) {
    if (item.sourceType !== 'recurring_task_generated') continue;
    const raw = item.meta?.createdAt;
    if (typeof raw !== 'string') continue;
    const date = new Date(raw);
    if (!Number.isNaN(date.getTime())) dates.push(date);
  }
  return dates;
}

function storedItems(value: readonly CommandCenterItem[]): CommandCenterItem[] {
  return value.filter((item) => item && typeof item.itemKey === 'string' && typeof item.href === 'string');
}

export interface ShellBadgeRead {
  readonly count: number;
  readonly pending: boolean;
  readonly definitive: boolean;
}

function freshnessOf(
  row: NonNullable<Awaited<ReturnType<typeof readBadgeSyncRow>>>,
  context: OrgContext,
  now: Date,
): BadgeFreshness {
  return badgeFreshness({
    validUntil: row.validUntil,
    fingerprint: permissionFingerprint(context.permissions),
    storedFingerprint: row.fingerprint,
    accessScope: row.liveAccessScope,
    storedAccessScope: row.accessScope,
    readableFamilies: readableSourceFamilies(context.permissions),
    storedEpochs: row.epochs,
    watermarks: row.watermarks,
    dirtyFamilies: row.dirtyFamilies,
    nextRetryAt: row.nextRetryAt,
    now,
  });
}

function itemVisibleWithCurrentPermissions(
  context: OrgContext,
  item: CommandCenterItem,
): boolean {
  if (!hasPermission(context, PERMISSIONS.COMMAND_CENTER_READ)) return false;
  const source = item.sourceType;
  if (source.startsWith('payroll_') || source.includes('attendance') || source.includes('timesheet')) {
    return hasPermission(context, PERMISSIONS.WORKFORCE_READ);
  }
  if (source.startsWith('expense_')) return hasPermission(context, PERMISSIONS.EXPENSES_READ);
  if (source.includes('vendor_bill') || source === 'unallocated_vendor_bill') {
    return hasPermission(context, PERMISSIONS.AP_READ);
  }
  if (source === 'overdue_ar' || source.startsWith('billing_')) {
    return hasPermission(context, PERMISSIONS.BILLING_READ);
  }
  return true;
}

function visibleStoredItems(
  context: OrgContext,
  items: readonly CommandCenterItem[],
): CommandCenterItem[] {
  return storedItems(items).filter((item) => itemVisibleWithCurrentPermissions(context, item));
}

async function resolveFreshness(
  row: NonNullable<Awaited<ReturnType<typeof readBadgeSyncRow>>>,
  context: OrgContext,
  now: Date,
): Promise<BadgeFreshness> {
  return freshnessOf(row, context, now);
}

async function readSettledBadge(context: OrgContext, waiting: number): Promise<ShellBadgeRead> {
  const again = await readBadgeSyncRow(context.db, context.organizationId, context.userId);
  if (again) {
    const freshness = await resolveFreshness(again, context, new Date());
    if (freshness === 'fresh' || freshness === 'backoff') {
      return { count: safeCount(again, freshness), pending: false, definitive: true };
    }
  }
  return { count: waiting, pending: true, definitive: false };
}

async function inboxAfterLostClaim(
  context: OrgContext,
  waiting: number,
): Promise<NotificationInbox> {
  const again = await readBadgeSyncRow(context.db, context.organizationId, context.userId);
  if (again) {
    const freshness = await resolveFreshness(again, context, new Date());
    if (freshness === 'fresh' || freshness === 'backoff') {
      const persisted = await listNotifications(context);
      const merged = buildMergedNotificationInbox(persisted, {
        items: visibleStoredItems(context, again.ccItems),
        collectionDegraded: freshness === 'backoff',
      });
      return { ...merged, unreadCount: safeCount(again, freshness) };
    }
  }
  const persisted = await listNotifications(context);
  return { ...persisted, unreadCount: waiting, collectionDegraded: true };
}

function safeCount(
  row: NonNullable<Awaited<ReturnType<typeof readBadgeSyncRow>>> | null,
  freshness: BadgeFreshness,
): number {
  if (!row) return 0;
  return shellAttentionCount({
    freshness,
    persistedVisible: row.persistedVisible,
    persistedRaw: row.persistedRaw,
    ccCount: row.ccCount,
  });
}

export async function readShellBadgeCount(
  context: OrgContext,
  options: { readonly collect?: boolean } = {},
): Promise<ShellBadgeRead | null> {
  if (!(await badgeSyncColumnsReady(context.db))) return null;
  const row = await readBadgeSyncRow(context.db, context.organizationId, context.userId);
  if (!row) {
    return { count: 0, pending: true, definitive: false };
  }
  const readable = readableSourceFamilies(context.permissions);
  const freshness = await resolveFreshness(row, context, new Date());
  const waiting = safeCount(row, freshness);
  const settled = freshness === 'fresh' || freshness === 'backoff';
  if (settled || options.collect === false) {
    return { count: waiting, pending: !settled, definitive: settled };
  }
  // The request already holds the only pool connection it is allowed to use.
  // A second checkout here waits forever when the pool is full.
  const claimed = await claimBadgeRefresh(context.db, context.organizationId, context.userId);
  if (!claimed) return readSettledBadge(context, waiting);
  const refreshed = await refreshClaimedBadge(
    context,
    claimed.generation,
    claimed.epochs,
    readable,
    waiting,
    row.liveAccessScope,
  );
  if (!refreshed?.definitive) return { count: waiting, pending: true, definitive: false };
  return { count: refreshed.count, pending: false, definitive: true };
}

export async function readOrRefreshMergedInbox(context: OrgContext): Promise<NotificationInbox | null> {
  if (!(await badgeSyncColumnsReady(context.db))) return null;
  const row = await readBadgeSyncRow(context.db, context.organizationId, context.userId);
  const readable = readableSourceFamilies(context.permissions);
  const freshness = row ? await resolveFreshness(row, context, new Date()) : 'missing';
  if (row && freshness === 'fresh') {
    const persisted = await listNotifications(context);
    const merged = buildMergedNotificationInbox(persisted, {
      items: visibleStoredItems(context, row.ccItems),
      collectionDegraded: false,
    });
    return {
      ...merged,
      unreadCount: safeCount(row, freshness),
    };
  }
  if (freshness === 'backoff' && row) {
    const persisted = await listNotifications(context);
    const merged = buildMergedNotificationInbox(persisted, {
      items: visibleStoredItems(context, row.ccItems),
      collectionDegraded: true,
    });
    return { ...merged, unreadCount: safeCount(row, freshness), collectionDegraded: true };
  }
  const waiting = safeCount(row, freshness);
  const claimed = await claimBadgeRefresh(context.db, context.organizationId, context.userId);
  if (!claimed) return inboxAfterLostClaim(context, waiting);
  try {
    return (
      await refreshClaimedBadge(
        context,
        claimed.generation,
        claimed.epochs,
        readable,
        waiting,
        row?.liveAccessScope ?? 'selected||',
      )
    )?.inbox ?? null;
  } catch (error) {
    if (!isBadgeCollectAbort(error)) throw error;
    await recordBadgeRefreshFailure(context.db, {
      organizationId: context.organizationId,
      userId: context.userId,
      generation: claimed.generation,
    }).catch(() => undefined);
    if (row) {
      const persisted = await listNotifications(context);
      const merged = buildMergedNotificationInbox(persisted, {
        items: visibleStoredItems(context, row.ccItems),
        collectionDegraded: true,
      });
      return { ...merged, unreadCount: waiting, collectionDegraded: true };
    }
    return null;
  }
}

export async function readOrRefreshCommandCenterInbox(
  context: OrgContext,
): Promise<CommandCenterInbox | null> {
  if (!hasPermission(context, PERMISSIONS.COMMAND_CENTER_READ)) {
    return { items: [], totalActive: 0, hiddenByState: 0, collectionDegraded: false };
  }
  if (!(await badgeSyncColumnsReady(context.db))) return null;
  const row = await readBadgeSyncRow(context.db, context.organizationId, context.userId);
  const freshness = row ? await resolveFreshness(row, context, new Date()) : 'missing';
  if (row && (freshness === 'fresh' || freshness === 'backoff')) {
    const items = visibleStoredItems(context, row.ccItems);
    return {
      items,
      totalActive: items.length,
      hiddenByState: 0,
      collectionDegraded: freshness === 'backoff',
    };
  }
  const merged = await readOrRefreshMergedInbox(context);
  if (!merged) return null;
  const again = await readBadgeSyncRow(context.db, context.organizationId, context.userId);
  const items = visibleStoredItems(context, again?.ccItems ?? []);
  if (items.length === 0 && merged.collectionDegraded && row) {
    const previous = visibleStoredItems(context, row.ccItems);
    return {
      items: previous,
      totalActive: previous.length,
      hiddenByState: 0,
      collectionDegraded: true,
    };
  }
  return {
    items,
    totalActive: items.length,
    hiddenByState: 0,
    collectionDegraded: merged.collectionDegraded === true,
  };
}

function withBadgeCollectBudget<T>(
  work: Promise<T>,
  ms: number,
  db: OrgContext['db'],
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      cancelExecutorWork(db);
      reject(new BadgeCollectBudgetError());
    }, ms);
  });
  void work.catch(() => undefined);
  return Promise.race([work, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function refreshClaimedBadge(
  context: OrgContext,
  generation: number,
  startEpochs: Record<string, number>,
  readable: ReturnType<typeof readableSourceFamilies>,
  previousCount: number,
  startAccessScope: string,
): Promise<{ readonly count: number; readonly inbox: NotificationInbox; readonly definitive: boolean } | null> {
  await setBadgeCollectStatementTimeout(context.db, BADGE_COLLECT_BUDGET_MS);
  try {
    return await withBadgeCollectBudget(
      collectClaimedBadge(context, generation, startEpochs, readable, previousCount, startAccessScope),
      BADGE_COLLECT_BUDGET_MS,
      context.db,
    );
  } finally {
    await setBadgeCollectStatementTimeout(context.db, 0).catch(() => undefined);
  }
}

async function collectClaimedBadge(
  context: OrgContext,
  generation: number,
  startEpochs: Record<string, number>,
  readable: ReturnType<typeof readableSourceFamilies>,
  previousCount: number,
  startAccessScope: string,
): Promise<{ readonly count: number; readonly inbox: NotificationInbox; readonly definitive: boolean } | null> {
  const atClaim = await readBadgeSyncRow(context.db, context.organizationId, context.userId);
  const startWatermarks = atClaim?.watermarks ?? {};
  if (process.env.PF_TAB_PROFILE === '1') {
    try {
      const { appendFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      appendFileSync(
        join(process.cwd(), 'tests/e2e/.badge-trace.jsonl'),
        `${JSON.stringify({ t: Date.now(), kind: 'collect' })}\n`,
      );
    } catch {
      // Local measurement only.
    }
  }
  const persisted = await listNotifications(context);
  const { getActionableInboxIfAllowed } = await import(
    '@/modules/command-center/application/get-actionable-inbox'
  );
  let actionable: Awaited<ReturnType<typeof getActionableInboxIfAllowed>> = null;
  try {
    actionable = await getActionableInboxIfAllowed(context);
  } catch (error) {
    if (isBadgeCollectAbort(error)) throw error;
    actionable = { items: [], totalActive: 0, hiddenByState: 0, collectionDegraded: true };
  }
  if (actionable?.collectionDegraded) {
    await recordBadgeRefreshFailure(context.db, {
      organizationId: context.organizationId,
      userId: context.userId,
      generation,
    }).catch(() => undefined);
    const previousItems = visibleStoredItems(context, atClaim?.ccItems ?? []);
    const merged = buildMergedNotificationInbox(persisted, {
      items: previousItems.length > 0 ? previousItems : (actionable.items ?? []),
      collectionDegraded: true,
    });
    return {
      count: previousCount,
      definitive: false,
      inbox: { ...merged, unreadCount: previousCount, collectionDegraded: true },
    };
  }
  const items = actionable?.items ?? [];
  const keys = replacedKeys(persisted, items);
  const boundaries = await readBadgeBoundaries(context.db, context.organizationId, context.userId);
  const validUntil = earliestValidUntil({
    now: new Date(),
    timeZone: context.organization.timezone,
    expiresAt: boundaries.expiresAt,
    snoozedUntil: boundaries.snoozedUntil,
    recurringCreatedAt: recurringCreatedAt(items),
    collectorBoundaries: [],
  });
  const current = await readBadgeSyncRow(context.db, context.organizationId, context.userId);
  const epochs = epochsForFamilies(current?.watermarks ?? {}, readable);
  const fingerprint = permissionFingerprint(context.permissions);
  const accessMoved = (current?.liveAccessScope ?? startAccessScope) !== startAccessScope;
  const epochsMoved = !badgeEpochsStillMatch(startWatermarks, current?.watermarks ?? {}, readable);
  const merged = buildMergedNotificationInbox(persisted, { items, collectionDegraded: false });
  const count = merged.unreadCount;
  // One extend on this same connection, after collectors return. A timer that
  // opened another connection would deadlock the pool the request is holding.
  const stillOwner = await extendBadgeRefreshLease(
    context.db,
    context.organizationId,
    context.userId,
    generation,
  );
  const wrote =
    stillOwner &&
    !accessMoved &&
    !epochsMoved &&
    (await writeBadgeRefresh(context.db, {
        organizationId: context.organizationId,
        userId: context.userId,
        generation,
        startEpochs,
        ccCount: items.length,
        persistedAtCompute: persisted.unreadCount,
        replacedKeys: keys,
        fingerprint,
        accessScope: current?.liveAccessScope ?? startAccessScope,
        epochs,
        validUntil,
        ccItems: items,
        activeAttentionCount: count,
      }));
  if (!wrote) {
    await releaseBadgeRefresh(context.db, context.organizationId, context.userId, generation);
    return {
      count: previousCount,
      definitive: false,
      inbox: { ...merged, unreadCount: previousCount, collectionDegraded: true },
    };
  }
  return { count, definitive: true, inbox: merged };
}

export function epochsForReadable(
  watermarks: Readonly<Record<string, number>>,
  permissions: ReadonlySet<string>,
): Record<string, number> {
  return epochsForFamilies(watermarks, readableSourceFamilies(permissions));
}
