import type { MoneyValue } from '@/shared/money';
import { allocateGeneralPoolByDirectActual } from './general-cost-allocation';

export type BusinessProfitabilityAllocationFallback =
  | 'equal_among_eligible'
  | 'no_eligible_remainder'
  | null;

export interface BusinessProfitabilityMonthlyAllocationLine {
  readonly projectId: string;
  readonly amount: MoneyValue;
  readonly weightPercent: string | null;
  readonly directActualBasis: MoneyValue;
}

export interface BusinessProfitabilityMonthlyAllocationResult {
  readonly lines: readonly BusinessProfitabilityMonthlyAllocationLine[];
  readonly allocated: MoneyValue;
  readonly unallocatable: MoneyValue;
  readonly fallback: BusinessProfitabilityAllocationFallback;
}

/**
 * Allocate one month's full general pool across projects using supplied weight bases.
 * Falls back to equal split among eligible projects when total weight is zero.
 */
export function allocateBusinessGeneralPoolForMonth(input: {
  readonly pool: MoneyValue;
  readonly eligibleProjectIds: readonly string[];
  readonly weightsByProjectId: ReadonlyMap<string, MoneyValue>;
  readonly currency: string;
  readonly unitWeight: MoneyValue;
}): BusinessProfitabilityMonthlyAllocationResult {
  const { pool, eligibleProjectIds, weightsByProjectId, unitWeight } = input;
  const weightProjects = eligibleProjectIds.map((projectId) => ({
    projectId,
    directActual: weightsByProjectId.get(projectId) ?? unitWeight,
  }));
  const positive = weightProjects.some((row) => Number(row.directActual.amount) > 0);
  let fallback: BusinessProfitabilityAllocationFallback = null;
  let allocation;
  if (!positive && Number(pool.amount) > 0 && eligibleProjectIds.length > 0) {
    allocation = allocateGeneralPoolByDirectActual({
      pool,
      projects: eligibleProjectIds.map((projectId) => ({
        projectId,
        directActual: unitWeight,
      })),
    });
    fallback = 'equal_among_eligible';
  } else if (!positive && Number(pool.amount) > 0) {
    allocation = allocateGeneralPoolByDirectActual({ pool, projects: weightProjects });
    fallback = 'no_eligible_remainder';
  } else {
    allocation = allocateGeneralPoolByDirectActual({ pool, projects: weightProjects });
  }

  return {
    lines: allocation.lines.map((line) => ({
      projectId: line.projectId,
      amount: line.amount,
      weightPercent: line.weightPercent,
      directActualBasis: line.directActualBasis,
    })),
    allocated: allocation.allocated,
    unallocatable: allocation.unallocatable,
    fallback,
  };
}