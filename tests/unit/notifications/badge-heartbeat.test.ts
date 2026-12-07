import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OrgContext } from '@/shared/auth/context';
import type { DbExecutor } from '@/shared/db/types';
import { PERMISSIONS } from '@/shared/permissions/catalog';

const extendBadgeRefreshLease = vi.hoisted(() => vi.fn());
const inboxWaiters = vi.hoisted(
  () => [] as { resolve: (value: unknown) => void; reject: (error: unknown) => void }[],
);

vi.mock('@/modules/notifications/data/badge-sync.repository', () => ({
  badgeSyncColumnsReady: vi.fn(async () => true),
  readBadgeSyncRow: vi.fn(async () => ({
    persistedVisible: 0,
    persistedRaw: 0,
    ccCount: 0,
    validUntil: null,
    fingerprint: '',
    accessScope: 'selected||',
    liveAccessScope: 'selected||',
    epochs: {},
    watermarks: {},
    dirtyFamilies: [],
    nextRetryAt: null,
    generation: 1,
    ccItems: [],
    refreshUntil: null,
  })),
  claimBadgeRefresh: vi.fn(async () => ({ generation: 1, epochs: {} })),
  extendBadgeRefreshLease,
  writeBadgeRefresh: vi.fn(async () => true),
  recordBadgeRefreshFailure: vi.fn(async () => undefined),
  releaseBadgeRefresh: vi.fn(async () => undefined),
  setBadgeCollectStatementTimeout: vi.fn(async () => undefined),
  readBadgeBoundaries: vi.fn(async () => ({ expiresAt: [], snoozedUntil: [] })),
  epochsForFamilies: () => ({}),
}));

vi.mock('@/modules/notifications/application/list', () => ({
  listNotifications: vi.fn(async () => ({ items: [], unreadCount: 0 })),
}));

vi.mock('@/modules/command-center/application/get-actionable-inbox', () => ({
  getActionableInboxIfAllowed: () =>
    new Promise((resolve, reject) => {
      inboxWaiters.push({ resolve, reject });
    }),
}));

import { claimBadgeRefresh, extendBadgeRefreshLease as extendLease } from '@/modules/notifications/data/badge-sync.repository';
import { readOrRefreshMergedInbox } from '@/modules/notifications/application/badge-refresh';

function context(): OrgContext {
  return {
    userId: 'user-1',
    organizationId: 'org-1',
    membershipId: 'mem-1',
    organization: {
      id: 'org-1',
      name: 'Org',
      baseCurrency: 'ILS',
      timezone: 'Asia/Jerusalem',
      countryCode: 'IL',
      defaultLocale: 'he',
    },
    permissions: new Set([PERMISSIONS.NOTIFICATIONS_READ]),
    roleKeys: ['office'],
    db: {} as DbExecutor,
    locale: 'he',
  };
}

async function untilCollector(): Promise<(typeof inboxWaiters)[number]> {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    const waiter = inboxWaiters[0];
    if (waiter) return waiter;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('collector did not start');
}

describe('badge lease on the request connection', () => {
  afterEach(() => {
    extendBadgeRefreshLease.mockReset();
    inboxWaiters.length = 0;
  });

  it('extends once after collectors return, on the request connection', async () => {
    extendBadgeRefreshLease.mockResolvedValue(true);
    const current = context();
    const pending = readOrRefreshMergedInbox(current);
    const waiter = await untilCollector();
    expect(extendBadgeRefreshLease).not.toHaveBeenCalled();
    expect(claimBadgeRefresh).toHaveBeenCalledWith(current.db, current.organizationId, current.userId);
    waiter.resolve({ items: [], totalActive: 0, hiddenByState: 0, collectionDegraded: false });
    await pending;
    expect(extendLease).toHaveBeenCalledTimes(1);
    expect(extendLease).toHaveBeenCalledWith(current.db, current.organizationId, current.userId, 1);
  });

  it('does not extend when collection fails', async () => {
    extendBadgeRefreshLease.mockResolvedValue(true);
    const pending = readOrRefreshMergedInbox(context());
    const waiter = await untilCollector();
    waiter.reject(new Error('collector failed'));
    await pending;
    expect(extendBadgeRefreshLease).not.toHaveBeenCalled();
  });
});
