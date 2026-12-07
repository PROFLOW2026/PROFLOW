import { sql } from 'drizzle-orm';
import { asServiceRoleWrite } from '@/shared/db/service-role-write';
import type { DbExecutor } from '@/shared/db/types';
import type { CommandCenterItem } from '@/modules/command-center/domain/types';
import { isNotificationSourceFamily, type NotificationSourceFamily } from '../domain/badge-sync';

type TransactionCapableDb = DbExecutor & {
  transaction: <T>(fn: (tx: DbExecutor) => Promise<T>) => Promise<T>;
};

function asTransactionCapable(db: DbExecutor): TransactionCapableDb {
  return db as TransactionCapableDb;
}

function asBool(value: unknown): boolean {
  return value === true || value === 't' || value === 'true' || value === 1;
}

function sqlRows<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  if (result && typeof result === 'object' && Array.isArray((result as { rows?: unknown }).rows)) {
    return (result as { rows: T[] }).rows;
  }
  return [];
}

let syncColumnsReady: boolean | null = null;

/** Positive result is cached. A missing column is rechecked so 0223 applies without a restart. */
export async function badgeSyncColumnsReady(db: DbExecutor): Promise<boolean> {
  if (syncColumnsReady === true) return true;
  const rows = sqlRows<{ ready: boolean }>(
    await db.execute(sql`
      select exists (
        select 1
        from information_schema.columns
        where table_schema = 'public'
          and table_name = 'notification_attention_badge_snapshots'
          and column_name = 'valid_until'
      ) as ready
    `),
  );
  const ready = rows[0]?.ready === true;
  if (ready) syncColumnsReady = true;
  return ready;
}

export interface ReplacedNotificationKey {
  readonly type: string;
  readonly entityType: string;
  readonly entityId: string;
}

export interface BadgeSyncRow {
  readonly persistedVisible: number;
  readonly persistedRaw: number;
  readonly ccCount: number;
  readonly validUntil: Date | null;
  readonly fingerprint: string;
  readonly accessScope: string;
  readonly liveAccessScope: string;
  readonly epochs: Record<string, number>;
  readonly watermarks: Record<string, number>;
  readonly dirtyFamilies: string[];
  readonly nextRetryAt: Date | null;
  readonly generation: number;
  readonly ccItems: CommandCenterItem[];
  readonly refreshUntil: Date | null;
}

function asRecord(value: unknown): Record<string, number> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const record: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) record[key] = parsed;
  }
  return record;
}

function asStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

function asDate(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function readBadgeSyncRow(
  db: DbExecutor,
  organizationId: string,
  userId: string,
): Promise<BadgeSyncRow | null> {
  const rows = sqlRows<{
    persisted_visible: number | null;
    persisted_raw: number | null;
    cc_count: number | null;
    valid_until: Date | string | null;
    fingerprint: string | null;
    access_scope: string | null;
    live_access_scope: string | null;
    epochs: unknown;
    watermarks: unknown;
    dirty_families: unknown;
    next_retry_at: Date | string | null;
    generation: number | string | null;
    cc_items: unknown;
    refresh_until: Date | string | null;
  }>(
    await db.execute(sql`
      select
        (
          select count(*)::int
          from notifications n
          where n.organization_id = ${organizationId}::uuid
            and n.recipient_user_id = ${userId}::uuid
            and n.read_at is null
            and n.dismissed_at is null
            and n.resolved_at is null
            and (n.expires_at is null or n.expires_at > now())
            and not exists (
              select 1
              from jsonb_array_elements(coalesce(snap.replaced_keys, '[]'::jsonb)) replaced
              where replaced->>'type' = n.type
                and replaced->>'entityType' = n.entity_type
                and replaced->>'entityId' = n.entity_id::text
            )
        ) as persisted_visible,
        (
          select count(*)::int
          from notifications n
          where n.organization_id = ${organizationId}::uuid
            and n.recipient_user_id = ${userId}::uuid
            and n.read_at is null
            and n.dismissed_at is null
            and n.resolved_at is null
            and (n.expires_at is null or n.expires_at > now())
        ) as persisted_raw,
        coalesce(snap.cc_count, 0) as cc_count,
        snap.valid_until,
        coalesce(snap.permission_fingerprint, '') as fingerprint,
        coalesce(snap.access_scope, '') as access_scope,
        (
          select
            coalesce((
              select s.value->>'mode'
              from organization_settings s
              where s.organization_id = ${organizationId}::uuid
                and s.key = 'project_access_mode'
            ), 'selected')
            || '|' ||
            coalesce((
              select string_agg(g.project_id::text || ':' || g.access_level, ',' order by g.project_id)
              from project_access_grants g
              where g.organization_id = ${organizationId}::uuid
                and g.user_id = ${userId}::uuid
            ), '')
            || '|' ||
            coalesce((
              select string_agg(pm.project_id::text || ':' || pmc.capability, ',' order by pm.project_id, pmc.capability)
              from project_members pm
              join project_member_capabilities pmc
                on pmc.member_id = pm.id
               and pmc.organization_id = pm.organization_id
              where pm.organization_id = ${organizationId}::uuid
                and pm.user_id = ${userId}::uuid
                and pm.status = 'active'
            ), '')
        ) as live_access_scope,
        coalesce(snap.family_epochs, '{}'::jsonb) as epochs,
        (
          select coalesce(jsonb_object_agg(w.source_family, w.epoch), '{}'::jsonb)
          from notification_badge_source_watermarks w
          where w.organization_id = ${organizationId}::uuid
        ) as watermarks,
        (
          select coalesce(jsonb_agg(w.source_family), '[]'::jsonb)
          from notification_badge_source_watermarks w
          where w.organization_id = ${organizationId}::uuid
            and w.dirty_at is not null
        ) as dirty_families,
        snap.next_retry_at,
        coalesce(snap.generation, 0) as generation,
        app.notification_badge_visible_cc_items(${organizationId}::uuid, ${userId}::uuid) as cc_items,
        snap.refresh_until
      from (select 1) anchor
      left join notification_attention_badge_snapshots snap
        on snap.organization_id = ${organizationId}::uuid
       and snap.user_id = ${userId}::uuid
    `),
  );
  const row = rows[0];
  if (!row) return null;
  const ccItems = Array.isArray(row.cc_items) ? (row.cc_items as CommandCenterItem[]) : [];
  return {
    persistedVisible: Number(row.persisted_visible ?? 0),
    persistedRaw: Number(row.persisted_raw ?? 0),
    ccCount: Number(row.cc_count ?? 0),
    validUntil: asDate(row.valid_until),
    fingerprint: row.fingerprint ?? '',
    accessScope: row.access_scope ?? '',
    liveAccessScope: row.live_access_scope ?? 'selected||',
    epochs: asRecord(row.epochs),
    watermarks: asRecord(row.watermarks),
    dirtyFamilies: asStringList(row.dirty_families),
    nextRetryAt: asDate(row.next_retry_at),
    generation: Number(row.generation ?? 0),
    ccItems,
    refreshUntil: asDate(row.refresh_until),
  };
}

export interface BadgeClaim {
  readonly generation: number;
  readonly epochs: Record<string, number>;
}

export async function claimBadgeRefresh(
  db: DbExecutor,
  organizationId: string,
  userId: string,
): Promise<BadgeClaim | null> {
  const claimed = await asServiceRoleWrite(db, async () =>
    sqlRows<{ generation: number | string; family_epochs: unknown }>(
      await db.execute(sql`
        select generation, family_epochs
        from app.claim_notification_badge_refresh(${organizationId}::uuid, ${userId}::uuid)
      `),
    ),
  );
  if (!claimed[0]) return null;
  return { generation: Number(claimed[0].generation ?? 0), epochs: asRecord(claimed[0].family_epochs) };
}

/** Keeps the 20s lease while this run still owns the row. A stolen lease returns false. */
export async function extendBadgeRefreshLease(
  db: DbExecutor,
  organizationId: string,
  userId: string,
  generation: number,
): Promise<boolean> {
  const rows = await asServiceRoleWrite(db, async () =>
    sqlRows<{ ok: boolean }>(
      await db.execute(sql`
        select app.extend_notification_badge_lease(
          ${organizationId}::uuid,
          ${userId}::uuid,
          ${generation}
        ) as ok
      `),
    ),
  );
  return asBool(rows[0]?.ok);
}

export async function writeBadgeRefresh(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly userId: string;
    readonly generation: number;
    readonly startEpochs: Record<string, number>;
    readonly ccCount: number;
    readonly persistedAtCompute: number;
    readonly replacedKeys: readonly ReplacedNotificationKey[];
    readonly fingerprint: string;
    readonly accessScope?: string;
    readonly epochs: Record<string, number>;
    readonly validUntil: Date;
    readonly ccItems: readonly CommandCenterItem[];
    readonly activeAttentionCount: number;
  },
): Promise<boolean> {
  const rows = await asServiceRoleWrite(db, async () =>
    sqlRows<{ ok: boolean }>(
      await db.execute(sql`
      select app.write_notification_badge_refresh(
        ${input.organizationId}::uuid,
        ${input.userId}::uuid,
        ${input.generation},
        ${JSON.stringify(input.startEpochs)}::jsonb,
        ${input.ccCount},
        ${input.persistedAtCompute},
        ${JSON.stringify(input.replacedKeys)}::jsonb,
        ${input.fingerprint},
        ${input.accessScope ?? ''},
        ${JSON.stringify(input.epochs)}::jsonb,
        ${input.validUntil.toISOString()}::timestamptz,
        ${JSON.stringify(input.ccItems)}::jsonb,
        ${input.activeAttentionCount}
      ) as ok
    `),
    ),
  );
  return asBool(rows[0]?.ok);
}

/**
 * Local to this request transaction. Passing 0 restores the session default.
 * statement_timeout caps one SQL statement. transaction_timeout caps the whole
 * transaction, so later statements cannot extend the collect. Neither changes
 * the database-wide settings.
 */
export async function setBadgeCollectStatementTimeout(db: DbExecutor, ms: number): Promise<void> {
  const timeout = String(ms);
  await db.execute(sql`select set_config('statement_timeout', ${timeout}, true)`);
  await db.execute(sql`
    select set_config('transaction_timeout', ${timeout}, true)
    where exists (
      select 1 from pg_catalog.pg_settings where name = 'transaction_timeout'
    )
  `);
}

/** Backoff after the collect transaction rolled back and no lease remains. */
export async function deferBadgeCollect(
  db: DbExecutor,
  organizationId: string,
  userId: string,
): Promise<void> {
  await asServiceRoleWrite(db, () =>
    db.execute(sql`
      select app.defer_notification_badge_collect(
        ${organizationId}::uuid,
        ${userId}::uuid
      )
    `),
  );
}

export async function recordBadgeRefreshFailure(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly userId: string;
    readonly generation: number;
  },
): Promise<void> {
  await asServiceRoleWrite(db, () =>
    db.execute(sql`
      select app.fail_notification_badge_refresh(
        ${input.organizationId}::uuid,
        ${input.userId}::uuid,
        ${input.generation}
      )
    `),
  );
}

export async function releaseBadgeRefresh(
  db: DbExecutor,
  organizationId: string,
  userId: string,
  generation: number,
): Promise<void> {
  await asServiceRoleWrite(db, () =>
    db.execute(sql`
      select app.release_notification_badge_lease(
        ${organizationId}::uuid,
        ${userId}::uuid,
        ${generation}
      )
    `),
  );
}

export async function readBadgeBoundaries(
  db: DbExecutor,
  organizationId: string,
  userId: string,
): Promise<{ expiresAt: Date[]; snoozedUntil: Date[] }> {
  const expiry = sqlRows<{ expires_at: Date | string | null }>(
    await db.execute(sql`
      select min(n.expires_at) as expires_at
      from notifications n
      where n.organization_id = ${organizationId}::uuid
        and n.recipient_user_id = ${userId}::uuid
        and n.read_at is null
        and n.dismissed_at is null
        and n.resolved_at is null
        and n.expires_at is not null
        and n.expires_at > now()
    `),
  );
  const snooze = sqlRows<{ snoozed_until: Date | string | null }>(
    await db.execute(sql`
      select min(snoozed_until) as snoozed_until
      from command_center_item_states
      where organization_id = ${organizationId}::uuid
        and state = 'snoozed'
        and snoozed_until > now()
    `),
  );
  const expiresAt = asDate(expiry[0]?.expires_at);
  const snoozedUntil = asDate(snooze[0]?.snoozed_until);
  return {
    expiresAt: expiresAt ? [expiresAt] : [],
    snoozedUntil: snoozedUntil ? [snoozedUntil] : [],
  };
}

export async function bumpNotificationWatermark(
  db: DbExecutor,
  organizationId: string,
  family: NotificationSourceFamily,
): Promise<void> {
  await asTransactionCapable(db).transaction(async (tx) => {
    await tx.execute(
      sql`select app.bump_notification_badge_watermark_auto(${organizationId}::uuid, ${family})`,
    );
  });
}

export async function markNotificationWatermarkDirty(
  db: DbExecutor,
  organizationId: string,
  family: NotificationSourceFamily,
): Promise<void> {
  await asTransactionCapable(db).transaction(async (tx) => {
    await tx.execute(
      sql`select app.mark_notification_badge_watermark_dirty(${organizationId}::uuid, ${family})`,
    );
  });
}

export function epochsForFamilies(
  watermarks: Readonly<Record<string, number>>,
  families: readonly NotificationSourceFamily[],
): Record<string, number> {
  const epochs: Record<string, number> = {};
  for (const family of families) {
    if (!isNotificationSourceFamily(family)) continue;
    epochs[family] = watermarks[family] ?? 0;
  }
  return epochs;
}
