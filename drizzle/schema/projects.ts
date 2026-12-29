import { relations, sql } from 'drizzle-orm';
import {
  boolean,
  char,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { archivedAt, moneyAmount, percentAmount, primaryId, timestamps } from './_shared';
import { organizationBrandProfiles } from './branding';
import { projectStatusEnum } from './enums';
import { clientContacts, clients } from './clients';
import { organizations } from './tenancy';

/**
 * Projects and their internal structure (docs 03, 16 §4, 39 §2).
 *
 *   Project → WorkPackage (mandatory, ≥1, auto-created) → Phase (optional)
 *
 * The work package is a structural invariant, not a user obligation: every
 * project gets a default package automatically and the UI hides the concept
 * entirely until a second package exists.
 */

/** The organization's catalog of services/disciplines it offers. */
export const organizationDomains = pgTable(
  'organization_domains',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    name: text('name').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: archivedAt(),
    ...timestamps(),
  },
  (table) => [uniqueIndex('organization_domains_org_key_uq').on(table.organizationId, table.key)],
);

export const projects = pgTable(
  'projects',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** The only field required at creation time (doc 39 §5). */
    name: text('name').notNull(),
    status: projectStatusEnum('status').notNull().default('active'),
    /**
     * `project` = large/normal project UX; `job` = short/daily work UX;
     * `work_order` = service/dispatch UX. Same financial entity — mode changes
     * UX/required fields, not the engine.
     */
    workKind: text('work_kind').notNull().default('project'),
    /**
     * Optional experience profile overlay (tabs/defaults). NULL = derive at
     * runtime from work kind + org business profile. Not a second project engine.
     */
    experienceProfile: text('experience_profile'),
    /** Human tracking number (PRJ-00001). Distinct from UUID identity. Never rewritten. */
    documentNumber: text('document_number'),
    /**
     * Revenue pricing mode. Jobs: `fixed` | `open`. Classic projects: null
     * (treated as fixed once a managed contract exists).
     */
    pricingMode: text('pricing_mode'),
    clientId: uuid('client_id').references(() => clients.id, { onDelete: 'set null' }),
    /**
     * Optional project-specific practical contact (reuses client_contacts).
     * Does NOT mutate the client-wide primary contact role. DB enforces
     * same-org + contact.client_id = project.client_id via 0021 trigger.
     */
    primaryContactId: uuid('primary_contact_id').references(() => clientContacts.id, {
      onDelete: 'set null',
    }),
    /** Falls back to the organization base currency when null. */
    currency: char('currency', { length: 3 }),
    description: text('description'),
    /** Free-text site location; no geocoding in V1. */
    location: text('location'),
    /** e.g. main contractor, subcontractor, consultant — informational. */
    projectRole: text('project_role'),
    deliveryMode: text('delivery_mode'),
    startDate: date('start_date'),
    targetEndDate: date('target_end_date'),
    actualEndDate: date('actual_end_date'),
    executionCompletedOn: date('execution_completed_on'),
    handedOverOn: date('handed_over_on'),
    /** Optional 0–100 progress; unused scheduling must stay null (doc 22). */
    progressPercent: percentAmount('progress_percent'),
    progressStatus: text('progress_status'),
    /**
     * manual = show progressPercent. tasks = derive from contributing tasks.
     * Never erase progressPercent when switching.
     */
    progressSource: text('progress_source').notNull().default('manual'),
    /**
     * Uncovenanted expected remaining cost (ETC) in project currency.
     * Used by forecast final cost; never folds open PO commitments (those are on committed_costs).
     */
    expectedRemainingCostAmount: moneyAmount('expected_remaining_cost_amount'),
    notes: text('notes'),
    /** Optional brand profile override for project documents (0062). */
    brandProfileId: uuid('brand_profile_id'),
    /** Project cover image metadata (0191 / U12). Nullable until Gate B apply. */
    coverImageKey: text('cover_image_key'),
    coverImageContentType: text('cover_image_content_type'),
    coverImageWidth: integer('cover_image_width'),
    coverImageHeight: integer('cover_image_height'),
    coverImageUpdatedAt: timestamp('cover_image_updated_at', {
      withTimezone: true,
      mode: 'date',
    }),
    coverImageUpdatedByUserId: uuid('cover_image_updated_by_user_id'),
    archivedAt: archivedAt(),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('projects_id_organization_id_uq').on(table.id, table.organizationId),
    index('projects_org_idx').on(table.organizationId),
    index('projects_org_status_idx').on(table.organizationId, table.status),
    index('projects_client_idx').on(table.clientId),
    index('projects_primary_contact_idx').on(table.primaryContactId),
    check(
      'projects_progress_percent_range',
      sql`${table.progressPercent} IS NULL OR (${table.progressPercent} >= 0 AND ${table.progressPercent} <= 100)`,
    ),
    check(
      'projects_progress_status_known',
      sql`${table.progressStatus} IS NULL OR ${table.progressStatus} IN ('not_started', 'on_track', 'at_risk', 'delayed', 'completed')`,
    ),
    check(
      'projects_progress_source_known',
      sql`${table.progressSource} IN ('manual', 'tasks')`,
    ),
    check(
      'projects_expected_remaining_cost_non_negative',
      sql`${table.expectedRemainingCostAmount} IS NULL OR ${table.expectedRemainingCostAmount} >= 0`,
    ),
    check('projects_work_kind_known', sql`${table.workKind} IN ('project', 'job', 'work_order')`),
    check(
      'projects_experience_profile_known',
      sql`${table.experienceProfile} IS NULL OR ${table.experienceProfile} IN ('simple', 'full', 'boq', 'consulting', 'service_installation', 'small_job')`,
    ),
    check(
      'projects_pricing_mode_known',
      sql`${table.pricingMode} IS NULL OR ${table.pricingMode} IN ('fixed', 'open')`,
    ),
    index('projects_org_work_kind_idx').on(table.organizationId, table.workKind),
    index('projects_org_work_kind_status_idx').on(
      table.organizationId,
      table.workKind,
      table.status,
    ),
    uniqueIndex('projects_org_document_number_uq')
      .on(table.organizationId, table.documentNumber)
      .where(sql`${table.documentNumber} is not null`),
    foreignKey({
      name: 'projects_brand_profile_org_fk',
      columns: [table.brandProfileId, table.organizationId],
      foreignColumns: [organizationBrandProfiles.id, organizationBrandProfiles.organizationId],
    }).onDelete('restrict'),
  ],
);

/**
 * Domains attached to a project. Either references the organization catalog or
 * carries an ad-hoc name typed straight into the project (decision B3), which
 * the user may later promote into the catalog.
 */
export const projectDomains = pgTable(
  'project_domains',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    organizationDomainId: uuid('organization_domain_id').references(() => organizationDomains.id, {
      onDelete: 'set null',
    }),
    adHocName: text('ad_hoc_name'),
    ...timestamps(),
  },
  (table) => [
    check(
      'project_domains_source_present',
      sql`num_nonnulls(${table.organizationDomainId}, ${table.adHocName}) >= 1`,
    ),
    index('project_domains_project_idx').on(table.projectId),
  ],
);

export const workPackages = pgTable(
  'work_packages',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** The auto-created General package. Exactly one per project. */
    isDefault: boolean('is_default').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    description: text('description'),
    startDate: date('start_date'),
    endDate: date('end_date'),
    progressPercent: percentAmount('progress_percent'),
    archivedAt: archivedAt(),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('work_packages_id_organization_id_uq').on(table.id, table.organizationId),
    uniqueIndex('work_packages_id_organization_id_project_id_uq').on(
      table.id,
      table.organizationId,
      table.projectId,
    ),
    index('work_packages_project_idx').on(table.projectId),
    index('work_packages_org_idx').on(table.organizationId),
    uniqueIndex('work_packages_project_default_uq')
      .on(table.projectId)
      .where(sql`${table.isDefault}`),
    check(
      'work_packages_progress_percent_range',
      sql`${table.progressPercent} IS NULL OR (${table.progressPercent} >= 0 AND ${table.progressPercent} <= 100)`,
    ),
  ],
);

/** Optional milestones — never required to use a project (doc 22 Layer A). */
export const projectMilestones = pgTable(
  'project_milestones',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    workPackageId: uuid('work_package_id').references(() => workPackages.id, { onDelete: 'set null' }),
    name: text('name').notNull(),
    targetDate: date('target_date'),
    completedAt: date('completed_at'),
    status: text('status').notNull().default('planned'),
    sortOrder: integer('sort_order').notNull().default(0),
    notes: text('notes'),
    /** Explicit customer-portal share marker (default hidden). */
    portalVisible: boolean('portal_visible').notNull().default(false),
    archivedAt: archivedAt(),
    ...timestamps(),
  },
  (table) => [
    index('project_milestones_project_idx').on(table.projectId),
    index('project_milestones_org_idx').on(table.organizationId),
    check(
      'project_milestones_status_known',
      sql`${table.status} IN ('planned', 'achieved', 'missed', 'cancelled')`,
    ),
  ],
);

export const phases = pgTable(
  'phases',
  {
    id: primaryId(),
    organizationId: uuid('organization_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Denormalised so tenant-scoped project queries never need a second join. */
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    workPackageId: uuid('work_package_id')
      .notNull()
      .references(() => workPackages.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    startDate: date('start_date'),
    endDate: date('end_date'),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: archivedAt(),
    ...timestamps(),
  },
  (table) => [
    uniqueIndex('phases_id_organization_id_project_id_uq').on(
      table.id,
      table.organizationId,
      table.projectId,
    ),
    index('phases_work_package_idx').on(table.workPackageId),
    index('phases_project_idx').on(table.projectId),
  ],
);

export const projectsRelations = relations(projects, ({ many, one }) => ({
  organization: one(organizations, { fields: [projects.organizationId], references: [organizations.id] }),
  client: one(clients, { fields: [projects.clientId], references: [clients.id] }),
  primaryContact: one(clientContacts, {
    fields: [projects.primaryContactId],
    references: [clientContacts.id],
  }),
  workPackages: many(workPackages),
  domains: many(projectDomains),
  phases: many(phases),
  milestones: many(projectMilestones),
}));

export const projectMilestonesRelations = relations(projectMilestones, ({ one }) => ({
  project: one(projects, { fields: [projectMilestones.projectId], references: [projects.id] }),
  workPackage: one(workPackages, {
    fields: [projectMilestones.workPackageId],
    references: [workPackages.id],
  }),
}));

export const workPackagesRelations = relations(workPackages, ({ many, one }) => ({
  project: one(projects, { fields: [workPackages.projectId], references: [projects.id] }),
  phases: many(phases),
}));
