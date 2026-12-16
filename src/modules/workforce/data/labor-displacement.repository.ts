import { and, eq, inArray, not, sql } from 'drizzle-orm';
import {
  employeeMonthCosts,
  laborAllocationRunLines,
  laborAllocationRuns,
} from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';
import { isAllocationIntentSchemaReady } from '@/modules/financials';
import { displacedEmployeeMonthKey } from '../domain/labor-recognition';

export interface MonthlyAllocatedLaborAggregate {
  readonly projectId: string;
  readonly totalAmount: string;
  readonly currency: string;
}

/** Monthly allocated labor per project for specific GCM months (weight basis). */
export async function sumMonthlyAllocatedLaborByProjectAndYearMonth(
  db: DbExecutor,
  organizationId: string,
  projectIds: readonly string[],
  currency: string,
  yearMonths: readonly string[],
): Promise<Map<string, Map<string, MonthlyAllocatedLaborAggregate>>> {
  const byMonth = new Map<string, Map<string, MonthlyAllocatedLaborAggregate>>();
  if (projectIds.length === 0 || yearMonths.length === 0) return byMonth;

  const rows = await db
    .select({
      yearMonth: employeeMonthCosts.yearMonth,
      projectId: laborAllocationRunLines.projectId,
      totalAmount: sql<string>`coalesce(sum(${laborAllocationRunLines.amount}), 0)::text`,
    })
    .from(laborAllocationRunLines)
    .innerJoin(
      laborAllocationRuns,
      and(
        eq(laborAllocationRunLines.laborAllocationRunId, laborAllocationRuns.id),
        eq(laborAllocationRunLines.organizationId, laborAllocationRuns.organizationId),
      ),
    )
    .innerJoin(
      employeeMonthCosts,
      and(
        eq(laborAllocationRuns.employeeMonthCostId, employeeMonthCosts.id),
        eq(laborAllocationRuns.organizationId, employeeMonthCosts.organizationId),
      ),
    )
    .where(
      and(
        monthlyAllocatedJoinConditions(organizationId, currency),
        inArray(laborAllocationRunLines.projectId, [...projectIds]),
        inArray(employeeMonthCosts.yearMonth, [...yearMonths]),
      ),
    )
    .groupBy(employeeMonthCosts.yearMonth, laborAllocationRunLines.projectId);

  const normalized = currency.toUpperCase();
  for (const row of rows) {
    let byProject = byMonth.get(row.yearMonth);
    if (!byProject) {
      byProject = new Map();
      byMonth.set(row.yearMonth, byProject);
    }
    byProject.set(row.projectId, {
      projectId: row.projectId,
      totalAmount: row.totalAmount,
      currency: normalized,
    });
  }
  return byMonth;
}

const appliedClosedStatuses = ['applied', 'closed'] as const;

function monthlyAllocatedJoinConditions(organizationId: string, currency: string) {
  return and(
    eq(laborAllocationRunLines.organizationId, organizationId),
    eq(laborAllocationRuns.organizationId, organizationId),
    eq(employeeMonthCosts.organizationId, organizationId),
    eq(laborAllocationRuns.status, 'applied'),
    inArray(employeeMonthCosts.status, [...appliedClosedStatuses]),
    eq(employeeMonthCosts.recognitionSource, 'monthly_allocated'),
    sql`upper(${laborAllocationRunLines.currency}) = upper(${currency})`,
  );
}

/**
 * Σ labor_allocation_run_lines for applied runs on applied/closed
 * monthly_allocated employee months, grouped by project.
 * Pass `null` for projectIds to include all projects in the org.
 */
const fullMonthlyLaborByTx = new WeakMap<
  object,
  Map<string, Promise<Map<string, MonthlyAllocatedLaborAggregate>>>
>();

function loadFullMonthlyAllocatedLabor(
  db: DbExecutor,
  organizationId: string,
  currency: string,
): Promise<Map<string, MonthlyAllocatedLaborAggregate>> {
  const slot = db as object;
  let byKey = fullMonthlyLaborByTx.get(slot);
  if (!byKey) {
    byKey = new Map();
    fullMonthlyLaborByTx.set(slot, byKey);
  }
  const key = `${organizationId}:${currency.toUpperCase()}`;
  const hit = byKey.get(key);
  if (hit) return hit;
  const pending = queryMonthlyAllocatedLaborByProject(db, organizationId, null, currency);
  byKey.set(key, pending);
  return pending;
}

export async function sumMonthlyAllocatedLaborByProject(
  db: DbExecutor,
  organizationId: string,
  projectIds: readonly string[] | null,
  currency: string,
  options?: {
    readonly excludeYearMonths?: readonly string[];
    readonly onlyYearMonths?: readonly string[];
  },
): Promise<Map<string, MonthlyAllocatedLaborAggregate>> {
  if (projectIds !== null && projectIds.length === 0) {
    return new Map();
  }
  const hasMonthFilter =
    (options?.excludeYearMonths?.length ?? 0) > 0 || (options?.onlyYearMonths?.length ?? 0) > 0;
  if (hasMonthFilter) {
    return queryMonthlyAllocatedLaborByProject(
      db,
      organizationId,
      projectIds,
      currency,
      options,
    );
  }

  const full = await loadFullMonthlyAllocatedLabor(db, organizationId, currency);
  if (projectIds === null) return full;
  const sliced = new Map<string, MonthlyAllocatedLaborAggregate>();
  for (const projectId of projectIds) {
    const row = full.get(projectId);
    if (row) sliced.set(projectId, row);
  }
  return sliced;
}

async function queryMonthlyAllocatedLaborByProject(
  db: DbExecutor,
  organizationId: string,
  projectIds: readonly string[] | null,
  currency: string,
  options?: {
    readonly excludeYearMonths?: readonly string[];
    readonly onlyYearMonths?: readonly string[];
  },
): Promise<Map<string, MonthlyAllocatedLaborAggregate>> {
  const result = new Map<string, MonthlyAllocatedLaborAggregate>();
  if (projectIds !== null && projectIds.length === 0) return result;

  const conditions = [monthlyAllocatedJoinConditions(organizationId, currency)];
  if (projectIds !== null) {
    conditions.push(inArray(laborAllocationRunLines.projectId, [...projectIds]));
  }
  if (options?.excludeYearMonths && options.excludeYearMonths.length > 0) {
    conditions.push(not(inArray(employeeMonthCosts.yearMonth, [...options.excludeYearMonths])));
  }
  if (options?.onlyYearMonths && options.onlyYearMonths.length > 0) {
    conditions.push(inArray(employeeMonthCosts.yearMonth, [...options.onlyYearMonths]));
  }

  const rows = await db
    .select({
      projectId: laborAllocationRunLines.projectId,
      totalAmount: sql<string>`coalesce(sum(${laborAllocationRunLines.amount}), 0)::text`,
    })
    .from(laborAllocationRunLines)
    .innerJoin(
      laborAllocationRuns,
      and(
        eq(laborAllocationRunLines.laborAllocationRunId, laborAllocationRuns.id),
        eq(laborAllocationRunLines.organizationId, laborAllocationRuns.organizationId),
      ),
    )
    .innerJoin(
      employeeMonthCosts,
      and(
        eq(laborAllocationRuns.employeeMonthCostId, employeeMonthCosts.id),
        eq(laborAllocationRuns.organizationId, employeeMonthCosts.organizationId),
      ),
    )
    .where(and(...conditions))
    .groupBy(laborAllocationRunLines.projectId);

  const normalized = currency.toUpperCase();
  for (const row of rows) {
    result.set(row.projectId, {
      projectId: row.projectId,
      totalAmount: row.totalAmount,
      currency: normalized,
    });
  }
  return result;
}

export async function sumMonthlyAllocatedLaborForProject(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  currency: string,
  options?: {
    readonly excludeYearMonths?: readonly string[];
    readonly onlyYearMonths?: readonly string[];
  },
): Promise<MonthlyAllocatedLaborAggregate> {
  const byProject = await sumMonthlyAllocatedLaborByProject(
    db,
    organizationId,
    [projectId],
    currency,
    options,
  );
  return (
    byProject.get(projectId) ?? {
      projectId,
      totalAmount: '0',
      currency: currency.toUpperCase(),
    }
  );
}

/** Σ run.company_only_amount for applied runs (excluded from GCM and project Actual). */
export async function sumOrganizationMonthlyLaborCompanyOnly(
  db: DbExecutor,
  organizationId: string,
  currency: string,
  options?: { readonly yearMonth?: string },
): Promise<{ totalAmount: string; currency: string }> {
  if (!(await isAllocationIntentSchemaReady(db))) {
    return { totalAmount: '0', currency: currency.toUpperCase() };
  }
  const conditions = [
    eq(laborAllocationRuns.organizationId, organizationId),
    eq(laborAllocationRuns.status, 'applied'),
    inArray(employeeMonthCosts.status, [...appliedClosedStatuses]),
    eq(employeeMonthCosts.recognitionSource, 'monthly_allocated'),
    sql`upper(${laborAllocationRuns.currency}) = upper(${currency})`,
  ];
  if (options?.yearMonth) {
    conditions.push(eq(employeeMonthCosts.yearMonth, options.yearMonth));
  }

  const [row] = await db
    .select({
      totalAmount: sql<string>`coalesce(sum(${laborAllocationRuns.companyOnlyAmount}), 0)::text`,
    })
    .from(laborAllocationRuns)
    .innerJoin(
      employeeMonthCosts,
      and(
        eq(laborAllocationRuns.employeeMonthCostId, employeeMonthCosts.id),
        eq(laborAllocationRuns.organizationId, employeeMonthCosts.organizationId),
      ),
    )
    .where(and(...conditions));

  return {
    totalAmount: row?.totalAmount ?? '0',
    currency: currency.toUpperCase(),
  };
}

/** Σ run.unallocated_amount (auto-pool / GCM) for applied runs on applied/closed months. */
export async function sumOrganizationMonthlyLaborUnallocated(
  db: DbExecutor,
  organizationId: string,
  currency: string,
  options?: { readonly yearMonth?: string },
): Promise<{ totalAmount: string; currency: string }> {
  const conditions = [
    eq(laborAllocationRuns.organizationId, organizationId),
    eq(laborAllocationRuns.status, 'applied'),
    inArray(employeeMonthCosts.status, [...appliedClosedStatuses]),
    eq(employeeMonthCosts.recognitionSource, 'monthly_allocated'),
    sql`upper(${laborAllocationRuns.currency}) = upper(${currency})`,
  ];
  if (options?.yearMonth) {
    conditions.push(eq(employeeMonthCosts.yearMonth, options.yearMonth));
  }

  const [row] = await db
    .select({
      totalAmount: sql<string>`coalesce(sum(${laborAllocationRuns.unallocatedAmount}), 0)::text`,
    })
    .from(laborAllocationRuns)
    .innerJoin(
      employeeMonthCosts,
      and(
        eq(laborAllocationRuns.employeeMonthCostId, employeeMonthCosts.id),
        eq(laborAllocationRuns.organizationId, employeeMonthCosts.organizationId),
      ),
    )
    .where(and(...conditions));

  return {
    totalAmount: row?.totalAmount ?? '0',
    currency: currency.toUpperCase(),
  };
}

export async function sumOrganizationMonthlyLaborUnallocatedByMonth(
  db: DbExecutor,
  organizationId: string,
  currency: string,
  yearMonths: readonly string[],
): Promise<Map<string, string>> {
  const result = new Map<string, string>();
  if (yearMonths.length === 0) return result;
  const rows = await db
    .select({
      yearMonth: employeeMonthCosts.yearMonth,
      totalAmount: sql<string>`coalesce(sum(${laborAllocationRuns.unallocatedAmount}), 0)::text`,
    })
    .from(laborAllocationRuns)
    .innerJoin(
      employeeMonthCosts,
      and(
        eq(laborAllocationRuns.employeeMonthCostId, employeeMonthCosts.id),
        eq(laborAllocationRuns.organizationId, employeeMonthCosts.organizationId),
      ),
    )
    .where(
      and(
        eq(laborAllocationRuns.organizationId, organizationId),
        eq(laborAllocationRuns.status, 'applied'),
        inArray(employeeMonthCosts.status, [...appliedClosedStatuses]),
        eq(employeeMonthCosts.recognitionSource, 'monthly_allocated'),
        sql`upper(${laborAllocationRuns.currency}) = upper(${currency})`,
        inArray(employeeMonthCosts.yearMonth, [...yearMonths]),
      ),
    )
    .groupBy(employeeMonthCosts.yearMonth);

  for (const row of rows) {
    result.set(row.yearMonth, row.totalAmount);
  }
  return result;
}

/** Displaced (employee, YYYY-MM) keys for applied/closed monthly_allocated months. */
export async function listDisplacedEmployeeMonthKeys(
  db: DbExecutor,
  organizationId: string,
): Promise<ReadonlySet<string>> {
  const rows = await db
    .select({
      employeeId: employeeMonthCosts.employeeId,
      yearMonth: employeeMonthCosts.yearMonth,
    })
    .from(employeeMonthCosts)
    .where(
      and(
        eq(employeeMonthCosts.organizationId, organizationId),
        inArray(employeeMonthCosts.status, [...appliedClosedStatuses]),
        eq(employeeMonthCosts.recognitionSource, 'monthly_allocated'),
      ),
    );

  return new Set(
    rows.map((row) => displacedEmployeeMonthKey(row.employeeId, row.yearMonth)),
  );
}
