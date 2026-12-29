import type { OrgContext } from '@/shared/auth/context';

import { assertPermission, hasPermission } from '@/shared/permissions/assert';

import { PERMISSIONS } from '@/shared/permissions/catalog';

import {
  buildSliceAvailability,
  resolveProjectKpiAvailability,
} from '../domain/slice-availability';

import {
  loadPrivateBillingNet,
  loadPrivateWorkAgreedGross,
  loadPrivateWorkAgreedNet,
} from '@/modules/private-works';
import { resolveApplicableDefaultTax } from '@/modules/tax';
import { todayInTimeZone } from '@/shared/dates';
import { composeProjectFinancials } from './compose-project-financials';

import type { ProjectFinancials } from '@/modules/financials/domain/types';

import {
  loadProjectFinancialsReadBundle,
  mergeBundleCommitted,
} from './load-project-financials-read-bundle';
import {
  canUseBusinessProfitabilityAllocationMode,
  resolveBusinessProfitabilityAllocationMode,
} from './business-profitability-allocation-mode-preference';
import { isLiveBusinessProfitabilityAllocationMode } from '../domain/business-profitability-allocation-mode';
import { resolveBusinessProfitabilityProjectAllocation } from './resolve-business-profitability-project-allocation';
import { zeroMoney } from '@/shared/money';

const financialsByTx = new WeakMap<object, Map<string, Promise<ProjectFinancials>>>();

export async function getProjectFinancials(
  context: OrgContext,
  projectId: string,
): Promise<ProjectFinancials> {
  assertPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ);

  const txKey = context.db as object;
  let byProject = financialsByTx.get(txKey);
  if (!byProject) {
    byProject = new Map();
    financialsByTx.set(txKey, byProject);
  }
  const existing = byProject.get(projectId);
  if (existing) return existing;
  const pending = getProjectFinancialsUncached(context, projectId);
  byProject.set(projectId, pending);
  return pending;
}

async function getProjectFinancialsUncached(
  context: OrgContext,
  projectId: string,
): Promise<ProjectFinancials> {
  const t0 = performance.now();
  const canUseAllocationMode = canUseBusinessProfitabilityAllocationMode(context);
  const preferredMode = canUseAllocationMode
    ? await resolveBusinessProfitabilityAllocationMode(context)
    : null;
  const liveAllocationPromise =
    preferredMode && isLiveBusinessProfitabilityAllocationMode(preferredMode)
      ? resolveBusinessProfitabilityProjectAllocation(
          context,
          projectId,
          zeroMoney(context.organization.baseCurrency),
        )
      : null;

  const bundle = await loadProjectFinancialsReadBundle(context, projectId);
  if (process.env.PF_TAB_PROFILE === '1') {
    console.error(`[getProjectFinancials] bundleMs=${Math.round(performance.now() - t0)}`);
  }

  const currency = bundle.currency;

  const canReadCommercial = hasPermission(context, PERMISSIONS.CONTRACTS_READ);
  const canReadBilling = hasPermission(context, PERMISSIONS.BILLING_READ);
  const canReadProfit = hasPermission(context, PERMISSIONS.PROJECT_PROFIT_READ);
  const canReadProcurement = hasPermission(context, PERMISSIONS.PROCUREMENT_READ);
  const canReadAp = hasPermission(context, PERMISSIONS.AP_READ);
  const canReadExpenses = hasPermission(context, PERMISSIONS.EXPENSES_READ);
  const canReadWorkforce = hasPermission(context, PERMISSIONS.WORKFORCE_READ);

  const expenseContributionsWithInventory = canReadExpenses
    ? [...(bundle.expenseContributions ?? []), ...bundle.inventoryContributions]
    : bundle.expenseContributions;

  const mergedCommitted = mergeBundleCommitted(bundle);

  const canReadPrivateWorks = hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ);
  const privateWorksAgreedNet = canReadPrivateWorks
    ? await loadPrivateWorkAgreedNet(context.db, context.organizationId, projectId)
    : null;
  let privateVatRatePercent: string | null = null;
  if (canReadPrivateWorks) {
    try {
      const tax = await resolveApplicableDefaultTax(
        context,
        todayInTimeZone(context.organization.timezone),
      );
      privateVatRatePercent =
        tax.resolved?.method === 'percentage' && tax.resolved.ratePercent
          ? tax.resolved.ratePercent
          : null;
    } catch {
      privateVatRatePercent = null;
    }
  }
  const privateWorksAgreedGross = canReadPrivateWorks
    ? await loadPrivateWorkAgreedGross(
        context.db,
        context.organizationId,
        projectId,
        privateVatRatePercent,
      )
    : null;
  const privateWorksBilling =
    canReadPrivateWorks && canReadBilling
      ? await loadPrivateBillingNet(context.db, context.organizationId, projectId)
      : null;

  const sliceAvailabilityFinal = buildSliceAvailability({
    canReadCommercial,
    canReadBilling,
    canReadExpenses,
    canReadWorkforce,
    canReadProcurement,
    canReadAp,
    laborLoaded: bundle.laborInput?.hasWorkforceData === true,
  });

  const allocationDisplay = liveAllocationPromise
    ? await liveAllocationPromise
    : await resolveBusinessProfitabilityProjectAllocation(
        context,
        projectId,
        bundle.generalResolved.recognizedActual,
      );

  const composed = composeProjectFinancials({
    projectId,
    currency,
    expectedRemainingCostAmount: bundle.forecastInputs.expectedRemainingCostAmount,
    workKind: bundle.forecastInputs.workKind,
    pricingMode: bundle.forecastInputs.pricingMode,
    canReadCommercial,
    canReadBilling,
    canReadProfit,
    canReadExpenses,
    canReadWorkforce,
    canReadProcurement,
    canReadAp,
    commercialData: bundle.commercialData,
    billingRows: bundle.billingRows,
    expenseContributions: expenseContributionsWithInventory,
    laborInput: bundle.laborInput,
    committed: mergedCommitted,
    openAp: bundle.openAp,
    recognizedVendor: bundle.recognizedVendor,
    monthCloseEconomic: bundle.monthCloseEconomic,
    incompleteness: bundle.incompleteness,
    allocatedGeneralBusinessCost: allocationDisplay.allocatedGeneralBusinessCost,
    futureGeneralAllocatedForecast: bundle.generalResolved.futureForecast,
    projectProfitabilityMode: allocationDisplay.projectProfitabilityDisplayMode,
    sliceAvailability: sliceAvailabilityFinal,
    privateWorksAgreedNet,
    privateWorksAgreedGross,
    privateWorksBilling,
  });

  const withKpi = {
    ...composed,
    kpiAvailability: resolveProjectKpiAvailability(composed),
  };
  const { listWarrantyWorkOrderIds, foldWarrantyCostIntoParent } = await import('./warranty-cost');
  const warrantyWorkOrderIds = await listWarrantyWorkOrderIds(context, projectId);
  if (warrantyWorkOrderIds.length === 0) return withKpi;
  const warrantyCosts = [];
  for (const workOrderId of warrantyWorkOrderIds) {
    if (workOrderId === projectId) continue;
    warrantyCosts.push((await getProjectFinancials(context, workOrderId)).cost.actualCostToDate);
  }
  return foldWarrantyCostIntoParent(withKpi, warrantyCosts);
}
