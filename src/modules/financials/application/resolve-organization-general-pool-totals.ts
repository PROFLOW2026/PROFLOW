/**
 * Organization general pool totals from live gathered sources + allocation math.
 * Mirrors recompute-general-cost-month persist amounts without writing — canonical for dashboards.
 */

import type { OrgContext } from '@/shared/auth/context';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import {
  addMoney,
  roundMoney,
  toNumericString,
  zeroMoney,
} from '@/shared/money';
import { listPersistedGeneralCostYearMonths } from '../data/general-cost-months.repository';
import {
  allocateGeneralPoolByDirectActual,
  assertGeneralPoolConserves,
} from '../domain/general-cost-allocation';
import {
  sumGeneralCostSources,
  type GeneralCostSourceAtom,
} from '../domain/company-actual';
import {
  gatherGeneralCostSourcesByMonths,
  loadDirectActualAllocationBases,
} from './preview-general-cost-month';

export interface OrganizationGeneralPoolTotals {
  readonly pool: string;
  readonly allocated: string;
  readonly unallocatable: string;
}

const COMPANY_ONLY_SOURCE_KINDS: ReadonlySet<GeneralCostSourceAtom['kind']> = new Set([
  'expense_company_only',
  'labor_company_only',
  'ap_bill_remainder_company_only',
]);

export async function resolveOrganizationGeneralPoolTotals(
  context: OrgContext,
): Promise<OrganizationGeneralPoolTotals> {
  if (!hasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ)) {
    return { pool: '0', allocated: '0', unallocatable: '0' };
  }

  const currency = context.organization.baseCurrency.toUpperCase();
  const yearMonths = await listPersistedGeneralCostYearMonths(
    context.db,
    context.organizationId,
    currency,
  );
  if (yearMonths.length === 0) {
    return { pool: '0', allocated: '0', unallocatable: '0' };
  }

  const sourcesByMonth = await gatherGeneralCostSourcesByMonths(context, yearMonths);
  let poolTotal = zeroMoney(currency);
  let allocatedTotal = zeroMoney(currency);
  let unallocatableTotal = zeroMoney(currency);

  for (const yearMonth of yearMonths) {
    const sources = sourcesByMonth.get(yearMonth) ?? [];
    const monthPool = roundMoney(sumGeneralCostSources(sources, currency));
    const autoPool = roundMoney(
      sumGeneralCostSources(
        sources.filter((source) => !COMPANY_ONLY_SOURCE_KINDS.has(source.kind)),
        currency,
      ),
    );
    const companyOnlyPool = roundMoney(
      sumGeneralCostSources(
        sources.filter((source) => COMPANY_ONLY_SOURCE_KINDS.has(source.kind)),
        currency,
      ),
    );
    const bases = await loadDirectActualAllocationBases(context, yearMonth);
    const allocation = allocateGeneralPoolByDirectActual({ pool: autoPool, projects: [...bases] });
    assertGeneralPoolConserves(allocation);
    const monthUnallocatable = roundMoney(addMoney(allocation.unallocatable, companyOnlyPool));

    poolTotal = addMoney(poolTotal, monthPool);
    allocatedTotal = addMoney(allocatedTotal, roundMoney(allocation.allocated));
    unallocatableTotal = addMoney(unallocatableTotal, monthUnallocatable);
  }

  return {
    pool: toNumericString(roundMoney(poolTotal)),
    allocated: toNumericString(roundMoney(allocatedTotal)),
    unallocatable: toNumericString(roundMoney(unallocatableTotal)),
  };
}

/** Stored GCM snapshot (may lag live sources until recompute). */
export {
  sumOrganizationGeneralPoolTotals as sumOrganizationGeneralPoolTotalsPersisted,
} from '../data/general-cost-months.repository';