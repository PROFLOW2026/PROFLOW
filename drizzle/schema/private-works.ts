import { sql } from 'drizzle-orm';
import { check, date, index, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { archivedAt, createdAt, currencyCode, moneyAmount, primaryId, quantityAmount, timestamps } from './_shared';
import { profiles } from './identity';
import { projects } from './projects';
import { organizations } from './tenancy';
import { employees, timeEntries } from './workforce';

/**
 * Private work inside an existing project.
 * Extra income. Not a contract, not a change order, not a sub-project.
 * Attendance and expenses stay on the parent project.
 */
export const privateWorks = pgTable(
  'private_works',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** Customer name or a label such as "דירה 12". Contact details are optional. */
    label: text('label').notNull(),
    phone: text('phone'),
    email: text('email'),
    locationNote: text('location_note'),
    description: text('description'),
    notes: text('notes'),
    status: text('status').notNull().default('open'),
    currency: currencyCode().notNull(),
    vatMode: text('vat_mode').notNull().default('exclusive'),
    createdByUserId: uuid('created_by_user_id').references(() => profiles.id, { onDelete: 'set null' }),
    archivedAt: archivedAt(),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('private_works_id_organization_id_uq').on(table.id, table.organizationId),
    index('private_works_project_idx').on(table.organizationId, table.projectId),
    check('private_works_label_present', sql`char_length(btrim(${table.label})) > 0`),
    check(
      'private_works_status_known',
      sql`${table.status} IN ('open', 'in_progress', 'done', 'cancelled')`,
    ),
    check(
      'private_works_vat_mode_known',
      sql`${table.vatMode} IN ('exclusive', 'inclusive', 'zero')`,
    ),
  ],
);

/** Agreed NET journal. Done stays in the sum. Cancelled work is excluded by the reader, not by deleting rows. */
export const privateWorkValueEvents = pgTable(
  'private_work_value_events',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    privateWorkId: uuid('private_work_id')
      .notNull()
      .references(() => privateWorks.id, { onDelete: 'cascade' }),
    eventKind: text('event_kind').notNull(),
    amountNet: moneyAmount('amount_net').notNull(),
    currency: currencyCode().notNull(),
    effectiveDate: date('effective_date', { mode: 'string' }).notNull(),
    reason: text('reason'),
    createdByUserId: uuid('created_by_user_id').references(() => profiles.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (table) => [
    index('private_work_value_events_work_idx').on(table.privateWorkId),
    check(
      'private_work_value_events_kind_known',
      sql`${table.eventKind} IN ('original', 'adjustment')`,
    ),
    check('private_work_value_events_nonzero', sql`${table.amountNet} <> 0`),
  ],
);

/**
 * Analytical link to an existing project time entry.
 * Does not change the time entry, attendance, or labor Actual.
 */
export const privateWorkLaborLinks = pgTable(
  'private_work_labor_links',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    privateWorkId: uuid('private_work_id')
      .notNull()
      .references(() => privateWorks.id, { onDelete: 'cascade' }),
    timeEntryId: uuid('time_entry_id')
      .notNull()
      .references(() => timeEntries.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    hours: quantityAmount('hours').notNull(),
    createdByUserId: uuid('created_by_user_id').references(() => profiles.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('private_work_labor_links_work_entry_uq').on(table.privateWorkId, table.timeEntryId),
    index('private_work_labor_links_entry_idx').on(table.timeEntryId),
    check('private_work_labor_links_hours_positive', sql`${table.hours} > 0`),
  ],
);

/**
 * Analytical link to an existing project expense or recognized AP bill.
 * Does not change Actual. Source updates are never blocked by this row.
 */
export const privateWorkCostLinks = pgTable(
  'private_work_cost_links',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    privateWorkId: uuid('private_work_id')
      .notNull()
      .references(() => privateWorks.id, { onDelete: 'cascade' }),
    sourceKind: text('source_kind').notNull(),
    sourceId: uuid('source_id').notNull(),
    amountNet: moneyAmount('amount_net').notNull(),
    currency: currencyCode().notNull(),
    createdByUserId: uuid('created_by_user_id').references(() => profiles.id, { onDelete: 'set null' }),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('private_work_cost_links_work_source_uq').on(
      table.privateWorkId,
      table.sourceKind,
      table.sourceId,
    ),
    index('private_work_cost_links_source_idx').on(table.sourceKind, table.sourceId),
    check(
      'private_work_cost_links_kind_known',
      sql`${table.sourceKind} IN ('expense', 'ap_bill')`,
    ),
    check('private_work_cost_links_amount_positive', sql`${table.amountNet} > 0`),
  ],
);

/**
 * One browser save. The key identifies the action, not the amount or the date.
 * Replay returns the first result. A different key is a different payment.
 */
export const privateWorkOperations = pgTable(
  'private_work_operations',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    operationKey: uuid('operation_key').notNull(),
    kind: text('kind').notNull(),
    privateWorkId: uuid('private_work_id'),
    billingRecordId: uuid('billing_record_id'),
    paymentId: uuid('payment_id'),
    createdAt: createdAt(),
  },
  (table) => [
    uniqueIndex('private_work_operations_key_uq').on(table.organizationId, table.operationKey),
    index('private_work_operations_work_idx').on(table.privateWorkId),
    check(
      'private_work_operations_kind_known',
      sql`${table.kind} IN ('receipt', 'bill', 'collect', 'credit', 'create', 'adjust')`,
    ),
  ],
);
