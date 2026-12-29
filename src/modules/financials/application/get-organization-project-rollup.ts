import { resolveProjectPopulation, type ProjectPopulationRow } from '../domain/project-population';
import { loadRollupProjectMetas } from '../data/projects.repository';
import {
  displayedPercentString,
  loadDerivedProgressByProject,
} from '@/modules/projects/application/project-progress-mode';
import type { OrgContext } from '@/shared/auth/context';
import type { MoneyValue } from '@/shared/money';
import { compareMoney, zeroMoney } from '@/shared/money';
import { assertPermission, hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { filterRowsByWorkKind } from '../domain/work-kind-filter';
import {
  normalizePricingMode,
  normalizeWorkKind,
  parseWorkKindFilter,
  type PricingMode,
  type WorkKind,
  type WorkKindFilter,
} from '../domain/work-pricing';
import type { ProjectExpenseContribution } from '../domain/cost-aggregation';
import {
  mergeDataConfidence,
  type DataConfidence,
} from '../domain/data-confidence';
import { resolveForecastCostBasis } from '../domain/resolve-forecast-cost-basis';
import { resolveOrgRollupKpiMoneyFields } from '../domain/org-rollup-kpi-money';
import {
  presentOrganizationRollup,
  type OrganizationRollupShowing,
  type OrganizationRollupTotals,
} from '../domain/organization-rollup-page';
import { DEFAULT_PROJECT_PROFITABILITY_MODE } from '@/modules/tenancy/domain/project-profitability-mode';
import type { BusinessProfitabilityAllocationMode } from '../domain/business-profitability-allocation-mode';
import {
  isLiveBusinessProfitabilityAllocationMode,
  shouldIncludeGeneralAllocationInProjectDisplay,
} from '../domain/business-profitability-allocation-mode';
import { resolveBusinessProfitabilityAllocationMode } from './business-profitability-allocation-mode-preference';
import { sumRecognizedBusinessProfitabilityGeneralAllocationsByProject } from './compute-business-profitability-general-allocations';
import {
  loadProjectFinancialsBatch,
  type ProjectForecastMeta,
} from './load-project-financials-batch';

export interface ProjectRollupRow {
  readonly projectId: string;
  readonly name: string;
  readonly status: string;
  readonly workKind: WorkKind;
  readonly pricingMode: PricingMode;
  /** Open-price job - costs in rollup; profit fields stay null. */
  readonly priceNotSet: boolean;
  readonly currency: string;
  readonly originalContract: MoneyValue | null;
  readonly approvedAdditions: MoneyValue | null;
  readonly approvedReductions: MoneyValue | null;
  readonly currentContract: MoneyValue | null;
  readonly pendingChanges: MoneyValue | null;
  readonly invoiced: MoneyValue | null;
  /** GROSS billed (incl. VAT) — AR / collection share only; never revenue. */
  readonly invoicedGross?: MoneyValue | null;
  /** NET collected — primary rollup KPI. */
  readonly paid: MoneyValue | null;
  readonly paidGross?: MoneyValue | null;
  /** NET open AR — primary rollup KPI. */
  readonly outstanding: MoneyValue | null;
  readonly outstandingGross?: MoneyValue | null;
  readonly actualCost: MoneyValue | null;
  readonly laborActual: MoneyValue | null;
  readonly vendorActual: MoneyValue | null;
  readonly overheadActual: MoneyValue | null;
  readonly committedOpen: MoneyValue | null;
  readonly openApPayable: MoneyValue | null;
  readonly expectedRemainingCost: MoneyValue | null;
  readonly estimatedFinalCost: MoneyValue | null;
  readonly assetCapitalActual: MoneyValue | null;
  readonly estimatedProfit: MoneyValue | null;
  readonly marginPercent: string | null;
  readonly actualProfit: MoneyValue | null;
  readonly actualMarginPercent: string | null;
  readonly progressPercent: string | null;
  readonly profitable: boolean | null;
  /** Private agreed NET. Absent when the viewer cannot see private works or there is none. */
  readonly privateAgreedNet?: MoneyValue | null;
  readonly remainingCollectNet?: MoneyValue | null;
  readonly remainingCollectGross?: MoneyValue | null;
  readonly privateUnbilledNet?: MoneyValue | null;
  readonly privateBilledNet?: MoneyValue | null;
  readonly privateCollectedNet?: MoneyValue | null;
  readonly privateOpenNet?: MoneyValue | null;
  /** Portion of private agreed already inside estimated/actual profit. */
  readonly privateIncludedNet?: MoneyValue | null;
  readonly internalValueNet?: MoneyValue | null;
}

export interface OrganizationOpsSummary {
  readonly activeProjectCount: number;
  readonly averageProgressPercent: string | null;
  readonly lossMakingCount: number | null;
  readonly profitableCount: number | null;
}

export interface OrganizationProjectRollupOptions {
  /**
   * Optional row pagination for UI tables.
   * Financial totals / ops always use the full eligible set - never truncated.
   */
  readonly limit?: number;
  readonly offset?: number;
  /**
   * All | Projects | Jobs. Defaults to all (projects + jobs, no double count).
   * Unallocated org costs are reported beside rollup - not affected by this filter.
   */
  readonly workKindFilter?: WorkKindFilter | string | null;
  /**
   * Request-scoped reuse of org expense contributions (dashboard single-load).
   * When set, batch financials skip a second expense query.
   */
  readonly expenseContributions?: readonly ProjectExpenseContribution[];
  /** Profitability display allocation mode; defaults to the viewer's saved preference. */
  readonly businessProfitabilityAllocationMode?: BusinessProfitabilityAllocationMode;
}

export interface OrganizationProjectRollup {
  readonly currency: string;
  readonly workKindFilter: WorkKindFilter;
  /** Display page only. Financial totals use `eligibleRows`. */
  readonly rows: readonly ProjectRollupRow[];
  /** Every base-currency business-results project/job in the selected filter. */
  readonly eligibleRows: readonly ProjectRollupRow[];
  /** 1-based display window: showing `from`–`to` of `total`. */
  readonly showing: OrganizationRollupShowing;
  /**
   * Totals, profit, allocations, and balances for every eligible row.
   * Unallocated org costs are not folded in; callers pass those beside project Actual.
   */
  readonly totals: OrganizationRollupTotals;
  readonly ops: OrganizationOpsSummary;
  /** Projects excluded because their currency differs from org base. */
  readonly excludedForeignCurrencyCount: number;
  /**
   * @deprecated Always 0 - Wave 2 removed the 50-project correctness cap.
   * Kept for UI compatibility; prefer totalEligibleProjectCount.
   */
  readonly truncatedActiveProjectCount: number;
  /** Base-currency business-results projects/jobs in financial totals (before row pagination). */
  readonly totalEligibleProjectCount: number;
  readonly note: string;
  readonly canReadProfit: boolean;
  readonly canReadBilling: boolean;
  readonly canReadCommercial: boolean;
  /**
   * Worst-of project DATA CONFIDENCE across eligible rows (FX exclusions included).
   * Unallocated org remainder is applied by callers that know the expense layer.
   */
  readonly dataConfidence: {
    readonly level: 'high' | 'medium' | 'needs_data';
    readonly reasons: readonly string[];
  };
  /** Per-project time entries missing employer/labor cost (for dashboard UX). */
  readonly projectMissingCostSignals: readonly {
    readonly projectId: string;
    readonly projectName: string;
    readonly missingCostEntryCount: number;
  }[];
  readonly openPriceProjectCount: number;
  readonly pricedProjectCount: number;
}


/**
 * Request-scoped memo for identical default rollups.
 * Today inbox collectors previously ran getOrganizationProjectRollup twice in
 * parallel (over-budget + early warnings) on the same OrgContext — doubling
 * the heaviest path on every /today navigation.
 */
const rollupMemoByContext = new WeakMap<
  OrgContext,
  Map<string, Promise<OrganizationProjectRollup>>
>();

function rollupMemoKey(options: OrganizationProjectRollupOptions): string | null {
  // Expense-reuse options are identity-sensitive; do not share those entries.
  if (options.expenseContributions) return null;
  return JSON.stringify({
    limit: options.limit ?? null,
    offset: options.offset ?? null,
    workKindFilter: options.workKindFilter ?? null,
    businessProfitabilityAllocationMode: options.businessProfitabilityAllocationMode ?? null,
  });
}

/**
 * Org-level project/job comparison for reporting (docs 29, 46).
 * Never mixes currencies. Profit only when PROJECT_PROFIT_READ is held.
 * Does not label anything as Revenue. VAT is not profit.
 * Actual / Committed / Forecast stay separate on cost fields.
 *
 * All base-currency business-results projects and jobs are included (filterable).
 * Optional limit/offset only pages the returned `rows` array.
 * `eligibleRows` and `totals` always cover every eligible project.
 *
 * Uses set-based batch loads (not per-project getProjectFinancials) while
 * composing each row with the same financial formulas.
 */
export async function getOrganizationProjectRollup(
  context: OrgContext,
  options: OrganizationProjectRollupOptions = {},
): Promise<OrganizationProjectRollup> {
  const allocationMode =
    options.businessProfitabilityAllocationMode ??
    (await resolveBusinessProfitabilityAllocationMode(context));
  const resolvedOptions = { ...options, businessProfitabilityAllocationMode: allocationMode };
  const memoKey = rollupMemoKey(resolvedOptions);
  if (memoKey) {
    let byKey = rollupMemoByContext.get(context);
    if (!byKey) {
      byKey = new Map();
      rollupMemoByContext.set(context, byKey);
    }
    const existing = byKey.get(memoKey);
    if (existing) return existing;
    const pending = computeOrganizationProjectRollup(context, resolvedOptions);
    byKey.set(memoKey, pending);
    return pending;
  }
  return computeOrganizationProjectRollup(context, resolvedOptions);
}

async function computeOrganizationProjectRollup(
  context: OrgContext,
  options: OrganizationProjectRollupOptions,
): Promise<OrganizationProjectRollup> {
  assertPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ);

  const currency = context.organization.baseCurrency;
  const canProfit = hasPermission(context, PERMISSIONS.PROJECT_PROFIT_READ);
  const canBilling = hasPermission(context, PERMISSIONS.BILLING_READ);
  const canCommercial = hasPermission(context, PERMISSIONS.CONTRACTS_READ);
  const workKindFilter = parseWorkKindFilter(options.workKindFilter);

  const rollupMetas = await loadRollupProjectMetas(context.db, context.organizationId);
  const populationRows: (ProjectPopulationRow & { readonly id: string })[] = rollupMetas.map(
    (meta) => ({
      id: meta.id,
      status: meta.status,
      archivedAt: meta.archivedAt,
      startDate: meta.startDate,
      actualEndDate: meta.actualEndDate,
      hasFinancialHistory: meta.hasFinancialHistory,
    }),
  );
  const businessResultIds = new Set(
    resolveProjectPopulation(populationRows, 'business_results'),
  );
  const activeOperationsIds = new Set(
    resolveProjectPopulation(populationRows, 'active_operations'),
  );

  const projectRows = rollupMetas.filter((meta) => businessResultIds.has(meta.id));
  const byId = new Map(
    projectRows.map((row) => [
      row.id,
      {
        id: row.id,
        name: row.name,
        status: row.status,
        currency: row.currency,
        progressPercent: row.progressPercent,
        progressSource: row.progressSource,
        expectedRemainingCostAmount: row.expectedRemainingCostAmount,
        workKind: row.workKind,
        pricingMode: row.pricingMode,
      },
    ]),
  );
  const taskProgressIds = projectRows
    .filter((row) => row.progressSource === 'tasks')
    .map((row) => row.id);
  const derivedProgress = await loadDerivedProgressByProject(
    context.db,
    context.organizationId,
    taskProgressIds,
  );
  let excludedForeignCurrencyCount = 0;
  let progressSum = 0;
  let progressCount = 0;

  const eligibleIds: string[] = [];
  const forecastByProject = new Map<string, ProjectForecastMeta>();
  for (const meta of projectRows) {
    const projectCurrency = (meta.currency ?? currency).toUpperCase();
    if (projectCurrency !== currency.toUpperCase()) {
      excludedForeignCurrencyCount += 1;
      continue;
    }
    eligibleIds.push(meta.id);
    forecastByProject.set(meta.id, {
      currency: projectCurrency,
      expectedRemainingCostAmount: meta.expectedRemainingCostAmount,
      workKind: meta.workKind,
      pricingMode: meta.pricingMode,
    });
  }
  const { listWarrantyWorkOrderIdsForOrg } = await import('./warranty-cost');
  const warrantyWorkOrderIds = await listWarrantyWorkOrderIdsForOrg(context);
  for (let index = eligibleIds.length - 1; index >= 0; index -= 1) {
    if (warrantyWorkOrderIds.has(eligibleIds[index]!)) eligibleIds.splice(index, 1);
  }

  const allocationMode = options.businessProfitabilityAllocationMode ?? 'direct_only';
  let overrideGeneralAllocationByProject: ReadonlyMap<string, MoneyValue> | undefined;
  const omitGeneralAllocation = allocationMode === 'direct_only';
  if (isLiveBusinessProfitabilityAllocationMode(allocationMode)) {
    overrideGeneralAllocationByProject =
      await sumRecognizedBusinessProfitabilityGeneralAllocationsByProject(
        context,
        allocationMode,
        eligibleIds,
      );
  }
  const projectProfitabilityDisplayMode = shouldIncludeGeneralAllocationInProjectDisplay(
    allocationMode,
  )
    ? 'include_general'
    : 'direct';

  const batchIds = [...new Set([...eligibleIds, ...warrantyWorkOrderIds])];
  const financialsByProject = await loadProjectFinancialsBatch(
    context,
    batchIds,
    forecastByProject,
    {
      expenseContributions: options.expenseContributions,
      omitGeneralAllocation,
      overrideGeneralAllocationByProject,
      projectProfitabilityDisplayMode,
    },
  );
  const { loadWarrantyCostsForParents, foldWarrantyCostIntoParent } = await import('./warranty-cost');
  const warrantyByParent = await loadWarrantyCostsForParents(
    context,
    eligibleIds,
    async (workOrderId) => financialsByProject.get(workOrderId) ?? null,
  );

  const builtRows: ProjectRollupRow[] = [];
  const projectMissingCostSignals: {
    projectId: string;
    projectName: string;
    missingCostEntryCount: number;
  }[] = [];
  let openPriceProjectCount = 0;
  let pricedProjectCount = 0;
  for (const projectId of eligibleIds) {
    const meta = byId.get(projectId)!;
    const projectCurrency = (meta.currency ?? currency).toUpperCase();
    const rawFinancials = financialsByProject.get(projectId);
    if (!rawFinancials) continue;
    const warrantyCost = warrantyByParent.get(projectId);
    const financials = warrantyCost
      ? foldWarrantyCostIntoParent(rawFinancials, [warrantyCost])
      : rawFinancials;

    const workKind = normalizeWorkKind(financials.workKind ?? meta.workKind);
    const pricingMode = normalizePricingMode(
      financials.pricingMode ?? meta.pricingMode ?? null,
    );
    const priceNotSet = financials.priceNotSet;
    if (priceNotSet) {
      openPriceProjectCount += 1;
    } else if (financials.commercial?.currentContractValue != null) {
      pricedProjectCount += 1;
    }

    const missingCostPartial = financials.coverage.partials?.find(
      (partial) => partial.reason === 'workforce_entries_missing_cost',
    );
    if ((missingCostPartial?.count ?? 0) > 0) {
      projectMissingCostSignals.push({
        projectId,
        projectName: meta.name,
        missingCostEntryCount: missingCostPartial?.count ?? 0,
      });
    }

    const originalContract = canCommercial
      ? (financials.commercial?.originalContractValue ?? null)
      : null;
    const approvedAdditions = canCommercial
      ? (financials.commercial?.approvedAdditions ?? null)
      : null;
    const approvedReductions = canCommercial
      ? (financials.commercial?.approvedReductions ?? null)
      : null;
    // Open-price: do not surface a fake zero contract as revenue basis.
    const currentContract =
      canCommercial && !priceNotSet
        ? (financials.commercial?.currentContractValue ?? null)
        : null;
    const privateSlice = financials.privateWorks ?? null;
    const pendingChanges = canCommercial
      ? (financials.commercial?.pendingChanges ?? null)
      : null;
    const profitabilityMode =
      financials.projectProfitabilityMode ?? DEFAULT_PROJECT_PROFITABILITY_MODE;
    const rollupForecastFinalCost = resolveForecastCostBasis(
      profitabilityMode,
      financials.cost,
    ).primaryForecastFinalCost;
    // N-002: withhold partial/unavailable KPIs — never map denied slices to zeroMoney.
    const kpiMoney = resolveOrgRollupKpiMoneyFields({
      kpiAvailability: financials.kpiAvailability,
      canBilling,
      canProfit,
      priceNotSet,
      invoiced: financials.billing.netInvoiced,
      invoicedGross: financials.billing.invoiced,
      paid: financials.billing.netPaid,
      paidGross: financials.billing.paid,
      outstanding: financials.billing.netOutstanding,
      outstandingGross: financials.billing.outstanding,
      actualCost: financials.cost.actualCostToDate,
      laborActual: financials.cost.laborActual,
      vendorActual: financials.cost.vendorActual,
      overheadActual: financials.cost.overheadActual,
      committedOpen: financials.cost.committedOpen,
      openApPayable: financials.cost.openApPayable,
      expectedRemainingCost: financials.cost.expectedRemainingCost,
      estimatedFinalCost: rollupForecastFinalCost,
      assetCapitalActual: financials.cost.byFamily.assetCapital,
      estimatedProfit: financials.profit?.estimatedProfit ?? null,
      marginPercent: financials.profit?.marginPercent ?? null,
      actualProfit: financials.profit?.actualProfit ?? null,
      actualMarginPercent: financials.profit?.actualMarginPercent ?? null,
    });
    // Open-price / withheld forecast margin: never count as loss-making.
    const profitable =
      kpiMoney.estimatedProfit == null
        ? null
        : compareMoney(kpiMoney.estimatedProfit, zeroMoney(currency)) > 0
          ? true
          : compareMoney(kpiMoney.estimatedProfit, zeroMoney(currency)) < 0
            ? false
            : null;

    builtRows.push({
      projectId,
      name: meta.name,
      status: meta.status,
      workKind,
      pricingMode,
      priceNotSet,
      currency: projectCurrency,
      originalContract: priceNotSet ? null : originalContract,
      approvedAdditions: priceNotSet ? null : approvedAdditions,
      approvedReductions: priceNotSet ? null : approvedReductions,
      currentContract,
      pendingChanges: priceNotSet ? null : pendingChanges,
      invoiced: kpiMoney.invoiced,
      invoicedGross: kpiMoney.invoicedGross,
      paid: kpiMoney.paid,
      paidGross: kpiMoney.paidGross,
      outstanding: kpiMoney.outstanding,
      outstandingGross: kpiMoney.outstandingGross,
      actualCost: kpiMoney.actualCost,
      laborActual: kpiMoney.laborActual,
      vendorActual: kpiMoney.vendorActual,
      overheadActual: kpiMoney.overheadActual,
      committedOpen: kpiMoney.committedOpen,
      openApPayable: kpiMoney.openApPayable,
      expectedRemainingCost: kpiMoney.expectedRemainingCost,
      estimatedFinalCost: kpiMoney.estimatedFinalCost,
      assetCapitalActual: kpiMoney.assetCapitalActual,
      estimatedProfit: kpiMoney.estimatedProfit,
      marginPercent: kpiMoney.marginPercent,
      actualProfit: kpiMoney.actualProfit,
      actualMarginPercent: kpiMoney.actualMarginPercent,
      progressPercent:
        meta.progressSource === 'tasks'
          ? displayedPercentString(derivedProgress.get(projectId) ?? null)
          : meta.progressPercent,
      profitable,
      privateAgreedNet: privateSlice?.agreedNet ?? null,
      remainingCollectNet: financials.remainingCollect?.net ?? null,
      remainingCollectGross: financials.remainingCollect?.gross ?? null,
      privateUnbilledNet: privateSlice?.unbilledNet ?? null,
      privateBilledNet: privateSlice?.netInvoiced ?? null,
      privateCollectedNet: privateSlice?.netPaid ?? null,
      privateOpenNet: privateSlice?.netOutstanding ?? null,
      privateIncludedNet: privateSlice?.includedInInternalValue ? privateSlice.agreedNet : null,
      internalValueNet: privateSlice?.internalValueNet ?? null,
    });
  }

  const allRows = filterRowsByWorkKind(builtRows, workKindFilter);

  const projectConfidences: DataConfidence[] = [];
  for (const projectId of eligibleIds) {
    const financials = financialsByProject.get(projectId);
    if (!financials?.dataConfidence) continue;
    projectConfidences.push({
      level: financials.dataConfidence.level,
      reasons: financials.dataConfidence.reasons as DataConfidence['reasons'],
    });
  }
  if (excludedForeignCurrencyCount > 0) {
    projectConfidences.push({
      level: 'medium',
      reasons: ['foreign_currency_excluded'],
    });
  }
  const dataConfidence = mergeDataConfidence(projectConfidences);

  for (const row of allRows) {
    if (row.progressPercent != null && row.progressPercent !== '') {
      const parsed = Number(row.progressPercent);
      if (Number.isFinite(parsed)) {
        progressSum += parsed;
        progressCount += 1;
      }
    }
  }

  allRows.sort((a, b) => {
    if (canProfit && a.profitable !== b.profitable) {
      if (a.profitable === false) return -1;
      if (b.profitable === false) return 1;
    }
    return a.name.localeCompare(b.name);
  });

  const lossMakingCount = canProfit
    ? allRows.filter((row) => row.profitable === false).length
    : null;
  const profitableCount = canProfit
    ? allRows.filter((row) => row.profitable === true).length
    : null;

  const activeProjectCount = allRows.filter((row) =>
    activeOperationsIds.has(row.projectId),
  ).length;

  const presented = presentOrganizationRollup(allRows, {
    currency,
    offset: options.offset,
    limit: options.limit,
    canReadCommercial: canCommercial,
  });

  return {
    currency,
    workKindFilter,
    rows: presented.rows,
    eligibleRows: presented.eligibleRows,
    showing: presented.showing,
    totals: presented.totals,
    ops: {
      /** Active operations only — same work-kind filter as rollup rows. */
      activeProjectCount,
      averageProgressPercent:
        progressCount > 0 ? (progressSum / progressCount).toFixed(1) : null,
      lossMakingCount,
      profitableCount,
    },
    excludedForeignCurrencyCount,
    truncatedActiveProjectCount: 0,
    totalEligibleProjectCount: allRows.length,
    note: 'Amounts use organization base currency only. VAT is not treated as profit. Actual, Committed and Forecast stay labelled separately. Incomplete cost coverage is disclosed per project financials. Org totals include every base-currency business-results project and job in the selected All/Projects/Jobs filter (completed, on hold, and archived with results stay in cumulative totals). limit/offset pages the displayed rows only and never the totals. Open-price jobs contribute costs but not profit. Unallocated organization costs are reported beside rollup totals, never inside project profit.',
    canReadProfit: canProfit,
    canReadBilling: canBilling,
    canReadCommercial: canCommercial,
    dataConfidence,
    projectMissingCostSignals,
    openPriceProjectCount,
    pricedProjectCount,
  };
}
