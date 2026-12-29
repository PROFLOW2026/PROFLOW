/**
 * Global business-expense allocation display modes (profitability surfaces).
 * Display-only — does not mutate GCM, expenses, cash, or stored allocations.
 */

export const BUSINESS_PROFITABILITY_ALLOCATION_MODES = [
  'direct_only',
  'labor_work_cost',
  'direct_cost_weight',
  'equal_split',
  'gcm_existing',
] as const;

/** Historical preference only. Not selectable for new actions. */
export const RETIRED_BUSINESS_PROFITABILITY_ALLOCATION_MODES = ['contract_ccv'] as const;

export type BusinessProfitabilityAllocationMode =
  (typeof BUSINESS_PROFITABILITY_ALLOCATION_MODES)[number];

export const DEFAULT_BUSINESS_PROFITABILITY_ALLOCATION_MODE: BusinessProfitabilityAllocationMode =
  'direct_only';

export const BUSINESS_PROFITABILITY_ALLOCATION_MODE_SETTING_KEY =
  'business_profitability_allocation_mode';

export function isBusinessProfitabilityAllocationMode(
  value: unknown,
): value is BusinessProfitabilityAllocationMode {
  return (
    typeof value === 'string' &&
    (BUSINESS_PROFITABILITY_ALLOCATION_MODES as readonly string[]).includes(value)
  );
}

export function isRetiredBusinessProfitabilityAllocationMode(value: unknown): boolean {
  return (
    value === 'contract_ccv' ||
    (typeof value === 'object' &&
      value != null &&
      'mode' in value &&
      (value as { mode: unknown }).mode === 'contract_ccv')
  );
}

export function parseBusinessProfitabilityAllocationMode(
  value: unknown,
): BusinessProfitabilityAllocationMode {
  if (isRetiredBusinessProfitabilityAllocationMode(value)) {
    return DEFAULT_BUSINESS_PROFITABILITY_ALLOCATION_MODE;
  }
  if (isBusinessProfitabilityAllocationMode(value)) return value;
  if (value && typeof value === 'object' && 'mode' in value) {
    const inner = (value as { mode: unknown }).mode;
    if (isRetiredBusinessProfitabilityAllocationMode(inner)) {
      return DEFAULT_BUSINESS_PROFITABILITY_ALLOCATION_MODE;
    }
    if (isBusinessProfitabilityAllocationMode(inner)) return inner;
  }
  return DEFAULT_BUSINESS_PROFITABILITY_ALLOCATION_MODE;
}

/** Modes that recompute live general-pool shares (not stored GCM / not direct-only). */
export function isLiveBusinessProfitabilityAllocationMode(
  mode: BusinessProfitabilityAllocationMode,
): boolean {
  return (
    mode !== 'direct_only' &&
    mode !== 'gcm_existing'
  );
}

export function shouldIncludeGeneralAllocationInProjectDisplay(
  mode: BusinessProfitabilityAllocationMode,
): boolean {
  return mode !== 'direct_only';
}