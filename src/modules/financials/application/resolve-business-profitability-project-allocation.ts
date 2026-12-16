import 'server-only';

import type { OrgContext } from '@/shared/auth/context';
import { fromNumericString, zeroMoney, type MoneyValue } from '@/shared/money';
import type { ProjectProfitabilityMode } from '@/modules/tenancy/domain/project-profitability-mode';
import {
  DEFAULT_BUSINESS_PROFITABILITY_ALLOCATION_MODE,
  isLiveBusinessProfitabilityAllocationMode,
  shouldIncludeGeneralAllocationInProjectDisplay,
  type BusinessProfitabilityAllocationMode,
} from '../domain/business-profitability-allocation-mode';
import {
  canUseBusinessProfitabilityAllocationMode,
  resolveBusinessProfitabilityAllocationMode,
} from './business-profitability-allocation-mode-preference';
import { sumRecognizedBusinessProfitabilityGeneralAllocationsByProject } from './compute-business-profitability-general-allocations';

export interface ResolvedBusinessProfitabilityProjectAllocation {
  readonly mode: BusinessProfitabilityAllocationMode;
  readonly allocatedGeneralBusinessCost: MoneyValue;
  readonly projectProfitabilityDisplayMode: ProjectProfitabilityMode;
}

export async function resolveBusinessProfitabilityProjectAllocation(
  context: OrgContext,
  projectId: string,
  storedRecognizedActual: MoneyValue,
): Promise<ResolvedBusinessProfitabilityProjectAllocation> {
  const currency = storedRecognizedActual.currency;
  if (!canUseBusinessProfitabilityAllocationMode(context)) {
    return {
      mode: DEFAULT_BUSINESS_PROFITABILITY_ALLOCATION_MODE,
      allocatedGeneralBusinessCost: zeroMoney(currency),
      projectProfitabilityDisplayMode: 'direct',
    };
  }

  const mode = await resolveBusinessProfitabilityAllocationMode(context);
  if (mode === 'direct_only') {
    return {
      mode,
      allocatedGeneralBusinessCost: zeroMoney(currency),
      projectProfitabilityDisplayMode: 'direct',
    };
  }

  const includeGeneral = shouldIncludeGeneralAllocationInProjectDisplay(mode);
  const displayMode: ProjectProfitabilityMode = includeGeneral ? 'include_general' : 'direct';

  if (isLiveBusinessProfitabilityAllocationMode(mode)) {
    const byProject = await sumRecognizedBusinessProfitabilityGeneralAllocationsByProject(
      context,
      mode,
      [projectId],
    );
    const allocated =
      byProject.get(projectId) ?? fromNumericString('0', currency) ?? zeroMoney(currency);
    return {
      mode,
      allocatedGeneralBusinessCost: allocated,
      projectProfitabilityDisplayMode: displayMode,
    };
  }

  return {
    mode,
    allocatedGeneralBusinessCost: storedRecognizedActual,
    projectProfitabilityDisplayMode: displayMode,
  };
}