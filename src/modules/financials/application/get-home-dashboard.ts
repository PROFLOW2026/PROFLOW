import {
  areEmployeeMonthCostsAvailable,
  hasWorkforceLaborData,
  mergeResidualTimeAndMonthlyAllocatedLabor,
  sumMonthlyAllocatedLaborByProject,
  sumOrganizationProjectLaborCoverage,
  sumTimeLaborPeriodReconciliation,
} from '@/modules/workforce';
import { getOrganizationApPayables } from '@/modules/ap';
import { loadAllPayrollCashSnapshots } from '../data/month-cash-flow.repository';
import {
  composeMonthCashFlowFromBundle,
  getMonthCashFlow,
  loadMonthCashFlowBundle,
} from './get-month-cash-flow';
import { loadHomeMonthlyLedger } from './get-home-monthly-ledger';
import { resolveHomeLedgerStart } from './resolve-home-ledger-start';
import type { HomeMonthlyLedger } from '../domain/home-monthly-ledger';
import { listOpenCustomerBills, type OpenCustomerBill } from '../domain/open-customer-bills';
import type { MonthCashFlow } from '../domain/month-cash-flow';
import { zeroTriplet, type RevenueTriplet } from '@/modules/billing/domain/revenue-position';
import {
  getBusinessProfileKeyForOrg,
  getModuleVisibility,
  getSuggestedDefaultsForOrg,
  getWorkMixForOrg,
  dashboardCardsForPersona,
  personaForBusinessProfile,
  workMixSurfacesJobs,
  type ExperienceDashboardCard,
  type ExperiencePersonaKey,
} from '@/modules/tenancy';
import {
  canUseExperiencePreview,
  resolveExperiencePreview,
} from '@/modules/tenancy/domain/experience-preview';
import { readExperiencePreviewCookie } from '@/modules/tenancy/application/experience-preview';
import type { ExperiencePreviewSelection } from '@/modules/tenancy/domain/experience-preview';
import { serverEnv } from '@/shared/env/server';
import type { CostSourceKey, FinancialCoverage } from '@/modules/financials/domain/types';
import type { OrgContext } from '@/shared/auth/context';
import { endOfMonth, todayInTimeZone, type BusinessDate } from '@/shared/dates';
import { addMoney, fromNumericString, isZeroMoney, money, zeroMoney, type MoneyValue } from '@/shared/money';
import { getOpeningCashBalanceForOrg } from '@/modules/tenancy/application/opening-cash-balance';
import { buildRunningCashPosition, type CashRunningPosition } from '../domain/running-cash-position';
import { getOrganizationCashFlowForecast } from './get-organization-cash-flow-forecast';
import { computeMarginPercent } from '../domain/profit';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import {
  mergeDataConfidence,
  dataConfidenceFromCoverage,
  type DataConfidence,
} from '../domain/data-confidence';
import {
  buildDashboardMissingDataItems,
  resolveDashboardKpiAvailability,
  type DashboardKpiAvailabilityMap,
  type DashboardMissingDataItem,
} from '../domain/dashboard-missing-data';
import { buildFinancialCoverage, mergeCoveragePartials } from '../domain/coverage';
import type { CoveragePartial } from '../domain/types';
import { aggregateProjectCosts } from '../domain/cost-aggregation';
import {
  aggregateOrgCommercial,
  aggregateOrgCost,
  aggregateOrgProfit,
  deriveRecognizedCompanyRevenue,
} from '../domain/aggregate-org-report';
import {
  computeAwaitingAllocationOrganizationCosts,
  sumProjectTouchingExpenseNets,
} from '../domain/org-cost-reconciliation';
import {
  computeBillingPositionFromRows,
  countOverdueFromBillingRows,
  countReconciliationMismatches,
  hasAnyBillingUsage,
  invoicedAmountsFromLoadedRows,
  loadOrganizationBillingRows,
  sumCollectionTripletsFromFacts,
} from '../data/billing.repository';
import { collectionFactsIncludingPrivate } from './private-cash-flow';
import {
  countPendingChanges,
  countUnbilledApprovedChanges,
} from '../data/commercial.repository';
import {
  hasAnyExpenseUsage,
  listUnallocatedBusinessExpenses,
  loadOrganizationExpenseContributions,
  sumExpensesRequiringProjectAllocation,
  sumOrganizationActualCosts,
  sumOrganizationCompanyOnlyExpenses,
  sumOrganizationRecognizedCostPairInDateRange,
} from '../data/expenses.repository';
import {
  countActiveProjects,
  hasAnyProject,
  listRecentActiveProjects,
  loadProjectClientNames,
  type ActiveProjectSummary,
} from '../data/projects.repository';
import { loadProjectPaidCashFacts } from '../data/project-paid-cash.repository';
import { composeProjectPaidCash, type ProjectPaidCash } from '../domain/project-paid-cash';
import { getOrganizationProjectRollup } from './get-organization-project-rollup';
import {
  loadDashboardRecognizedVatAddon,
  sumApOutstandingNet,
} from './load-dashboard-recognized-vat';
import { addVatAddon } from '../domain/recognized-cost-gross';
import type { OrganizationRollupShowing } from '../domain/organization-rollup-page';
import { resolveOrganizationGeneralPoolTotals } from './resolve-organization-general-pool-totals';
import { sumOrganizationOwnerCompanyLabor } from '../data/general-cost-months.repository';
import {
  composeCompanyActualFromOrgTotals,
  composeCompanyProfit,
  shouldSurfaceCompanyActual,
  shouldSurfaceCompanyProfit,
} from '../domain/company-actual';
import { parseWorkKindFilter } from '../domain/work-pricing';
import {
  laborPoolForWorkKindFilter,
  scopeProjectPaidFactsToRollup,
} from '../domain/work-kind-filter';
import {
  buildOrgContractSummary,
  summarizeOrgPrivateWorks,
  withPrivateWorksGross,
  type OrgContractSummary,
  type OrgPrivateWorksSummary,
} from '../domain/dashboard-contract-summary';
import { sumUnbilledBacklogFromProjectRows } from '../domain/management-analytics';
import { loadPrivateBillingNetByProject } from '@/modules/private-works';
import { getDashboardQuickAccessShortcuts } from '@/modules/tenancy/application/dashboard-quick-access';
import type { DashboardQuickAccessDefinition } from '@/modules/tenancy/domain/dashboard-quick-access';
import {
  getBusinessCashPosition,
  type BusinessCashPosition,
} from './get-business-cash-position';
import type { HomeDashboardKpiBreakdown } from '../domain/home-dashboard-kpi-breakdown';
import { resolveHomeDashboardExperience } from '@/modules/tenancy/application/resolve-home-dashboard-experience';
import { filterDashboardCards } from '@/modules/tenancy/domain/experience-ui-registry';
import type { ExperienceUiContext } from '@/modules/tenancy/domain/experience-ui-registry';
import type { DashboardLayoutMode } from '@/modules/tenancy/domain/experience-dashboard-layout';
import type { AllCapabilitiesCardSupplement } from '@/modules/tenancy/domain/experience-dashboard-layout';
import type { ExperienceFamilyKey } from '@/modules/tenancy/domain/experience-family';

export interface DashboardAttention {
  readonly pendingChangesCount: number;
  readonly unbilledApprovedCount: number;
  readonly overdueBillingCount: number;
  /** Billing records with statutory document reconciliation mismatches. */
  readonly reconciliationMismatchCount: number;
}

/** Draft / submitted time in the selected period — not in labor Actual. */
export interface PendingTimeAlert {
  readonly pendingTimeCount: number;
  readonly affectedEmployees: number;
  readonly pendingHours: number;
}

/** Allocated (approved) + unallocated (draft/submitted) = total recorded labor hours. */
export interface LaborReconciliation {
  readonly allocatedHours: number;
  readonly unallocatedHours: number;
  readonly totalHours: number;
}

/**
 * Organization forecast reconciliation across all base-currency active projects.
 * Unallocated business costs are disclosed beside project totals - never forced into profit.
 */
export interface OrganizationForecastSummary {
  readonly totalCurrentContract: MoneyValue;
  /** Null when org Actual is withheld (permission / incomplete KPI — N-002). */
  readonly totalActualProjectCost: MoneyValue | null;
  readonly totalActualProjectCostGross?: MoneyValue | null;
  readonly totalAllocatedOverhead: MoneyValue | null;
  readonly totalAllocatedOverheadGross?: MoneyValue | null;
  readonly totalRemainingCommitments: MoneyValue | null;
  readonly totalExpectedRemaining: MoneyValue | null;
  readonly totalForecastFinalCost: MoneyValue | null;
  readonly totalForecastFinalCostGross?: MoneyValue | null;
  readonly totalActualMargin: MoneyValue | null;
  readonly totalForecastMargin: MoneyValue | null;
  /** Finalized org costs awaiting allocation - not in project Actual / profit. */
  readonly unallocatedBusinessCosts: MoneyValue | null;
  readonly unallocatedBusinessCostsGross?: MoneyValue | null;
  /** Company Actual when a general-cost pool exists (Direct + general; allocation is attribution only). */
  readonly companyActual: MoneyValue | null;
  readonly companyActualGross?: MoneyValue | null;
  /** Recognized revenue − Company Actual; null when revenue or company actual context is unavailable. */
  readonly companyProfit: MoneyValue | null;
  readonly eligibleProjectCount: number;
  readonly excludedForeignCurrencyCount: number;
}

export interface HomeDashboardProjectTableRow {
  readonly projectId: string;
  readonly name: string;
  readonly clientName: string | null;
  readonly currentContract: MoneyValue | null;
  readonly privateAgreedNet: MoneyValue | null;
  readonly actualCost: MoneyValue | null;
  readonly actualProfit: MoneyValue | null;
  readonly marginPercent: string | null;
  readonly remainingCollectNet: MoneyValue | null;
  readonly remainingCollectGross: MoneyValue | null;
  readonly status: string;
}

/** Owner cash forecast from the existing forecast loader plus opening cash. */
export interface HomeCashForecast {
  readonly position: CashRunningPosition;
  readonly openingRecorded: boolean;
  readonly openingAsOf: BusinessDate | null;
  readonly showInflows: boolean;
}

export interface HomeDashboardData {
  readonly isBrandNew: boolean;
  readonly activeProjectCount: number;
  readonly recentProjects: readonly ActiveProjectSummary[];
  /** Display page of active projects. Totals use every eligible project. */
  readonly projectTableRows: readonly HomeDashboardProjectTableRow[];
  /** 1-based window for the project table: showing from–to of total. */
  readonly projectTableShowing: OrganizationRollupShowing;
  /** Org actual profit (sum of project actual margins). */
  readonly actualProfitTotal: MoneyValue | null;
  /** Org profitability % from actual profit / contract value. */
  readonly profitabilityPercent: string | null;
  readonly totalContractValue: MoneyValue | null;
  readonly contractValueCoverage: FinancialCoverage | null;
  readonly totalActualCost: MoneyValue | null;
  readonly totalActualCostGross?: MoneyValue | null;
  readonly costCoverage: FinancialCoverage | null;
  readonly estimatedProfit: MoneyValue | null;
  readonly profitCoverage: FinancialCoverage | null;
  /** Full org forecast rollup (closes Wave 2 Actual-centric home limitation). */
  readonly forecast: OrganizationForecastSummary | null;
  readonly billing: {
    /** Gross customer billing (incl. VAT) — keep for AR / cash context. */
    readonly invoiced: MoneyValue;
    /** NET billed revenue (ex-VAT) — project income / billed KPIs. */
    readonly netInvoiced: MoneyValue;
    readonly paid: MoneyValue;
    readonly netPaid: MoneyValue;
    readonly outstanding: MoneyValue;
    readonly netOutstanding: MoneyValue;
    /** Final bills that still have a balance. Same position as netOutstanding. */
    readonly openBills: readonly OpenCustomerBill[];
  } | null;
  readonly billingCoverage: FinancialCoverage | null;
  readonly organizationSummary: {
    readonly outstanding: MoneyValue;
    readonly netOutstanding: MoneyValue;
    readonly invoicedThisMonth: MoneyValue;
    readonly grossInvoicedThisMonth: MoneyValue;
    readonly collectionsThisMonth: MoneyValue;
    readonly netCollectionsThisMonth: MoneyValue;
    readonly costsThisMonth: MoneyValue;
    readonly grossCostsThisMonth: MoneyValue;
    readonly monthCash: MonthCashFlow;
  } | null;
  readonly attention: DashboardAttention;
  /** Null when the user cannot read workforce or there is nothing pending. */
  readonly pendingTime: PendingTimeAlert | null;
  /** Null when there are no recorded hours in the selected period. */
  readonly laborReconciliation: LaborReconciliation | null;
  readonly canApproveTime: boolean;
  readonly showBilling: boolean;
  readonly showProfit: boolean;
  readonly canCreateProject: boolean;
  readonly canCreateExpense: boolean;
  readonly canReadToday: boolean;
  /**
   * Brand-new empty CTA: which work surface to start with (profile / work mix).
   * Always set so the dashboard empty state stays honest for jobs/service orgs.
   */
  readonly emptyStartKind: 'project' | 'job' | 'work_order';
  /**
   * Profile / work-mix bias for home chrome (empty CTA + attention order).
   * Does not change financial totals.
   */
  readonly preferServiceSurface: boolean;
  /** Org-scope DATA CONFIDENCE (worst-of projects + unallocated / FX). */
  readonly dataConfidence: DataConfidence | null;
  /** Structured gaps for actionable dashboard UX (derived — no extra queries). */
  readonly missingDataItems: readonly DashboardMissingDataItem[];
  readonly kpiAvailability: DashboardKpiAvailabilityMap | null;
  readonly persona: ExperiencePersonaKey;
  readonly dashboardCards: readonly ExperienceDashboardCard[];
  /** Quotes module visible — used for quotePipeline card chrome. */
  readonly showQuotes: boolean;
  /**
   * Total AP outstanding (unpaid vendor bills, base currency).
   * Null when the user lacks AP_READ permission or no AP bills exist.
   */
  readonly apOutstanding: MoneyValue | null;
  readonly apOutstandingNet?: MoneyValue | null;
  /** Organization cash paid / outstanding payables (canonical payment sources). */
  readonly businessCashPosition: BusinessCashPosition | null;
  /** Cash paid and attributed to projects. Null when nothing was paid to a project. */
  readonly projectPaidCash: ProjectPaidCash | null;
  /**
   * The effective month being shown as "YYYY-MM".
   * Defaults to the current month; can be overridden via the `selectedMonth` option.
   */
  readonly selectedMonth: string;
  /** Current organization business month, used by month navigation. */
  readonly currentMonth: string;
  /**
   * Work-kind filter active during this load — preserved in month-navigation links.
   * Null / "all" means no filter.
   */
  readonly workKindFilter: string | null;
  /** Four-card organization contract breakdown (original / approved / total / remaining). */
  readonly contractSummary: OrgContractSummary | null;
  /**
   * Private works beside the client contract. Null when there is no private agreed value.
   * Profit amounts already include this revenue. Do not add it again.
   */
  readonly privateWorks: OrgPrivateWorksSummary | null;
  /** Net billed used for contract «יתרה לחיוב» (includes owner slim path). */
  readonly contractNetInvoiced: MoneyValue | null;
  /** Resolved quick-access shortcuts for the signed-in user. */
  readonly quickAccessShortcuts: readonly DashboardQuickAccessDefinition[];
  readonly experienceFamily: ExperienceFamilyKey | null;
  readonly dashboardLayoutMode: DashboardLayoutMode;
  readonly allCapabilitiesSupplements: readonly AllCapabilitiesCardSupplement[];
  readonly experienceUiContext: ExperienceUiContext;
  /** Preloaded operands for KPI detail modals (same values as dashboard KPIs). */
  readonly kpiBreakdown: HomeDashboardKpiBreakdown | null;
  /**
   * Running cash over the existing forecast. Null when the user cannot read
   * project financials, or on the empty-org dashboard.
   */
  readonly cashForecast: HomeCashForecast | null;
  /** One row per month from January 2026 through the current month. */
  readonly monthlyLedger: HomeMonthlyLedger | null;
}

export interface HomeDashboardOptions {
  /** All | Projects | Jobs for forecast / rollup scope. Default: all. */
  readonly workKindFilter?: string | null;
  /**
   * Month to show for the `organizationSummary` KPIs (costsThisMonth / invoicedThisMonth).
   * Format: "YYYY-MM". Defaults to the current month when omitted or invalid.
   */
  readonly selectedMonth?: string | null;
  /**
   * When set, skip the request cookie. Cached dashboard loads must pass
   * `actual` because `cookies()` cannot run inside `unstable_cache`.
   */
  readonly previewSelection?: ExperiencePreviewSelection;
}

function emptyMonthCash(currency: string, collections?: RevenueTriplet | null): MonthCashFlow {
  const displayCollections = collections ?? zeroTriplet(currency);
  const zero = zeroTriplet(currency);
  return {
    collectionsActual: displayCollections.gross,
    paidActual: zeroMoney(currency),
    expectedOutgoing: zeroMoney(currency),
    netCash: displayCollections.gross,
    forecastAfterRemaining: displayCollections.gross,
    paidLines: [],
    expectedLines: [],
    display: {
      collections: displayCollections,
      paid: zero,
      expected: zero,
      netCash: displayCollections,
      forecast: displayCollections,
    },
  };
}

export async function getHomeDashboard(
  context: OrgContext,
  options: HomeDashboardOptions = {},
): Promise<HomeDashboardData> {
  const currency = context.organization.baseCurrency;
  const today = todayInTimeZone(context.organization.timezone);

  // Resolve effective month — default to current, allow override via options.
  const rawSelectedMonth =
    options.selectedMonth && /^\d{4}-\d{2}$/.test(options.selectedMonth)
      ? options.selectedMonth
      : null;
  const effectiveSelectedMonth = rawSelectedMonth ?? today.slice(0, 7);
  const monthStart = `${effectiveSelectedMonth}-01` as BusinessDate;
  const monthEnd = endOfMonth(monthStart);
  const ledgerStart = await resolveHomeLedgerStart(context);
  const sharedFrom = monthStart < ledgerStart ? monthStart : ledgerStart;
  const sharedTo = monthEnd > today ? monthEnd : today;

  const canReadFinancials = hasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ);
  const canReadBilling = hasPermission(context, PERMISSIONS.BILLING_READ);
  const canReadProfit = hasPermission(context, PERMISSIONS.PROJECT_PROFIT_READ);
  const canReadContracts = hasPermission(context, PERMISSIONS.CONTRACTS_READ);
  const canCreateProject = hasPermission(context, PERMISSIONS.PROJECTS_CREATE);
  const canCreateExpense = hasPermission(context, PERMISSIONS.EXPENSES_CREATE);
  const canReadToday = hasPermission(context, PERMISSIONS.COMMAND_CENTER_READ);
  const canReadExpenses = hasPermission(context, PERMISSIONS.EXPENSES_READ);
  const canCreateService = hasPermission(context, PERMISSIONS.SERVICE_MANAGE);
  const canReadAp = hasPermission(context, PERMISSIONS.AP_READ);
  const canReadWorkforce = hasPermission(context, PERMISSIONS.WORKFORCE_READ);
  const canApproveTime = hasPermission(context, PERMISSIONS.TIME_APPROVE);

  const { canManageWorkforceCost } = await import(
    '@/modules/workforce/application/workforce-cost-authz'
  );
  if (canManageWorkforceCost(context)) {
    const { ensureOpenCompanyLaborFreshForOrg } = await import(
      '@/modules/workforce/application/ensure-open-monthly-labor-fresh'
    );
    await ensureOpenCompanyLaborFreshForOrg(context);
  }

  const [workMix, suggestedDefaults, modules, businessProfileKey, previewSelection] =
    await Promise.all([
      getWorkMixForOrg(context),
      getSuggestedDefaultsForOrg(context.db, context.organizationId),
      getModuleVisibility(context),
      getBusinessProfileKeyForOrg(context.db, context.organizationId),
      options.previewSelection ?? readExperiencePreviewCookie(),
    ]);

  const env = serverEnv();
  const previewAllowed = canUseExperiencePreview(
    context.roleKeys,
    env.APP_ENV,
    env.PF_EXPERIENCE_PREVIEW,
  );
  const preview = resolveExperiencePreview(previewAllowed ? previewSelection : 'actual');
  const effectiveProfileKey =
    preview.active && preview.profileKey ? preview.profileKey : businessProfileKey;
  const persona = personaForBusinessProfile(effectiveProfileKey);
  const effectiveModules =
    preview.active && preview.modules ? preview.modules : modules;
  const effectiveWorkMix =
    preview.active && preview.workMix != null ? preview.workMix : workMix;
  const effectiveSuggestedDefaults =
    preview.active && preview.suggestedDefaults
      ? preview.suggestedDefaults
      : suggestedDefaults;
  const showQuotes = Boolean(effectiveModules.quotes);
  const jobsReachable =
    Boolean(effectiveModules.jobs) || workMixSurfacesJobs(effectiveWorkMix);
  const serviceReachable = Boolean(effectiveModules.service) && canCreateService;
  const preferServiceSurface = Boolean(effectiveSuggestedDefaults?.preferServiceSurface);
  const quickAccessShortcutsPromise = getDashboardQuickAccessShortcuts(context, modules);
  const experienceSlice = await resolveHomeDashboardExperience(context, {
    effectiveProfileKey: effectiveProfileKey,
    effectiveWorkMix,
    preferServiceSurface,
  });
  const dashboardCards = filterDashboardCards(
    dashboardCardsForPersona(persona),
    experienceSlice.experienceUiContext,
  );
  const parsedWorkKindFilter = parseWorkKindFilter(options.workKindFilter);
  let emptyStartKind: 'project' | 'job' | 'work_order' = 'project';
  if (
    serviceReachable &&
    canCreateProject &&
    (effectiveSuggestedDefaults?.preferServiceSurface ||
      effectiveSuggestedDefaults?.defaultWorkKind === 'work_order')
  ) {
    emptyStartKind = 'work_order';
  } else if (
    canCreateProject &&
    jobsReachable &&
    (effectiveWorkMix === 'jobs' ||
      effectiveSuggestedDefaults?.defaultWorkKind === 'job' ||
      effectiveSuggestedDefaults?.defaultWorkKind === 'work_order')
  ) {
    emptyStartKind = 'job';
  }

  // Full organization billing, started before the rollup so the rollup groups
  // these rows instead of reading the same table again. A work-kind scope does
  // not start this: the scoped project set is not the organization total.
  const sharedOrgBillingPromise =
    canReadBilling && parsedWorkKindFilter === 'all'
      ? loadOrganizationBillingRows(context.db, context.organizationId)
      : null;

  // Kick off org financial rollup in parallel with existence probes.
  // Brand-new orgs discard the result - empty rollup is cheap; warm path saves a full wave.
  const orgExpenseContributionsPromise =
    canReadFinancials && canReadExpenses
      ? loadOrganizationExpenseContributions(context.db, context.organizationId)
      : Promise.resolve(
          [] as Awaited<ReturnType<typeof loadOrganizationExpenseContributions>>,
        );

  const rollupPromise = canReadFinancials
    ? orgExpenseContributionsPromise.then((expenseContributions) =>
        getOrganizationProjectRollup(context, {
          workKindFilter: options.workKindFilter,
          expenseContributions,
        }),
      )
    : Promise.resolve(null);

  const expenseLayerPromise = canReadFinancials
    ? collectOrgExpenseLayer(context, currency, orgExpenseContributionsPromise)
    : Promise.resolve(null);

  const [
    hasProjects,
    hasExpenses,
    hasBilling,
    activeProjectCount,
    recentProjects,
    pendingChangesCount,
    unbilledApprovedCount,
    rollup,
    expenseLayer,
    timeLaborPeriod,
  ] = await Promise.all([
    hasAnyProject(context.db, context.organizationId),
    hasAnyExpenseUsage(context.db, context.organizationId),
    hasAnyBillingUsage(context.db, context.organizationId),
    countActiveProjects(context.db, context.organizationId, parsedWorkKindFilter),
    listRecentActiveProjects(
      context.db,
      context.organizationId,
      6,
      parsedWorkKindFilter,
    ),
    canReadContracts
      ? countPendingChanges(context.db, context.organizationId, parsedWorkKindFilter)
      : Promise.resolve(0),
    canReadContracts
      ? countUnbilledApprovedChanges(
          context.db,
          context.organizationId,
          parsedWorkKindFilter,
        )
      : Promise.resolve(0),
    rollupPromise,
    expenseLayerPromise,
    canReadWorkforce
      ? sumTimeLaborPeriodReconciliation(
          context.db,
          context.organizationId,
          monthStart,
          monthEnd,
          null,
          parsedWorkKindFilter,
        )
      : Promise.resolve(null),
  ]);

  const pendingTime: PendingTimeAlert | null =
    timeLaborPeriod && timeLaborPeriod.pendingTimeCount > 0
      ? {
          pendingTimeCount: timeLaborPeriod.pendingTimeCount,
          affectedEmployees: timeLaborPeriod.affectedEmployees,
          pendingHours: timeLaborPeriod.pendingHours,
        }
      : null;
  const laborReconciliation: LaborReconciliation | null = timeLaborPeriod
    ? laborPoolForWorkKindFilter({
        filter: parsedWorkKindFilter,
        allocatedHours: timeLaborPeriod.allocatedHours,
        pendingHours: timeLaborPeriod.pendingHours,
      })
    : null;

  const isBrandNew = !hasProjects && !hasExpenses && !hasBilling;

  const quickAccessShortcuts = await quickAccessShortcutsPromise;

  if (isBrandNew) {
    await sharedOrgBillingPromise;
    return {
      isBrandNew: true,
      activeProjectCount,
      recentProjects,
      contractSummary: null,
      privateWorks: null,
      contractNetInvoiced: null,
      quickAccessShortcuts,
      projectTableRows: [],
      projectTableShowing: { from: 0, to: 0, total: 0 },
      actualProfitTotal: null,
      profitabilityPercent: null,
      totalContractValue: null,
      contractValueCoverage: null,
      totalActualCost: null,
      costCoverage: null,
      estimatedProfit: null,
      profitCoverage: null,
      forecast: null,
      billing: null,
      billingCoverage: null,
      organizationSummary: null,
      attention: {
        pendingChangesCount,
        unbilledApprovedCount,
        overdueBillingCount: 0,
        reconciliationMismatchCount: 0,
      },
      pendingTime,
      laborReconciliation,
      canApproveTime,
      showBilling: false,
      showProfit: false,
      canCreateProject,
      canCreateExpense,
      canReadToday,
      emptyStartKind,
      preferServiceSurface,
      dataConfidence: null,
      missingDataItems: [],
      kpiAvailability: null,
      persona,
      dashboardCards,
      showQuotes,
      apOutstanding: null,
      businessCashPosition: null,
      projectPaidCash: null,
      selectedMonth: effectiveSelectedMonth,
      currentMonth: today.slice(0, 7),
      workKindFilter: options.workKindFilter ?? null,
      kpiBreakdown: null,
      cashForecast: null,
      experienceFamily: experienceSlice.experienceFamily,
      dashboardLayoutMode: experienceSlice.dashboardLayoutMode,
      allCapabilitiesSupplements: experienceSlice.allCapabilitiesSupplements,
      experienceUiContext: experienceSlice.experienceUiContext,
      monthlyLedger: null,
    };
  }

  const cashForecastPromise = canReadFinancials
    ? loadOwnerCashForecast(context)
    : Promise.resolve(null);

  const wantBilling = canReadBilling && hasBilling;
  const wantMonthInvoiced =
    parsedWorkKindFilter === 'all' && canReadFinancials && wantBilling;
  const wantMonthCosts =
    parsedWorkKindFilter === 'all' &&
    canReadFinancials &&
    (wantBilling || hasExpenses);
  const wantMonthCollections =
    parsedWorkKindFilter === 'all' && canReadFinancials && wantBilling;

  const scopedProjectIds =
    parsedWorkKindFilter !== 'all' && rollup
      ? rollup.eligibleRows.map((row) => row.projectId)
      : undefined;
  const billingLoadOptions =
    scopedProjectIds !== undefined ? { projectIds: scopedProjectIds } : {};

  const collectionFactsPromise =
    canReadBilling && canReadFinancials
      ? collectionFactsIncludingPrivate(context, currency, sharedFrom, sharedTo)
      : Promise.resolve(null);

  const [
    sharedOrgBilling,
    billingRowsScoped,
    recognizedCosts,
    collectionFacts,
    generalPoolTotals,
    ownerCompanyLaborRaw,
    apPayablesSummary,
  ] = await Promise.all([
    sharedOrgBillingPromise ?? Promise.resolve(null),
    wantBilling && !sharedOrgBillingPromise
      ? loadOrganizationBillingRows(context.db, context.organizationId, billingLoadOptions)
      : Promise.resolve(null),
    wantMonthCosts
      ? sumOrganizationRecognizedCostPairInDateRange(
          context.db,
          context.organizationId,
          currency,
          monthStart,
          monthEnd,
        )
      : Promise.resolve(null),
    collectionFactsPromise,
    canReadFinancials
      ? resolveOrganizationGeneralPoolTotals(context)
      : Promise.resolve(null),
    canReadFinancials
      ? sumOrganizationOwnerCompanyLabor(context.db, context.organizationId, currency)
      : Promise.resolve(null),
    canReadAp
      ? getOrganizationApPayables(context, { currency })
      : Promise.resolve(null),
  ]);

  const billingRows = wantBilling ? (sharedOrgBilling ?? billingRowsScoped) : null;
  const monthInvoiced =
    wantMonthInvoiced && billingRows
      ? invoicedAmountsFromLoadedRows(billingRows, currency, monthStart, monthEnd)
      : null;
  const invoicedThisMonth = monthInvoiced?.net ?? null;
  const grossInvoicedThisMonth = monthInvoiced?.gross ?? null;
  const collectionTriplet =
    wantMonthCollections && collectionFacts
      ? sumCollectionTripletsFromFacts(collectionFacts, currency, monthStart, monthEnd)
      : null;

  const costsThisMonth = recognizedCosts?.net ?? null;
  const grossCostsThisMonth = recognizedCosts?.gross ?? null;
  const collectionsThisMonth = collectionTriplet?.gross ?? null;
  const netCollectionsThisMonth = collectionTriplet?.net ?? null;

  // Derive AP outstanding KPI: non-null only when AP bills exist in base currency.
  const apOutstanding: MoneyValue | null =
    apPayablesSummary && apPayablesSummary.bills.length > 0
      ? money(apPayablesSummary.outstanding, apPayablesSummary.currency)
      : null;
  const apOutstandingNet: MoneyValue | null =
    apPayablesSummary && apOutstanding
      ? await sumApOutstandingNet(context, apPayablesSummary.bills, currency)
      : null;

  const [businessCashPosition, projectPaidCash] = await Promise.all([
    canReadFinancials || canReadAp
      ? getBusinessCashPosition(context, { apPayables: apPayablesSummary })
      : Promise.resolve(null),
    canReadFinancials
      ? loadProjectPaidCashFacts(context.db, context.organizationId, currency).then((facts) =>
          composeProjectPaidCash(
            scopeProjectPaidFactsToRollup(
              facts,
              parsedWorkKindFilter,
              rollup?.eligibleRows.map((row) => row.projectId) ?? [],
            ),
            currency,
          ),
        )
      : Promise.resolve(null),
  ]);

  const payrollSnapshotsPromise = canReadFinancials
    ? loadAllPayrollCashSnapshots(context.db, context.organizationId, currency)
    : Promise.resolve([]);
  const sharedCashBundlePromise = canReadFinancials
    ? loadMonthCashFlowBundle(
        context,
        { from: sharedFrom, to: sharedTo },
        { payrollSnapshots: payrollSnapshotsPromise },
      )
    : Promise.resolve(null);

  const [sharedCashBundle, payrollSnapshots, reconciliationMismatchCount, clientNames] =
    await Promise.all([
    sharedCashBundlePromise,
    payrollSnapshotsPromise,
    canReadBilling
      ? countReconciliationMismatches(context.db, context.organizationId)
      : Promise.resolve(0),
    rollup && canReadFinancials
      ? loadProjectClientNames(
          context.db,
          context.organizationId,
          rollup.eligibleRows.map((row) => row.projectId),
        )
      : Promise.resolve(new Map<string, string | null>()),
  ]);

  const monthCash =
    parsedWorkKindFilter === 'all' && sharedCashBundle
      ? composeMonthCashFlowFromBundle(sharedCashBundle, {
          from: monthStart,
          to: monthEnd,
          collectionsActual: collectionsThisMonth ?? zeroMoney(currency),
          collectionsDisplay: collectionTriplet ?? undefined,
        })
      : parsedWorkKindFilter === 'all' && canReadAp
        ? await getMonthCashFlow(context, {
            from: monthStart,
            to: monthEnd,
            collectionsActual: collectionsThisMonth ?? zeroMoney(currency),
            collectionsDisplay: collectionTriplet ?? undefined,
          })
        : null;

  // Derive overdue from the billing rows already loaded - avoid a second full org load.
  const overdueBillingCount = billingRows
    ? countOverdueFromBillingRows(billingRows, today)
    : 0;

  const costCoverageBundle = expenseLayer?.coverage ?? null;
  const unallocatedBusinessCosts = expenseLayer?.unallocatedBusinessCosts ?? null;

  let totalContractValue: MoneyValue | null = null;
  let contractSummary: OrgContractSummary | null = null;
  let contractValueCoverage: FinancialCoverage | null = null;
  let totalActualCost: MoneyValue | null = null;
  let totalActualCostGross: MoneyValue | null = null;
  let costCoverage: FinancialCoverage | null = null;
  let profitCoverage: FinancialCoverage | null = null;
  let estimatedProfit: MoneyValue | null = null;
  let forecast: OrganizationForecastSummary | null = null;
  let orgCommercial: ReturnType<typeof aggregateOrgCommercial> | null = null;
  let kpiBreakdown: HomeDashboardKpiBreakdown | null = null;

  if (rollup) {
    const commercial = rollup.canReadCommercial
      ? aggregateOrgCommercial(rollup.eligibleRows, currency)
      : null;
    orgCommercial = commercial;
    const cost = aggregateOrgCost(rollup.eligibleRows, currency, {
      unallocatedBusinessCosts,
    });
    const profitability = rollup.canReadProfit
      ? aggregateOrgProfit(rollup.eligibleRows, currency)
      : null;

    if (commercial && rollup.totalEligibleProjectCount > 0) {
      totalContractValue = commercial.current.value;
      if (rollup.excludedForeignCurrencyCount > 0) {
        contractValueCoverage = buildFinancialCoverage([], new Date(), [
          {
            reason: 'foreign_currency_contracts_excluded',
            count: rollup.excludedForeignCurrencyCount,
          },
        ]);
      }
    }

    const hasProjectCost =
      rollup.totalEligibleProjectCount > 0 &&
      (costCoverageBundle?.hasCostData ||
        (cost.actual != null && !isZeroMoney(cost.actual.value)) ||
        (cost.committed != null && !isZeroMoney(cost.committed.value)) ||
        (cost.expectedRemaining != null && !isZeroMoney(cost.expectedRemaining.value)) ||
        (cost.estimatedFinal != null && !isZeroMoney(cost.estimatedFinal.value)));

    if (hasProjectCost || (unallocatedBusinessCosts && !isZeroMoney(unallocatedBusinessCosts))) {
      // Never substitute zero when Actual was withheld on every row (N-002).
      totalActualCost = cost.actual?.value ?? null;
      if (costCoverageBundle) {
        const mergedSources = mergeSourcePresence(costCoverageBundle.sources);
        const mergedPartials = mergeCoveragePartials(
          costCoverageBundle.partials,
          contractValueCoverage?.partials ?? [],
        );
        costCoverage = buildFinancialCoverage(mergedSources, new Date(), mergedPartials);
        profitCoverage = costCoverage;
      }

      if (canReadProfit && profitability) {
        estimatedProfit = profitability.estimatedProfit?.value ?? null;
      }
    }

    const allocatedGeneralToProjects =
      fromNumericString(generalPoolTotals?.allocated ?? '0', currency) ?? zeroMoney(currency);
    const fullProjectActual =
      cost.actual?.value != null
        ? addMoney(cost.actual.value, allocatedGeneralToProjects)
        : null;
    const companyComposition =
      parsedWorkKindFilter === 'all' && generalPoolTotals && fullProjectActual
        ? composeCompanyActualFromOrgTotals({
            currency,
            fullProjectActual,
            poolAmount:
              fromNumericString(generalPoolTotals.pool, currency) ?? zeroMoney(currency),
            allocatedAmount: allocatedGeneralToProjects,
            unallocatableAmount:
              fromNumericString(generalPoolTotals.unallocatable, currency) ?? zeroMoney(currency),
          })
        : null;
    const companyActual = shouldSurfaceCompanyActual(companyComposition)
      ? (companyComposition?.companyActual ?? null)
      : null;
    const recognizedCompanyRevenue = deriveRecognizedCompanyRevenue(
      rollup.eligibleRows,
      currency,
      rollup.canReadCommercial,
    );
    const companyProfitComposition =
      companyComposition && canReadProfit
        ? composeCompanyProfit({
            currency,
            recognizedCompanyRevenue,
            companyActual: companyComposition.companyActual,
          })
        : null;
    const companyProfit = shouldSurfaceCompanyProfit(
      companyComposition,
      companyProfitComposition,
    )
      ? (companyProfitComposition?.companyProfit ?? null)
      : null;

    const recognizedVat = await loadDashboardRecognizedVatAddon(context, {
      projectIds: rollup.eligibleRows.map((row) => row.projectId),
      currency,
      canReadExpenses,
      canReadAp,
      includeGeneral: parsedWorkKindFilter === 'all',
    });
    totalActualCostGross = addVatAddon(totalActualCost, recognizedVat.projectVat);
    const totalActualProjectCostGross = addVatAddon(
      cost.actual?.value ?? null,
      recognizedVat.projectVat,
    );
    const companyActualGross = addVatAddon(
      companyActual,
      addVatAddon(recognizedVat.projectVat, recognizedVat.generalVat),
    );

    forecast = {
      totalCurrentContract: commercial?.current.value ?? zeroMoney(currency),
      totalActualProjectCost: cost.actual?.value ?? null,
      totalActualProjectCostGross,
      totalAllocatedOverhead: cost.overhead?.value ?? null,
      totalAllocatedOverheadGross: addVatAddon(
        cost.overhead?.value ?? null,
        recognizedVat.overheadVat,
      ),
      totalRemainingCommitments: cost.committed?.value ?? null,
      totalExpectedRemaining: cost.expectedRemaining?.value ?? null,
      totalForecastFinalCost: cost.estimatedFinal?.value ?? null,
      totalForecastFinalCostGross: addVatAddon(
        cost.estimatedFinal?.value ?? null,
        recognizedVat.projectVat,
      ),
      totalActualMargin: canReadProfit ? (profitability?.actualProfit?.value ?? null) : null,
      totalForecastMargin: canReadProfit ? (profitability?.estimatedProfit?.value ?? null) : null,
      unallocatedBusinessCosts: unallocatedBusinessCosts ?? null,
      unallocatedBusinessCostsGross: addVatAddon(
        unallocatedBusinessCosts ?? null,
        recognizedVat.unallocatedVat,
      ),
      companyActual,
      companyActualGross,
      companyProfit,
      eligibleProjectCount: rollup.totalEligibleProjectCount,
      excludedForeignCurrencyCount: rollup.excludedForeignCurrencyCount,
    };

    kpiBreakdown = {
      laborActual: cost.labor?.value ?? null,
      vendorActual: cost.vendors?.value ?? null,
      overheadAllocated: cost.overhead?.value ?? null,
      directProjectActual: cost.actual?.value ?? null,
      generalPool: companyComposition?.generalRecognizedActual ?? null,
      allocatedGeneralToProjects: companyComposition?.allocatedGeneralToProjects ?? null,
      unallocatableGeneral: companyComposition?.unallocatableGeneral ?? null,
      ownerCompanyLabor:
        ownerCompanyLaborRaw != null
          ? (fromNumericString(ownerCompanyLaborRaw, currency) ?? null)
          : null,
      committed: cost.committed?.value ?? null,
      expectedRemaining: cost.expectedRemaining?.value ?? null,
      estimatedFinal: cost.estimatedFinal?.value ?? null,
      unallocatedBusinessCosts: unallocatedBusinessCosts ?? null,
      actionableUnallocatedCosts: null,
      companyOnlyExpenses: expenseLayer?.companyOnlyExpenses ?? null,
      recognizedCompanyRevenue: recognizedCompanyRevenue ?? null,
    };
  }

  let billing: HomeDashboardData['billing'] = null;
  let billingCoverage: FinancialCoverage | null = null;
  let organizationSummary: HomeDashboardData['organizationSummary'] = null;

  if (billingRows) {
    const position = computeBillingPositionFromRows(billingRows, currency);
    billing = {
      invoiced: position.invoiced,
      netInvoiced: position.netInvoiced,
      paid: position.paid,
      netPaid: position.netPaid,
      outstanding: position.outstanding,
      netOutstanding: position.netOutstanding,
      openBills: listOpenCustomerBills(billingRows.records, currency),
    };
    if (position.excludedForeignCurrencyRecordCount > 0) {
      billingCoverage = buildFinancialCoverage([], new Date(), [
        {
          reason: 'foreign_currency_billing_excluded',
          count: position.excludedForeignCurrencyRecordCount,
        },
      ]);
    }

    if (canReadFinancials && invoicedThisMonth && grossInvoicedThisMonth && costsThisMonth) {
      organizationSummary = {
        outstanding: position.outstanding,
        netOutstanding: position.netOutstanding,
        invoicedThisMonth,
        grossInvoicedThisMonth,
        collectionsThisMonth: collectionsThisMonth ?? zeroMoney(currency),
        netCollectionsThisMonth: netCollectionsThisMonth ?? zeroMoney(currency),
        costsThisMonth,
        grossCostsThisMonth: grossCostsThisMonth ?? costsThisMonth,
        monthCash: monthCash ?? emptyMonthCash(currency, collectionTriplet),
      };
    }
  } else if (canReadFinancials && hasExpenses && costsThisMonth) {
    organizationSummary = {
      outstanding: zeroMoney(currency),
      netOutstanding: zeroMoney(currency),
      invoicedThisMonth: zeroMoney(currency),
      grossInvoicedThisMonth: zeroMoney(currency),
      collectionsThisMonth: zeroMoney(currency),
      netCollectionsThisMonth: zeroMoney(currency),
      costsThisMonth,
      grossCostsThisMonth: grossCostsThisMonth ?? costsThisMonth,
      monthCash: monthCash ?? emptyMonthCash(currency),
    };
  }

  let contractNetInvoiced: MoneyValue | null = null;
  if (orgCommercial && rollup && rollup.totalEligibleProjectCount > 0) {
    contractNetInvoiced = billingRows
      ? computeBillingPositionFromRows(billingRows, currency).netInvoiced
      : (billing?.netInvoiced ?? null);
    const remainingContract = sumUnbilledBacklogFromProjectRows(rollup.eligibleRows, currency);
    contractSummary = buildOrgContractSummary(orgCommercial, contractNetInvoiced, {
      remainingContract,
    });
  }

  let privateWorks =
    rollup && rollup.totalEligibleProjectCount > 0
      ? summarizeOrgPrivateWorks({
          currency,
          contractTotal: totalContractValue,
          contractUnbilled: contractSummary?.remainingContract ?? null,
          rows: rollup.eligibleRows,
        })
      : null;
  if (
    privateWorks &&
    canReadBilling &&
    hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ)
  ) {
    const privateBilling = await loadPrivateBillingNetByProject(
      context.db,
      context.organizationId,
    );
    let collectedGross = zeroMoney(currency);
    let billedGross = zeroMoney(currency);
    for (const row of privateBilling.values()) {
      if (row.grossPaid.currency.toUpperCase() !== currency.toUpperCase()) continue;
      collectedGross = addMoney(collectedGross, row.grossPaid);
      billedGross = addMoney(billedGross, row.grossInvoiced);
    }
    privateWorks = withPrivateWorksGross(privateWorks, collectedGross, billedGross);
  }

  const dataConfidencePieces: DataConfidence[] = [];
  if (rollup?.dataConfidence) {
    dataConfidencePieces.push({
      level: rollup.dataConfidence.level,
      reasons: rollup.dataConfidence.reasons as DataConfidence['reasons'],
    });
  }
  const actionableUnallocatedCosts = canReadExpenses
    ? await sumExpensesRequiringProjectAllocation(context.db, context.organizationId, currency)
    : null;

  if (kpiBreakdown) {
    kpiBreakdown = { ...kpiBreakdown, actionableUnallocatedCosts };
  }

  if (costCoverage) {
    dataConfidencePieces.push(
      dataConfidenceFromCoverage(costCoverage, {
        unallocatedRemainder: actionableUnallocatedCosts,
      }),
    );
  } else if (
    actionableUnallocatedCosts &&
    !isZeroMoney(actionableUnallocatedCosts)
  ) {
    dataConfidencePieces.push(
      dataConfidenceFromCoverage(buildFinancialCoverage([], new Date()), {
        unallocatedRemainder: actionableUnallocatedCosts,
      }),
    );
  }
  if (billingCoverage) {
    dataConfidencePieces.push(dataConfidenceFromCoverage(billingCoverage));
  }
  const dataConfidence =
    canReadFinancials && dataConfidencePieces.length > 0
      ? mergeDataConfidence(dataConfidencePieces)
      : canReadFinancials
        ? ({ level: 'high', reasons: [] } satisfies DataConfidence)
        : null;

  const missingDataItems =
    canReadFinancials && dataConfidence
      ? buildDashboardMissingDataItems({
          dataConfidence,
          costCoverage,
          contractValueCoverage,
          billingCoverage,
          unallocatedBusinessCosts,
          unallocatedExpensePreview:
            canReadExpenses &&
            actionableUnallocatedCosts &&
            !isZeroMoney(actionableUnallocatedCosts)
              ? await listUnallocatedBusinessExpenses(
                  context.db,
                  context.organizationId,
                  currency,
                  5,
                ).then((preview) => ({
                  count: preview.totalCount,
                  amount: actionableUnallocatedCosts,
                  samples: preview.items,
                }))
              : null,
          openPriceProjectCount: rollup?.openPriceProjectCount ?? 0,
          pricedProjectCount: rollup?.pricedProjectCount ?? 0,
          excludedForeignCurrencyCount: rollup?.excludedForeignCurrencyCount ?? 0,
          projectMissingCostSignals: rollup?.projectMissingCostSignals ?? [],
        })
      : [];

  const kpiAvailability =
    canReadFinancials && rollup
      ? resolveDashboardKpiAvailability({
          missingItems: missingDataItems,
          openPriceProjectCount: rollup.openPriceProjectCount,
          pricedProjectCount: rollup.pricedProjectCount,
          hasContractValue: totalContractValue != null,
          hasProfitValue: estimatedProfit != null,
          hasActualCost: (forecast?.totalActualProjectCost ?? totalActualCost) != null,
          hasForecastCost: forecast?.totalForecastFinalCost != null,
          hasCommitted: forecast?.totalRemainingCommitments != null,
        })
      : null;

  let projectTableRows: HomeDashboardProjectTableRow[] = [];
  let projectTableShowing: OrganizationRollupShowing = { from: 0, to: 0, total: 0 };
  let actualProfitTotal: MoneyValue | null = null;
  let profitabilityPercent: string | null = null;

  if (rollup && canReadFinancials) {
    if (billing) {
      billing = {
        ...billing,
        openBills: billing.openBills.map((bill) =>
          bill.clientName || !bill.projectId
            ? bill
            : { ...bill, clientName: clientNames.get(bill.projectId) ?? null },
        ),
      };
    }
    projectTableRows = rollup.rows.map((row) => ({
      projectId: row.projectId,
      name: row.name,
      clientName: clientNames.get(row.projectId) ?? null,
      currentContract: row.currentContract,
      privateAgreedNet: row.privateAgreedNet ?? null,
      actualCost: row.actualCost,
      actualProfit: row.actualProfit,
      marginPercent: row.actualMarginPercent,
      remainingCollectNet: row.remainingCollectNet ?? null,
      remainingCollectGross: row.remainingCollectGross ?? null,
      status: row.status,
    }));
    projectTableShowing = rollup.showing;
    const profitTotals = aggregateOrgProfit(rollup.eligibleRows, currency);
    actualProfitTotal = profitTotals.actualProfit?.value ?? forecast?.totalActualMargin ?? null;
    const marginRevenue = privateWorks?.marginRevenueNet ?? totalContractValue;
    if (actualProfitTotal && marginRevenue && !isZeroMoney(marginRevenue)) {
      profitabilityPercent = computeMarginPercent(actualProfitTotal, marginRevenue);
    }
  }

  const cashForecast = await cashForecastPromise;
  const monthlyLedger = canReadFinancials
    ? await loadHomeMonthlyLedger(
        context,
        {
          dashboardCollectedNet: billing?.netPaid ?? null,
          dashboardCashOutNet:
            businessCashPosition?.actualPaidNet ?? businessCashPosition?.actualPaid ?? null,
        },
        {
          cashBundle: sharedCashBundle,
          payrollSnapshots,
          collectionFacts,
        },
      )
    : null;

  return {
    isBrandNew,
    activeProjectCount,
    recentProjects: privateWorks
      ? recentProjects.map((project) => ({
          ...project,
          privateAgreedNet:
            rollup?.eligibleRows.find((row) => row.projectId === project.id)?.privateAgreedNet ??
            null,
        }))
      : recentProjects,
    projectTableRows,
    projectTableShowing,
    actualProfitTotal,
    profitabilityPercent,
    totalContractValue,
    contractValueCoverage,
    totalActualCost,
    totalActualCostGross,
    costCoverage,
    estimatedProfit,
    profitCoverage,
    forecast,
    billing,
    billingCoverage,
    organizationSummary,
    attention: {
      pendingChangesCount,
      unbilledApprovedCount,
      overdueBillingCount,
      reconciliationMismatchCount,
    },
    pendingTime,
    laborReconciliation,
    canApproveTime,
    showBilling: hasBilling && canReadBilling,
    showProfit: canReadProfit && estimatedProfit !== null,
    canCreateProject,
    canCreateExpense,
    canReadToday,
    emptyStartKind,
    preferServiceSurface,
    dataConfidence,
    missingDataItems,
    kpiAvailability,
    persona,
    dashboardCards,
    showQuotes,
    apOutstanding: parsedWorkKindFilter === 'all' ? apOutstanding : null,
    apOutstandingNet: parsedWorkKindFilter === 'all' ? apOutstandingNet : null,
    businessCashPosition: parsedWorkKindFilter === 'all' ? businessCashPosition : null,
    projectPaidCash,
    selectedMonth: effectiveSelectedMonth,
    currentMonth: today.slice(0, 7),
    workKindFilter: options.workKindFilter ?? null,
    contractSummary,
    privateWorks,
    contractNetInvoiced,
    quickAccessShortcuts,
    kpiBreakdown,
    cashForecast: parsedWorkKindFilter === 'all' ? cashForecast : null,
    experienceFamily: experienceSlice.experienceFamily,
    dashboardLayoutMode: experienceSlice.dashboardLayoutMode,
    allCapabilitiesSupplements: experienceSlice.allCapabilitiesSupplements,
    experienceUiContext: experienceSlice.experienceUiContext,
    monthlyLedger: parsedWorkKindFilter === 'all' ? monthlyLedger : null,
  };
}

async function loadOwnerCashForecast(context: OrgContext): Promise<HomeCashForecast> {
  const [forecast, opening] = await Promise.all([
    getOrganizationCashFlowForecast(context),
    getOpeningCashBalanceForOrg(context),
  ]);
  const currency = forecast.currency;
  const usable =
    opening != null && opening.currency.toUpperCase() === currency.toUpperCase();
  const openingMoney = usable ? money(opening.amount, currency) : zeroMoney(currency);
  return {
    position: buildRunningCashPosition({
      opening: openingMoney,
      asOf: forecast.asOf,
      items: forecast.items,
    }),
    openingRecorded: usable,
    openingAsOf: usable ? opening.asOf : null,
    showInflows: forecast.showInflows,
  };
}

/**
 * Expense-layer coverage + unallocated org costs in one pass.
 * Unallocated = org finalized expense NET − project-touching expense NET.
 *
 * When `contributionsPromise` is provided, reuse that authoritative load
 * instead of querying organization expense contributions again.
 */
async function collectOrgExpenseLayer(
  context: OrgContext,
  currency: string,
  contributionsPromise?: Promise<
    Awaited<ReturnType<typeof loadOrganizationExpenseContributions>>
  >,
): Promise<{
  coverage: {
    sources: { source: CostSourceKey; hasData: boolean }[];
    partials: CoveragePartial[];
    hasCostData: boolean;
  };
  unallocatedBusinessCosts: MoneyValue | null;
  companyOnlyExpenses: MoneyValue | null;
}> {
  const canReadWorkforce = hasPermission(context, PERMISSIONS.WORKFORCE_READ);
  const canReadExpenses = hasPermission(context, PERMISSIONS.EXPENSES_READ);
  const monthCostsReady = canReadWorkforce && areEmployeeMonthCostsAvailable();

  const [contributions, laborAgg, monthlyLaborByProject, orgExpense, companyOnlyExpenses] =
    await Promise.all([
    canReadExpenses
      ? (contributionsPromise ??
        loadOrganizationExpenseContributions(context.db, context.organizationId))
      : Promise.resolve([]),
    canReadWorkforce
      ? sumOrganizationProjectLaborCoverage(context.db, context.organizationId, currency)
      : Promise.resolve(null),
    monthCostsReady
      ? sumMonthlyAllocatedLaborByProject(context.db, context.organizationId, null, currency)
      : Promise.resolve(new Map()),
    canReadExpenses
      ? sumOrganizationActualCosts(context.db, context.organizationId, currency)
      : Promise.resolve({ total: zeroMoney(currency), hasExpenseData: false }),
    canReadExpenses
      ? sumOrganizationCompanyOnlyExpenses(context.db, context.organizationId, currency)
      : Promise.resolve(zeroMoney(currency)),
  ]);

  const projectTouching = sumProjectTouchingExpenseNets(contributions, currency);
  // Do not invent a confident zero unallocated when expenses are permission-denied.
  const unallocatedBusinessCosts = canReadExpenses
    ? computeAwaitingAllocationOrganizationCosts({
        orgFinalizedExpenseTotal: orgExpense.total,
        projectTouchingExpenseTotal: projectTouching,
        intentionalCompanyOnly: companyOnlyExpenses,
      })
    : null;

  const residualTimeLabor =
    fromNumericString(laborAgg?.totalAmount ?? '0', currency) ?? zeroMoney(currency);
  let monthlyAllocatedLabor = zeroMoney(currency);
  const projectIdsWithWorkforceLabor = new Set(laborAgg?.projectIdsWithLabor ?? []);
  for (const [projectId, monthlyAgg] of monthlyLaborByProject) {
    projectIdsWithWorkforceLabor.add(projectId);
    const amount =
      fromNumericString(monthlyAgg.totalAmount, currency) ?? zeroMoney(currency);
    monthlyAllocatedLabor = addMoney(monthlyAllocatedLabor, amount);
  }

  const residualEntryCount = laborAgg?.entryCount ?? 0;
  const hasWorkforce = hasWorkforceLaborData({
    residualEntryCount,
    monthlyAllocatedLabor,
  });

  let labor = null;
  if (hasWorkforce) {
    labor = {
      laborCost: mergeResidualTimeAndMonthlyAllocatedLabor({
        residualTimeLabor,
        monthlyAllocatedLabor,
      }),
      hasWorkforceData: true,
      entriesMissingCost: laborAgg?.entriesMissingCost ?? 0,
      excludedForeignCurrencyEntries: laborAgg?.excludedForeignCurrencyEntries ?? 0,
      projectIdsWithWorkforceLabor,
    };
  }

  if (contributions.length === 0 && !labor?.hasWorkforceData) {
    return {
      coverage: { sources: [], partials: [], hasCostData: false },
      unallocatedBusinessCosts,
      companyOnlyExpenses: canReadExpenses ? companyOnlyExpenses : null,
    };
  }

  const aggregated = aggregateProjectCosts(contributions, labor, currency);
  return {
    coverage: {
      sources: [...aggregated.sources],
      partials: [...aggregated.partials],
      hasCostData: true,
    },
    unallocatedBusinessCosts,
    companyOnlyExpenses: canReadExpenses ? companyOnlyExpenses : null,
  };
}

function mergeSourcePresence(
  sources: readonly { source: CostSourceKey; hasData: boolean }[],
): { source: CostSourceKey; hasData: boolean }[] {
  const map = new Map<string, boolean>();
  for (const item of sources) {
    map.set(item.source, (map.get(item.source) ?? false) || item.hasData);
  }

  return (
    [
      'direct_expenses',
      'workforce',
      'allocated_overhead',
      'shared_costs',
      'subcontractor',
    ] as const
  ).map((source) => ({
    source,
    hasData: map.get(source) ?? false,
  }));
}
