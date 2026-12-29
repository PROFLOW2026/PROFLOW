import { and, eq, isNull, or, sql } from 'drizzle-orm';
import { projects } from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';
import type { MoneyValue } from '@/shared/money';
import type { WorkKindFilter } from '../domain/work-pricing';
import { sqlRows } from './sql-rows';

export interface ActiveProjectSummary {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly clientName: string | null;
  readonly currentContractValue: string | null;
  readonly currency: string | null;
  readonly privateAgreedNet?: MoneyValue | null;
}

export const RECENT_ACTIVE_PROJECTS_LIMIT = 6;

function recentProjectsWorkKindClause(workKindFilter: WorkKindFilter) {
  if (workKindFilter === 'job') {
    return sql`and p.work_kind = 'job'`;
  }
  if (workKindFilter === 'project') {
    return sql`and (p.work_kind is null or p.work_kind = 'project')`;
  }
  return sql``;
}

export async function listRecentActiveProjects(
  db: DbExecutor,
  organizationId: string,
  limit = RECENT_ACTIVE_PROJECTS_LIMIT,
  workKindFilter: WorkKindFilter = 'all',
): Promise<ActiveProjectSummary[]> {
  const workKindClause = recentProjectsWorkKindClause(workKindFilter);
  const rows = sqlRows<{
    id: string;
    name: string;
    status: string;
    client_name: string | null;
    current_value: string | null;
    currency: string | null;
  }>(await db.execute(sql`
    select
      p.id,
      p.name,
      p.status,
      c.name as client_name,
      contract_totals.current_value,
      coalesce(p.currency, c2.currency) as currency
    from projects p
    left join clients c on c.id = p.client_id
    left join contracts c2 on c2.project_id = p.id and c2.is_primary = true and c2.archived_at is null
      and c2.status not in ('closed', 'cancelled')
    left join lateral (
      select coalesce(sum(cve.amount), 0)::text as current_value
      from contract_value_events cve
      where cve.contract_id = c2.id
    ) contract_totals on true
    where p.organization_id = ${organizationId}
      and p.archived_at is null
      and p.status = 'active'
      ${workKindClause}
    order by p.updated_at desc
    limit ${limit}
  `));

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    clientName: row.client_name,
    currentContractValue: row.current_value,
    currency: row.currency,
  }));
}

/** Lightweight client names for dashboard project table (no financial batch). */
export async function loadActiveProjectClientNames(
  db: DbExecutor,
  organizationId: string,
): Promise<Map<string, string | null>> {
  return loadProjectClientNames(db, organizationId);
}

export async function loadProjectClientNames(
  db: DbExecutor,
  organizationId: string,
  projectIds?: readonly string[],
): Promise<Map<string, string | null>> {
  const projectFilter =
    projectIds && projectIds.length > 0
      ? sql`and p.id in (${sql.join(
          projectIds.map((id) => sql`${id}`),
          sql`, `,
        )})`
      : sql``;
  const rows = sqlRows<{ id: string; client_name: string | null }>(await db.execute(sql`
    select p.id, c.name as client_name
    from projects p
    left join clients c on c.id = p.client_id
    where p.organization_id = ${organizationId}
      ${projectFilter}
  `));
  return new Map(rows.map((row) => [row.id, row.client_name]));
}

export interface RollupProjectMeta {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly archivedAt: Date | null;
  readonly startDate: string | null;
  readonly actualEndDate: string | null;
  readonly currency: string | null;
  readonly progressPercent: string | null;
  readonly progressSource: string | null;
  readonly expectedRemainingCostAmount: string | null;
  readonly workKind: string | null;
  readonly pricingMode: string | null;
  readonly hasFinancialHistory: boolean;
}

const projectHasFinancialHistorySql = sql`
  (
    exists (
      select 1 from billing_records br
      where br.project_id = p.id and br.organization_id = p.organization_id
    )
    or exists (
      select 1 from expenses e
      where e.project_id = p.id and e.organization_id = p.organization_id
    )
    or exists (
      select 1 from contracts c
      inner join contract_value_events cve on cve.contract_id = c.id
      where c.project_id = p.id and c.organization_id = p.organization_id
    )
    or exists (
      select 1 from time_entries te
      where te.project_id = p.id and te.organization_id = p.organization_id
    )
  )
`;

/** Every org project row for financial rollup population resolution (not active-only). */
export async function loadRollupProjectMetas(
  db: DbExecutor,
  organizationId: string,
): Promise<readonly RollupProjectMeta[]> {
  const rows = sqlRows<{
    id: string;
    name: string;
    status: string;
    archived_at: Date | null;
    start_date: string | null;
    actual_end_date: string | null;
    currency: string | null;
    progress_percent: string | null;
    progress_source: string | null;
    expected_remaining_cost_amount: string | null;
    work_kind: string | null;
    pricing_mode: string | null;
    has_financial_history: boolean;
  }>(await db.execute(sql`
    select
      p.id,
      p.name,
      p.status,
      p.archived_at,
      p.start_date::text as start_date,
      p.actual_end_date::text as actual_end_date,
      p.currency,
      p.progress_percent::text as progress_percent,
      p.progress_source,
      p.expected_remaining_cost_amount::text as expected_remaining_cost_amount,
      p.work_kind,
      p.pricing_mode,
      ${projectHasFinancialHistorySql} as has_financial_history
    from projects p
    where p.organization_id = ${organizationId}
  `));

  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    status: row.status,
    archivedAt: row.archived_at,
    startDate: row.start_date,
    actualEndDate: row.actual_end_date,
    currency: row.currency,
    progressPercent: row.progress_percent,
    progressSource: row.progress_source,
    expectedRemainingCostAmount: row.expected_remaining_cost_amount,
    workKind: row.work_kind,
    pricingMode: row.pricing_mode,
    hasFinancialHistory: row.has_financial_history,
  }));
}

export async function countActiveProjects(
  db: DbExecutor,
  organizationId: string,
  workKindFilter: WorkKindFilter = 'all',
): Promise<number> {
  const kindMatch =
    workKindFilter === 'job'
      ? eq(projects.workKind, 'job')
      : workKindFilter === 'project'
        ? or(isNull(projects.workKind), eq(projects.workKind, 'project'))
        : undefined;
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(projects.status, 'active'),
        isNull(projects.archivedAt),
        kindMatch,
      ),
    );

  return row?.count ?? 0;
}

export async function listActiveProjectIds(
  db: DbExecutor,
  organizationId: string,
): Promise<string[]> {
  const rows = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(projects.status, 'active'),
        isNull(projects.archivedAt),
      ),
    );

  return rows.map((row) => row.id);
}

export async function hasAnyProject(
  db: DbExecutor,
  organizationId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), isNull(projects.archivedAt)))
    .limit(1);

  return Boolean(row);
}

export async function findProjectCurrency(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  fallbackCurrency: string,
): Promise<string> {
  const [row] = await db
    .select({ currency: projects.currency })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), eq(projects.id, projectId)))
    .limit(1);

  return (row?.currency ?? fallbackCurrency).toUpperCase();
}

/**
 * Project currency + uncovenanted expected remaining cost (ETC) for forecast.
 * Null ETC amount means zero - never invent a budget from contract/actual.
 * Includes work_kind / pricing_mode for open-price profit gating.
 */
export async function findProjectForecastInputs(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  fallbackCurrency: string,
): Promise<{
  currency: string;
  expectedRemainingCostAmount: string | null;
  workKind: string;
  pricingMode: string | null;
}> {
  const [row] = await db
    .select({
      currency: projects.currency,
      expectedRemainingCostAmount: projects.expectedRemainingCostAmount,
      workKind: projects.workKind,
      pricingMode: projects.pricingMode,
    })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), eq(projects.id, projectId)))
    .limit(1);

  return {
    currency: (row?.currency ?? fallbackCurrency).toUpperCase(),
    expectedRemainingCostAmount: row?.expectedRemainingCostAmount ?? null,
    workKind: row?.workKind ?? 'project',
    pricingMode: row?.pricingMode ?? null,
  };
}

/**
 * Persist uncovenanted ETC. Amount must be non-negative project-currency decimal string, or null to clear.
 */
export async function updateProjectExpectedRemainingCost(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  expectedRemainingCostAmount: string | null,
): Promise<boolean> {
  const [row] = await db
    .update(projects)
    .set({
      expectedRemainingCostAmount,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(projects.id, projectId),
        isNull(projects.archivedAt),
      ),
    )
    .returning({ id: projects.id });

  return Boolean(row);
}

export async function assertProjectInOrg(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(projects.id, projectId),
        isNull(projects.archivedAt),
      ),
    )
    .limit(1);

  return Boolean(row);
}
