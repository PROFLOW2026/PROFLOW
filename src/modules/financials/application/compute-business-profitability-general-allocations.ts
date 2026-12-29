import 'server-only';

import { and, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import {
  employees,
  generalCostMonths,
  timeEntries,
} from '@drizzle/schema';
import type { OrgContext } from '@/shared/auth/context';
import {
  addMoney,
  fromNumericString,
  money,
  roundMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';
import {
  isExternalServiceEconomicCategoryKey,
  isMaterialEconomicCategoryKey,
  isSubcontractorEconomicCategoryKey,
} from '../domain/economic-classification';
import { allocateBusinessGeneralPoolForMonth } from '../domain/business-profitability-allocation-engine';
import type { BusinessProfitabilityAllocationMode } from '../domain/business-profitability-allocation-mode';
import { sumGeneralCostSources } from '../domain/company-actual';
import {
  actualRecognitionThroughYearMonth,
  compareYearMonth,
} from '../domain/general-cost-actual-recognition';
import {
  gatherGeneralCostSourcesByMonths,
  loadDirectActualAllocationBases,
} from './preview-general-cost-month';
import { loadExpenseContributionsForProjectsInYearMonths } from '../data/expenses.repository';
import { loadRecognizedVendorBillsForProjects } from '../data/committed-costs.repository';
import {
  hasWorkforceLaborData,
  mergeResidualTimeAndMonthlyAllocatedLabor,
  sumMonthlyAllocatedLaborByProjectAndYearMonth,
} from '@/modules/workforce';
import { yearMonthBounds } from '@/modules/month-close/domain/year-month';

const allocationMemoByContext = new WeakMap<
  object,
  Map<string, Promise<ReadonlyMap<string, MoneyValue>>>
>();

export async function sumRecognizedBusinessProfitabilityGeneralAllocationsByProject(
  context: OrgContext,
  mode: BusinessProfitabilityAllocationMode,
  projectIds: readonly string[],
): Promise<ReadonlyMap<string, MoneyValue>> {
  if (projectIds.length === 0) {
    return new Map();
  }
  const currency = context.organization.baseCurrency.toUpperCase();
  const txKey = context.db as object;
  let byKey = allocationMemoByContext.get(txKey);
  if (!byKey) {
    byKey = new Map();
    allocationMemoByContext.set(txKey, byKey);
  }
  const cacheKey = `${mode}:${[...projectIds].sort().join(',')}`;
  const hit = byKey.get(cacheKey);
  if (hit) return hit;

  const pending = computeRecognizedAllocations(context, mode, projectIds, currency);
  byKey.set(cacheKey, pending);
  return pending;
}

type LaborWorkCostWeightPreload = {
  readonly timeByMonthProject: ReadonlyMap<
    string,
    ReadonlyMap<string, { readonly totalAmount: string; readonly entryCount: number }>
  >;
  readonly monthlyLaborByMonthProject: ReadonlyMap<
    string,
    ReadonlyMap<string, { readonly totalAmount: string }>
  >;
  readonly subcontractorByMonthProject: ReadonlyMap<string, ReadonlyMap<string, MoneyValue>>;
};

const laborPreloadByContext = new WeakMap<
  object,
  Map<string, Promise<LaborWorkCostWeightPreload>>
>();

async function preloadLaborWorkCostWeights(
  context: OrgContext,
  yearMonths: readonly string[],
  projectIds: readonly string[],
  currency: string,
): Promise<LaborWorkCostWeightPreload> {
  const txKey = context.db as object;
  const cacheKey = `${currency}:${[...projectIds].sort().join(',')}:${yearMonths.join(',')}`;
  let byKey = laborPreloadByContext.get(txKey);
  if (!byKey) {
    byKey = new Map();
    laborPreloadByContext.set(txKey, byKey);
  }
  const hit = byKey.get(cacheKey);
  if (hit) return hit;

  const pending = buildLaborWorkCostWeightPreload(context, yearMonths, projectIds, currency);
  byKey.set(cacheKey, pending);
  return pending;
}

async function buildLaborWorkCostWeightPreload(
  context: OrgContext,
  yearMonths: readonly string[],
  projectIds: readonly string[],
  currency: string,
): Promise<LaborWorkCostWeightPreload> {
  const boundsList = yearMonths.map((ym) => yearMonthBounds(ym));
  const startDate = boundsList.reduce(
    (min, bounds) => (bounds.startDate < min ? bounds.startDate : min),
    boundsList[0]?.startDate ?? '1970-01-01',
  );
  const endDate = boundsList.reduce(
    (max, bounds) => (bounds.endDate > max ? bounds.endDate : max),
    boundsList[0]?.endDate ?? '1970-01-01',
  );
  const yearMonthExpr = sql<string>`to_char(${timeEntries.workDate}, 'YYYY-MM')`;
  const yearMonthSet = new Set(yearMonths);

  const [timeRows, monthlyLaborByMonth, expenseContributionsByMonth] = await Promise.all([
    context.db
      .select({
        yearMonth: yearMonthExpr,
        projectId: timeEntries.projectId,
        totalAmount: sql<string>`coalesce(sum(${timeEntries.costAmount}), 0)::text`,
        entryCount: sql<number>`count(*)::int`,
      })
      .from(timeEntries)
      .innerJoin(employees, eq(timeEntries.employeeId, employees.id))
      .where(
        and(
          eq(timeEntries.organizationId, context.organizationId),
          inArray(timeEntries.projectId, [...projectIds]),
          eq(timeEntries.kind, 'project'),
          eq(timeEntries.status, 'recorded'),
          eq(timeEntries.approvalStatus, 'approved'),
          isNull(timeEntries.archivedAt),
          gte(timeEntries.workDate, startDate),
          lte(timeEntries.workDate, endDate),
          ne(employees.compensationClass, 'owner_manager'),
        ),
      )
      .groupBy(yearMonthExpr, timeEntries.projectId),
    sumMonthlyAllocatedLaborByProjectAndYearMonth(
      context.db,
      context.organizationId,
      projectIds,
      currency,
      yearMonths,
    ),
    loadExpenseContributionsForProjectsInYearMonths(
      context.db,
      context.organizationId,
      projectIds,
      yearMonths,
    ),
  ]);

  const subcontractorByMonth = await mapWithConcurrency(yearMonths, 6, async (yearMonth) => {
    const fromExpenses = subcontractorLaborFromExpenseLines(
      expenseContributionsByMonth.get(yearMonth) ?? [],
      currency,
      projectIds,
    );
    const fromAp = await loadRecognizedVendorBillsForProjects(
      context.db,
      context.organizationId,
      projectIds,
      currency,
      { yearMonth },
    );
    const merged = new Map(projectIds.map((id) => [id, zeroMoney(currency)]));
    for (const projectId of projectIds) {
      merged.set(
        projectId,
        roundMoney(
          addMoney(
            fromExpenses.get(projectId) ?? zeroMoney(currency),
            fromAp.get(projectId)?.total ?? zeroMoney(currency),
          ),
        ),
      );
    }
    return [yearMonth, merged] as const;
  });

  const timeByMonthProject = new Map<
    string,
    Map<string, { totalAmount: string; entryCount: number }>
  >();
  for (const row of timeRows) {
    if (!row.projectId || !yearMonthSet.has(row.yearMonth)) continue;
    let byProject = timeByMonthProject.get(row.yearMonth);
    if (!byProject) {
      byProject = new Map();
      timeByMonthProject.set(row.yearMonth, byProject);
    }
    byProject.set(row.projectId, {
      totalAmount: row.totalAmount,
      entryCount: row.entryCount,
    });
  }

  const monthlyLaborByMonthProject = new Map<string, Map<string, { totalAmount: string }>>();
  for (const [yearMonth, byProject] of monthlyLaborByMonth) {
    const mapped = new Map<string, { totalAmount: string }>();
    for (const [projectId, agg] of byProject) {
      mapped.set(projectId, { totalAmount: agg.totalAmount });
    }
    monthlyLaborByMonthProject.set(yearMonth, mapped);
  }

  const subcontractorByMonthProject = new Map(subcontractorByMonth);

  return { timeByMonthProject, monthlyLaborByMonthProject, subcontractorByMonthProject };
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      const item = items[index];
      if (item === undefined) return;
      results[index] = await fn(item);
    }
  });
  await Promise.all(workers);
  return results;
}

async function computeRecognizedAllocations(
  context: OrgContext,
  mode: BusinessProfitabilityAllocationMode,
  projectIds: readonly string[],
  currency: string,
): Promise<ReadonlyMap<string, MoneyValue>> {
  const throughYearMonth = actualRecognitionThroughYearMonth(context.organization.timezone);
  const monthRows = await context.db
    .select({ yearMonth: generalCostMonths.yearMonth })
    .from(generalCostMonths)
    .where(eq(generalCostMonths.organizationId, context.organizationId))
    .orderBy(generalCostMonths.yearMonth);
  const yearMonths = monthRows
    .map((row) => row.yearMonth)
    .filter((ym) => compareYearMonth(ym, throughYearMonth) <= 0);
  if (yearMonths.length === 0) {
    return new Map(projectIds.map((id) => [id, zeroMoney(currency)]));
  }

  const sourcesByMonth = await gatherGeneralCostSourcesByMonths(context, yearMonths);
  const laborPreload =
    mode === 'labor_work_cost'
      ? await preloadLaborWorkCostWeights(context, yearMonths, projectIds, currency)
      : null;
  const totals = new Map(projectIds.map((id) => [id, zeroMoney(currency)]));
  const unitWeight = money('1', currency);

  for (const yearMonth of yearMonths) {
    const liveSources = sourcesByMonth.get(yearMonth) ?? [];
    const pool = roundMoney(sumGeneralCostSources(liveSources, currency));
    if (Number(pool.amount) === 0) continue;

    const { listAllocationEligibleProjectIds } = await import(
      '../data/project-activity-periods.repository'
    );
    const periodEligible = new Set(
      await listAllocationEligibleProjectIds({
        db: context.db,
        organizationId: context.organizationId,
        yearMonth,
        currency,
        basis: mode === 'labor_work_cost' ? 'labor' : 'other',
      }),
    );
    const eligibleIds = projectIds.filter((projectId) => periodEligible.has(projectId));

    const weights = await loadWeightsForMode(context, {
      mode,
      yearMonth,
      currency,
      projectIds,
      eligibleIds,
      laborPreload,
    });

    const monthResult = allocateBusinessGeneralPoolForMonth({
      pool,
      eligibleProjectIds: eligibleIds,
      weightsByProjectId: weights,
      currency,
      unitWeight,
    });

    for (const line of monthResult.lines) {
      const prior = totals.get(line.projectId) ?? zeroMoney(currency);
      totals.set(line.projectId, roundMoney(addMoney(prior, line.amount)));
    }
  }

  return totals;
}

async function loadWeightsForMode(
  context: OrgContext,
  input: {
    readonly mode: BusinessProfitabilityAllocationMode;
    readonly yearMonth: string;
    readonly currency: string;
    readonly projectIds: readonly string[];
    readonly eligibleIds: readonly string[];
    readonly laborPreload: LaborWorkCostWeightPreload | null;
  },
): Promise<Map<string, MoneyValue>> {
  const { mode, yearMonth, currency, projectIds, eligibleIds, laborPreload } =
    input;
  const weights = new Map<string, MoneyValue>();
  for (const projectId of projectIds) {
    weights.set(projectId, zeroMoney(currency));
  }

  if (mode === 'equal_split') {
    for (const projectId of eligibleIds) {
      weights.set(projectId, money('1', currency));
    }
    return weights;
  }

  if (mode === 'direct_cost_weight') {
    const bases = await loadDirectActualAllocationBases(context, yearMonth);
    for (const basis of bases) {
      if (!projectIds.includes(basis.projectId)) continue;
      weights.set(basis.projectId, roundMoney(basis.directActual));
    }
    return weights;
  }

  if (mode === 'labor_work_cost') {
    const laborWeights = laborWorkCostWeights({
      yearMonth,
      currency,
      projectIds,
      eligibleIds,
      laborPreload,
    });
    for (const [projectId, amount] of laborWeights) {
      weights.set(projectId, amount);
    }
  }

  return weights;
}

function laborWorkCostWeights(input: {
  readonly yearMonth: string;
  readonly currency: string;
  readonly projectIds: readonly string[];
  readonly eligibleIds: readonly string[];
  readonly laborPreload: LaborWorkCostWeightPreload | null;
}): Map<string, MoneyValue> {
  const { yearMonth, currency, projectIds, eligibleIds, laborPreload } = input;
  const out = new Map<string, MoneyValue>();
  const eligibleSet = new Set(eligibleIds);

  for (const projectId of projectIds) {
    if (!eligibleSet.has(projectId)) {
      out.set(projectId, zeroMoney(currency));
      continue;
    }

    const timeRow = laborPreload?.timeByMonthProject.get(yearMonth)?.get(projectId);
    const residual =
      fromNumericString(timeRow?.totalAmount ?? '0', currency) ?? zeroMoney(currency);
    const monthly =
      fromNumericString(
        laborPreload?.monthlyLaborByMonthProject.get(yearMonth)?.get(projectId)?.totalAmount ??
          '0',
        currency,
      ) ?? zeroMoney(currency);
    const hasLabor = hasWorkforceLaborData({
      residualEntryCount: timeRow?.entryCount ?? 0,
      monthlyAllocatedLabor: monthly,
    });
    let labor = hasLabor
      ? roundMoney(
          mergeResidualTimeAndMonthlyAllocatedLabor({
            residualTimeLabor: residual,
            monthlyAllocatedLabor: monthly,
          }),
        )
      : zeroMoney(currency);

    const subcontractor = laborPreload?.subcontractorByMonthProject.get(yearMonth);
    labor = roundMoney(addMoney(labor, subcontractor?.get(projectId) ?? zeroMoney(currency)));
    out.set(projectId, labor);
  }
  return out;
}

function subcontractorLaborFromExpenseLines(
  expenses: readonly {
    readonly projectId?: string | null;
    readonly amount: string;
    readonly categoryKey?: string | null;
    readonly costCategoryKey?: string | null;
    readonly isSubcontractor?: boolean;
  }[],
  currency: string,
  projectIds: readonly string[],
): Map<string, MoneyValue> {
  const out = new Map(projectIds.map((id) => [id, zeroMoney(currency)]));
  for (const line of expenses) {
    if (!line.projectId) continue;
    const cls = classifyExpenseLine(line);
    const amt = fromNumericString(line.amount, currency) ?? zeroMoney(currency);
    if (cls === 'subcontractor' || cls === 'external') {
      const prior = out.get(line.projectId) ?? zeroMoney(currency);
      out.set(line.projectId, roundMoney(addMoney(prior, amt)));
    }
  }
  return out;
}

function classifyExpenseLine(line: {
  readonly categoryKey?: string | null;
  readonly costCategoryKey?: string | null;
  readonly isSubcontractor?: boolean;
}): 'subcontractor' | 'external' | 'other' {
  const key = line.categoryKey ?? line.costCategoryKey ?? null;
  if (isSubcontractorEconomicCategoryKey(key)) return 'subcontractor';
  if (line.isSubcontractor) return 'subcontractor';
  if (isMaterialEconomicCategoryKey(key)) return 'other';
  if (isExternalServiceEconomicCategoryKey(key)) return 'external';
  if (key === 'external_manpower' || key === 'labor') return 'external';
  return 'other';
}