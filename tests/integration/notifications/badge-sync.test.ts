import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { emitNotification } from '@/modules/notifications';
import { readShellAttentionFigures } from '@/modules/notifications/data/attention-badge-snapshot.repository';
import { buildDedupeKey } from '@/modules/notifications/domain/dedupe';
import { badgeEpochsStillMatch } from '@/modules/notifications/domain/badge-sync';
import {
  claimBadgeRefresh,
  extendBadgeRefreshLease,
  readBadgeSyncRow,
  recordBadgeRefreshFailure,
  writeBadgeRefresh,
} from '@/modules/notifications/data/badge-sync.repository';
import { noteNotificationSourceFamily } from '@/modules/notifications/application/badge-watermark';
import { resolveOrgContext } from '@/modules/tenancy';
import { createTestDatabase, type TestDatabase } from '../../setup/database';
import { createTestUser, createTwoTenantScenario } from '../../setup/fixtures';

const ENTITY = '018f1234-5678-7abc-8def-aaaaaaaaaaa1';

describe('notification badge sync on an isolated database', () => {
  let database: TestDatabase;

  beforeAll(async () => {
    database = await createTestDatabase();
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    await database.reset();
  });

  it('counts live notifications and ignores a stale merged total', async () => {
    const { orgA, userA } = await createTwoTenantScenario(database);
    await database.asUser(userA.id, async (tx) => {
      await tx.execute(sql`
        insert into notification_attention_badge_snapshots (
          organization_id, user_id, active_attention_count, updated_at
        ) values (
          ${orgA.organization.id}::uuid, ${userA.id}::uuid, 3, now()
        )
      `);
    });
    const stale = await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    expect(stale?.persistedVisible).toBe(0);
    expect(stale?.ccCount).toBe(0);
    expect(stale?.validUntil).toBeNull();

    await database.asUser(userA.id, async (tx) => {
      const context = await resolveOrgContext(tx, {
        userId: userA.id,
        organizationId: orgA.organization.id,
        locale: 'en',
      });
      await emitNotification(context, {
        recipientUserId: userA.id,
        type: 'billing_overdue',
        title: 'Overdue',
        body: 'Outstanding.',
        dedupeKey: buildDedupeKey('billing_overdue', ENTITY),
        severity: 'urgent',
        entityType: 'billing_record',
        entityId: ENTITY,
        deepLink: `/billing/${ENTITY}`,
      });
    });
    const added = await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    expect(added?.persistedVisible).toBe(1);

    await database.asService((db) =>
      db.execute(sql`
        update notifications
        set expires_at = now() - interval '1 minute'
        where recipient_user_id = ${userA.id}::uuid
      `),
    );
    const expired = await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    expect(expired?.persistedVisible).toBe(0);
  });

  it('claims one refresh, rejects a late generation, and keeps cc_count after a partial failure', async () => {
    const { orgA, userA } = await createTwoTenantScenario(database);
    const first = await database.asUser(userA.id, (tx) =>
      claimBadgeRefresh(tx, orgA.organization.id, userA.id),
    );
    expect(first?.generation).toBe(0);
    const second = await database.asUser(userA.id, (tx) =>
      claimBadgeRefresh(tx, orgA.organization.id, userA.id),
    );
    expect(second).toBeNull();

    const live = await database.asUser(userA.id, async (tx) => {
      await tx.execute(sql`set local role service_role`);
      const result = await tx.execute(sql`
        select
          app.notification_badge_live_fingerprint(${orgA.organization.id}::uuid, ${userA.id}::uuid) as fingerprint,
          app.notification_badge_live_access_scope(${orgA.organization.id}::uuid, ${userA.id}::uuid) as access_scope
      `);
      const rows = Array.isArray(result)
        ? (result as { fingerprint: string; access_scope: string }[])
        : ((result as { rows?: { fingerprint: string; access_scope: string }[] }).rows ?? []);
      return rows[0];
    });
    const wrote = await database.asUser(userA.id, (tx) =>
      writeBadgeRefresh(tx, {
        organizationId: orgA.organization.id,
        userId: userA.id,
        generation: 99,
        startEpochs: {},
        ccCount: 4,
        persistedAtCompute: 0,
        replacedKeys: [],
        fingerprint: live?.fingerprint ?? '',
        accessScope: live?.access_scope ?? '',
        epochs: { finance_ar: 0 },
        validUntil: new Date('2026-12-08T00:00:00.000Z'),
        ccItems: [],
        activeAttentionCount: 4,
      }),
    );
    expect(wrote).toBe(false);

    const stored = await database.asUser(userA.id, (tx) =>
      writeBadgeRefresh(tx, {
        organizationId: orgA.organization.id,
        userId: userA.id,
        generation: 0,
        startEpochs: {},
        ccCount: 2,
        persistedAtCompute: 0,
        replacedKeys: [],
        fingerprint: live?.fingerprint ?? '',
        accessScope: live?.access_scope ?? '',
        epochs: {},
        validUntil: new Date(Date.now() + 60 * 60 * 1000),
        ccItems: [],
        activeAttentionCount: 2,
      }),
    );
    expect(stored).toBe(true);

    await database.asUser(userA.id, async (tx) => {
      await tx.execute(sql`set local role service_role`);
      await tx.execute(sql`
        update public.notification_attention_badge_snapshots
        set valid_until = now() - interval '1 minute'
        where organization_id = ${orgA.organization.id}::uuid
          and user_id = ${userA.id}::uuid
      `);
    });
    await database.asUser(userA.id, (tx) =>
      claimBadgeRefresh(tx, orgA.organization.id, userA.id),
    );
    await database.asUser(userA.id, async (tx) => {
      const row = await readBadgeSyncRow(tx, orgA.organization.id, userA.id);
      await recordBadgeRefreshFailure(tx, {
        organizationId: orgA.organization.id,
        userId: userA.id,
        generation: row?.generation ?? 0,
      });
    });
    const afterFailure = await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    expect(afterFailure?.ccCount).toBe(2);
    expect(afterFailure?.nextRetryAt).not.toBeNull();
  });

  it('bumps only the family of the business write and does not cross organizations', async () => {
    const { orgA, orgB, userA } = await createTwoTenantScenario(database);
    const worker = await createTestUser(database, 'limited-badge@example.test');
    await database.asUser(userA.id, (tx) =>
      noteNotificationSourceFamily(tx, orgA.organization.id, 'finance_ar'),
    );
    const ownerRow = await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    expect(ownerRow?.watermarks.finance_ar).toBe(1);
    expect(ownerRow?.watermarks.attendance ?? 0).toBe(0);
    const otherOrg = await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgB.organization.id, userA.id),
    );
    expect(otherOrg?.watermarks.finance_ar ?? 0).toBe(0);

    await expect(
      database.asUser(worker.id, (tx) =>
        noteNotificationSourceFamily(tx, orgA.organization.id, 'finance_ar'),
      ),
    ).resolves.toBeUndefined();
    const unchanged = await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    expect(unchanged?.watermarks.finance_ar).toBe(1);
  });

  it('reads a fresh badge in one query after the column probe', async () => {
    const { orgA, userA } = await createTwoTenantScenario(database);
    await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    const started = performance.now();
    const empty = await database.asUserCountingQueries(userA.id, async () => undefined);
    const measured = await database.asUserCountingQueries(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    const elapsed = performance.now() - started;
    expect(measured.queryCount - empty.queryCount).toBe(1);
    expect(measured.result?.persistedVisible).toBe(0);
    expect(measured.result?.persistedRaw).toBe(0);
    expect(elapsed).toBeLessThan(2_000);
    const oldEmpty = await database.asUserCountingQueries(userA.id, async () => undefined);
    const oldMeasured = await database.asUserCountingQueries(userA.id, (tx) =>
      readShellAttentionFigures(tx, orgA.organization.id, userA.id),
    );
    console.info(
      `[badge-measure] fresh-read queries=${measured.queryCount - empty.queryCount} ms=${Math.round(elapsed)} old-queries=${oldMeasured.queryCount - oldEmpty.queryCount}`,
    );
  });

  it('keeps persisted rows when replacement keys are stale and expires a lease', async () => {
    const { orgA, userA } = await createTwoTenantScenario(database);
    await database.asUser(userA.id, async (tx) => {
      const context = await resolveOrgContext(tx, {
        userId: userA.id,
        organizationId: orgA.organization.id,
        locale: 'en',
      });
      await emitNotification(context, {
        recipientUserId: userA.id,
        type: 'billing_overdue',
        title: 'Overdue',
        body: 'Outstanding.',
        dedupeKey: buildDedupeKey('billing_overdue', ENTITY),
        severity: 'urgent',
        entityType: 'billing_record',
        entityId: ENTITY,
        deepLink: `/billing/${ENTITY}`,
      });
    });
    await database.asService(async (db) => {
      await db.execute(sql`
        insert into notification_attention_badge_snapshots (
          organization_id, user_id, active_attention_count, updated_at, replaced_keys, cc_count
        ) values (
          ${orgA.organization.id}::uuid,
          ${userA.id}::uuid,
          3,
          now(),
          ${JSON.stringify([{ type: 'billing_overdue', entityType: 'billing_record', entityId: ENTITY }])}::jsonb,
          4
        )
      `);
    });
    const hidden = await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    expect(hidden?.persistedVisible).toBe(0);
    expect(hidden?.persistedRaw).toBe(1);
    expect(hidden?.validUntil).toBeNull();

    const first = await database.asUser(userA.id, (tx) =>
      claimBadgeRefresh(tx, orgA.organization.id, userA.id),
    );
    expect(first).not.toBeNull();
    await database.asService((db) =>
      db.execute(sql`
        update notification_attention_badge_snapshots
        set refresh_until = now() - interval '1 second'
        where organization_id = ${orgA.organization.id}::uuid
          and user_id = ${userA.id}::uuid
      `),
    );
    const afterExpiry = await database.asUser(userA.id, (tx) =>
      claimBadgeRefresh(tx, orgA.organization.id, userA.id),
    );
    expect(afterExpiry).not.toBeNull();
    const extended = await database.asUser(userA.id, (tx) =>
      extendBadgeRefreshLease(tx, orgA.organization.id, userA.id, afterExpiry?.generation ?? 0),
    );
    expect(extended).toBe(true);
    const blocked = await database.asUser(userA.id, (tx) =>
      claimBadgeRefresh(tx, orgA.organization.id, userA.id),
    );
    expect(blocked).toBeNull();

    await database.asUser(userA.id, (tx) =>
      noteNotificationSourceFamily(tx, orgA.organization.id, 'finance_ar'),
    );
    const during = await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    const epochsStillMatch = badgeEpochsStillMatch({}, during?.watermarks ?? {}, ['finance_ar']);
    expect(epochsStillMatch).toBe(false);
    const late = epochsStillMatch
      ? await database.asUser(userA.id, (tx) =>
          writeBadgeRefresh(tx, {
            organizationId: orgA.organization.id,
            userId: userA.id,
            generation: afterExpiry?.generation ?? 0,
            startEpochs: {},
            ccCount: 9,
            persistedAtCompute: 1,
            replacedKeys: [],
            fingerprint: 'billing.read',
            accessScope: during?.liveAccessScope ?? '',
            epochs: {},
            validUntil: new Date(Date.now() + 60_000),
            ccItems: [],
            activeAttentionCount: 9,
          }),
        )
      : false;
    expect(late).toBe(false);
    const kept = await database.asUser(userA.id, (tx) =>
      readBadgeSyncRow(tx, orgA.organization.id, userA.id),
    );
    expect(kept?.ccCount).toBe(4);
    expect(kept?.persistedRaw).toBe(1);
  });
});
