import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { currencyCode, moneyAmount, primaryId, timestamps } from './_shared';
import { organizations } from './tenancy';
import { profiles } from './identity';
import { projects } from './projects';
import { generalCostMonths } from './true-cost';

export const projectActivityPeriods = pgTable(
  'project_activity_periods',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').notNull(),
    cycleNumber: integer('cycle_number').notNull(),
    startedOn: date('started_on', { mode: 'string' }),
    executionCompletedOn: date('execution_completed_on', { mode: 'string' }),
    handedOverOn: date('handed_over_on', { mode: 'string' }),
    missingEndDate: boolean('missing_end_date').notNull().default(false),
    reason: text('reason'),
    notes: text('notes'),
    createdByUserId: uuid('created_by_user_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('project_activity_periods_id_org_uq').on(table.id, table.organizationId),
    uniqueIndex('project_activity_periods_project_cycle_uq').on(
      table.organizationId,
      table.projectId,
      table.cycleNumber,
    ),
    index('project_activity_periods_project_idx').on(table.organizationId, table.projectId),
    foreignKey({
      name: 'project_activity_periods_project_org_fk',
      columns: [table.projectId, table.organizationId],
      foreignColumns: [projects.id, projects.organizationId],
    }).onDelete('cascade'),
    check('project_activity_periods_cycle_positive', sql`${table.cycleNumber} >= 1`),
  ],
);

export const projectHoldPeriods = pgTable(
  'project_hold_periods',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').notNull(),
    startedOn: date('started_on', { mode: 'string' }).notNull(),
    endedOn: date('ended_on', { mode: 'string' }),
    reason: text('reason'),
    createdByUserId: uuid('created_by_user_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('project_hold_periods_id_org_uq').on(table.id, table.organizationId),
    index('project_hold_periods_project_idx').on(table.organizationId, table.projectId),
    foreignKey({
      name: 'project_hold_periods_project_org_fk',
      columns: [table.projectId, table.organizationId],
      foreignColumns: [projects.id, projects.organizationId],
    }).onDelete('cascade'),
  ],
);

export const projectFinancialClose = pgTable(
  'project_financial_close',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').notNull(),
    closedOn: date('closed_on', { mode: 'string' }).notNull(),
    closedByUserId: uuid('closed_by_user_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    notes: text('notes'),
    snapshot: jsonb('snapshot').notNull().default({}),
    clearedAt: timestamp('cleared_at', { withTimezone: true, mode: 'date' }),
    clearedByUserId: uuid('cleared_by_user_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('project_financial_close_id_org_uq').on(table.id, table.organizationId),
    uniqueIndex('project_financial_close_active_project_uq')
      .on(table.organizationId, table.projectId)
      .where(sql`${table.clearedAt} is null`),
    foreignKey({
      name: 'project_financial_close_project_org_fk',
      columns: [table.projectId, table.organizationId],
      foreignColumns: [projects.id, projects.organizationId],
    }).onDelete('cascade'),
  ],
);

export const managementSnapshots = pgTable(
  'management_snapshots',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(),
    periodKey: text('period_key').notNull(),
    version: integer('version').notNull().default(1),
    isOriginal: boolean('is_original').notNull().default(true),
    reconstructed: boolean('reconstructed').notNull().default(false),
    capturedAt: timestamp('captured_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
    capturedByUserId: uuid('captured_by_user_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    payload: jsonb('payload').notNull().default({}),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('management_snapshots_id_org_uq').on(table.id, table.organizationId),
    uniqueIndex('management_snapshots_org_kind_period_version_uq').on(
      table.organizationId,
      table.kind,
      table.periodKey,
      table.version,
    ),
    index('management_snapshots_org_kind_idx').on(table.organizationId, table.kind, table.periodKey),
    check(
      'management_snapshots_kind_known',
      sql`${table.kind} IN ('year_summary', 'project_close', 'month_close')`,
    ),
  ],
);

export const generalCostAllocationRevisions = pgTable(
  'general_cost_allocation_revisions',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    yearMonth: text('year_month').notNull(),
    currency: currencyCode().notNull(),
    sourceGeneralCostMonthId: uuid('source_general_cost_month_id').notNull(),
    revisionNumber: integer('revision_number').notNull(),
    reason: text('reason').notNull(),
    createdByUserId: uuid('created_by_user_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    poolAmount: moneyAmount('pool_amount').notNull(),
    allocatedAmount: moneyAmount('allocated_amount').notNull(),
    unallocatableAmount: moneyAmount('unallocatable_amount').notNull(),
    triggerEntityType: text('trigger_entity_type'),
    triggerEntityId: uuid('trigger_entity_id'),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('general_cost_allocation_revisions_id_org_uq').on(table.id, table.organizationId),
    uniqueIndex('general_cost_allocation_revisions_source_rev_uq').on(
      table.organizationId,
      table.sourceGeneralCostMonthId,
      table.revisionNumber,
    ),
    foreignKey({
      name: 'general_cost_allocation_revisions_source_fk',
      columns: [table.sourceGeneralCostMonthId, table.organizationId],
      foreignColumns: [generalCostMonths.id, generalCostMonths.organizationId],
    }).onDelete('restrict'),
  ],
);

export const generalCostAllocationRevisionLines = pgTable(
  'general_cost_allocation_revision_lines',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    revisionId: uuid('revision_id').notNull(),
    projectId: uuid('project_id').notNull(),
    basisAmount: moneyAmount('basis_amount').notNull(),
    sharePercent: moneyAmount('share_percent').notNull(),
    allocatedAmount: moneyAmount('allocated_amount').notNull(),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('general_cost_allocation_revision_lines_id_org_uq').on(table.id, table.organizationId),
    foreignKey({
      name: 'general_cost_allocation_revision_lines_revision_fk',
      columns: [table.revisionId, table.organizationId],
      foreignColumns: [
        generalCostAllocationRevisions.id,
        generalCostAllocationRevisions.organizationId,
      ],
    }).onDelete('cascade'),
  ],
);

export const organizationCalendarDays = pgTable(
  'organization_calendar_days',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    calendarDate: date('calendar_date', { mode: 'string' }).notNull(),
    kind: text('kind').notNull(),
    name: text('name').notNull(),
    createdByUserId: uuid('created_by_user_id').references(() => profiles.id, {
      onDelete: 'set null',
    }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('organization_calendar_days_id_org_uq').on(table.id, table.organizationId),
    uniqueIndex('organization_calendar_days_org_date_uq').on(
      table.organizationId,
      table.calendarDate,
    ),
    check(
      'organization_calendar_days_kind_known',
      sql`${table.kind} IN ('holiday', 'non_working', 'working_override')`,
    ),
  ],
);
