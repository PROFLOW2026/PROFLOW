import 'server-only';

import { and, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm';
import {
  contractValueEvents,
  contracts,
  employees,
  generalCostMonths,
  projects,
  timeEntries,
} from '@drizzle/schema';
import { computeCurrentContractValue } from '@/modules/commercial/domain/contract-value';
import type { ContractValueEventRecord } from '@/modules/commercial/domain/types';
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
import { isProjectEligibleInYearMonth } from '../domain/project-eligible-in-month';
import { sumGeneralCostSources } from '../domain/company-actual';
import {
  actualRecognitionThroughYearMonth,
  compareYearMonth,
} from '../domain/general-cost-actual-recognition';
import {
  gatherGeneralCostSourcesByMonths,
  loadDirectActualAllocationBases,
} from './preview-general-cost-month';
import {
  loadExpenseContributionsForProjectsInMonth,
  loadExpenseContributionsForProjectsInYearMonths,
} from '../data/expenses.repository';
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

  const projectMeta = await context.db
    .select({
      id: projects.id,
      startDate: projects.startDate,
      actualEndDate: projects.actualEndDate,
      targetEndDate: projects.targetEndDate,
    })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, context.organizationId),
        inArray(projects.id, [...projectIds]),
      ),
    );
  const metaById = new Map(projectMeta.map((row) => [row.id, row]));

  const sourcesByMonth = await gatherGeneralCostSourcesByMonths(context, yearMonths);
  const contractEvents = await loadContractValueEvents(context, projectIds);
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

    const eligibleIds = projectIds.filter((projectId) => {
      const meta = metaById.get(projectId);
      if (!meta) return false;
      return isProjectEligibleInYearMonth(meta, yearMonth);
    });

    const weights = await loadWeightsForMode(context, {
      mode,
      yearMonth,
      currency,
      projectIds,
      eligibleIds,
      contractEvents,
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
    readonly contractEvents: readonly ContractEventRow[];
    readonly laborPreload: LaborWorkCostWeightPreload | null;
  },
): Promise<Map<string, MoneyValue>> {
  const { mode, yearMonth, currency, projectIds, eligibleIds, contractEvents, laborPreload } =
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

  if (mode === 'contract_ccv') {
    for (const projectId of eligibleIds) {
      weights.set(
        projectId,
        roundMoney(ccvAtMonthEnd(projectId, yearMonth, currency, contractEvents)),
      );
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

type ContractEventRow = {
  readonly projectId: string;
  readonly amount: string;
  readonly kind: string;
  readonly effectiveDate: string;
  readonly changeOrderId: string | null;
};

async function loadContractValueEvents(
  context: OrgContext,
  projectIds: readonly string[],
): Promise<readonly ContractEventRow[]> {
  if (projectIds.length === 0) return [];
  const rows = await context.db
    .select({
      projectId: contractValueEvents.projectId,
      amount: contractValueEvents.amount,
      kind: contractValueEvents.kind,
      effectiveDate: contractValueEvents.effectiveDate,
      changeOrderId: contractValueEvents.changeOrderId,
    })
    .from(contractValueEvents)
    .innerJoin(contracts, eq(contractValueEvents.contractId, contracts.id))
    .where(
      and(
        eq(contractValueEvents.organizationId, context.organizationId),
        inArray(contractValueEvents.projectId, [...projectIds]),
        isNull(contracts.archivedAt),
        ne(contracts.status, 'cancelled'),
      ),
    );
  return rows.map((row) => ({
    projectId: row.projectId,
    amount: row.amount,
    kind: row.kind,
    effectiveDate: String(row.effectiveDate).slice(0, 10),
    changeOrderId: row.changeOrderId,
  }));
}

function ccvAtMonthEnd(
  projectId: string,
  yearMonth: string,
  currency: string,
  events: readonly ContractEventRow[],
): MoneyValue {
  const year = Number(yearMonth.slice(0, 4));
  const month = Number(yearMonth.slice(5, 7));
  const end = `${yearMonth}-${String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, '0')}`;
  const filtered: ContractValueEventRecord[] = events
    .filter((event) => event.projectId === projectId && event.effectiveDate <= end)
    .map((event) => ({
      amount: event.amount,
      currency,
      kind: event.kind as ContractValueEventRecord['kind'],
      changeOrderId: event.changeOrderId,
      effectiveDate: event.effectiveDate,
      id: '',
      organizationId: '',
      contractId: '',
      projectId: event.projectId,
    }));
  if (filtered.length === 0) return zeroMoney(currency);
  try {
    return computeCurrentContractValue(filtered, currency);
  } catch {
    return zeroMoney(currency);
  }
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

async function subcontractorLaborFromExpensesAndAp(
  context: OrgContext,
  yearMonth: string,
  currency: string,
  projectIds: readonly string[],
): Promise<Map<string, MoneyValue>> {
  const out = subcontractorLaborFromExpenseLines(
    await loadExpenseContributionsForProjectsInMonth(
      context.db,
      context.organizationId,
      projectIds,
      yearMonth,
    ),
    currency,
    projectIds,
  );

  const rollupMap = await loadRecognizedVendorBillsForProjects(
    context.db,
    context.organizationId,
    projectIds,
    currency,
    { yearMonth },
  );
  for (const projectId of projectIds) {
    const rollup = rollupMap.get(projectId);
    if (!rollup) continue;
    const prior = out.get(projectId) ?? zeroMoney(currency);
    out.set(projectId, roundMoney(addMoney(prior, rollup.total)));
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