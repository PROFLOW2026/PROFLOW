import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { profiles } from './identity';
import { organizations } from './tenancy';

/**
 * Last merged bell count (persisted unread + Command Center attention items).
 * Updated only when a full merge was already computed — never by shell render alone.
 */
export const notificationAttentionBadgeSnapshots = pgTable(
  'notification_attention_badge_snapshots',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => profiles.id, { onDelete: 'cascade' }),
    activeAttentionCount: integer('active_attention_count').notNull(),
    ccCount: integer('cc_count').notNull().default(0),
    persistedAtCompute: integer('persisted_at_compute').notNull().default(0),
    replacedKeys: jsonb('replaced_keys').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    ccItems: jsonb('cc_items').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
    permissionFingerprint: text('permission_fingerprint').notNull().default(''),
    accessScope: text('access_scope').notNull().default(''),
    familyEpochs: jsonb('family_epochs').$type<Record<string, number>>().notNull().default(sql`'{}'::jsonb`),
    generation: bigint('generation', { mode: 'number' }).notNull().default(0),
    validUntil: timestamp('valid_until', { withTimezone: true, mode: 'date' }),
    refreshOwner: uuid('refresh_owner'),
    refreshUntil: timestamp('refresh_until', { withTimezone: true, mode: 'date' }),
    lastErrorAt: timestamp('last_error_at', { withTimezone: true, mode: 'date' }),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true, mode: 'date' }),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.userId] }),
    index('notification_attention_badge_snapshots_user_idx').on(table.userId),
    check(
      'notification_attention_badge_snapshots_count_nonneg',
      sql`${table.activeAttentionCount} >= 0`,
    ),
    check('notification_attention_badge_snapshots_cc_count_nonneg', sql`${table.ccCount} >= 0`),
    check(
      'notification_attention_badge_snapshots_failures_nonneg',
      sql`${table.consecutiveFailures} >= 0`,
    ),
  ],
);

/** Bell items. No grant to authenticated; only the security-definer read function returns them. */
export const notificationBadgeStoredItems = pgTable(
  'notification_badge_stored_items',
  {
    organizationId: uuid('organization_id').notNull(),
    userId: uuid('user_id').notNull(),
    ccItems: jsonb('cc_items').$type<unknown[]>().notNull().default(sql`'[]'::jsonb`),
  },
  (table) => [primaryKey({ columns: [table.organizationId, table.userId] })],
);

export const notificationBadgeSourceWatermarks = pgTable(
  'notification_badge_source_watermarks',
  {
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    sourceFamily: text('source_family').notNull(),
    epoch: bigint('epoch', { mode: 'number' }).notNull().default(0),
    updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    dirtyAt: timestamp('dirty_at', { withTimezone: true, mode: 'date' }),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.sourceFamily] }),
    index('notification_badge_source_watermarks_dirty_idx')
      .on(table.dirtyAt)
      .where(sql`${table.dirtyAt} IS NOT NULL`),
    check('notification_badge_source_watermarks_epoch_nonneg', sql`${table.epoch} >= 0`),
  ],
);
