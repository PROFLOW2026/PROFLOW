import 'server-only';

import { ValidationError } from '@/shared/errors';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import type { OrgContext } from '@/shared/auth/context';
import {
  getOrganizationSettingValue,
  upsertOrganizationSettingValue,
} from '@/modules/tenancy';
import {
  BUSINESS_PROFITABILITY_ALLOCATION_MODE_SETTING_KEY,
  DEFAULT_BUSINESS_PROFITABILITY_ALLOCATION_MODE,
  isBusinessProfitabilityAllocationMode,
  isRetiredBusinessProfitabilityAllocationMode,
  parseBusinessProfitabilityAllocationMode,
  type BusinessProfitabilityAllocationMode,
} from '../domain/business-profitability-allocation-mode';

type PreferencePayload = {
  readonly byUserId?: Record<string, BusinessProfitabilityAllocationMode>;
};

/** Owner / finance — business-wide general expense allocation (not project-only KPIs). */
export function canUseBusinessProfitabilityAllocationMode(context: OrgContext): boolean {
  return (
    hasPermission(context, PERMISSIONS.EXPENSES_READ) &&
    hasPermission(context, PERMISSIONS.WORKFORCE_COST_READ) &&
    hasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ) &&
    hasPermission(context, PERMISSIONS.PROJECT_PROFIT_READ)
  );
}

export async function resolveBusinessProfitabilityAllocationMode(
  context: OrgContext,
): Promise<BusinessProfitabilityAllocationMode> {
  if (!canUseBusinessProfitabilityAllocationMode(context)) {
    return DEFAULT_BUSINESS_PROFITABILITY_ALLOCATION_MODE;
  }
  const raw = await getOrganizationSettingValue<PreferencePayload>(
    context.db,
    context.organizationId,
    BUSINESS_PROFITABILITY_ALLOCATION_MODE_SETTING_KEY,
  );
  const perUser = raw?.byUserId ?? {};
  const mine = perUser[context.userId];
  return parseBusinessProfitabilityAllocationMode(mine);
}

export async function storedAllocationModeWasRetired(context: OrgContext): Promise<boolean> {
  if (!canUseBusinessProfitabilityAllocationMode(context)) return false;
  const raw = await getOrganizationSettingValue<PreferencePayload>(
    context.db,
    context.organizationId,
    BUSINESS_PROFITABILITY_ALLOCATION_MODE_SETTING_KEY,
  );
  return isRetiredBusinessProfitabilityAllocationMode(raw?.byUserId?.[context.userId]);
}

export async function saveBusinessProfitabilityAllocationMode(
  context: OrgContext,
  mode: unknown,
): Promise<BusinessProfitabilityAllocationMode> {
  if (!canUseBusinessProfitabilityAllocationMode(context)) {
    throw new ValidationError([{ path: 'mode', message: 'Not allowed' }]);
  }
  if (!isBusinessProfitabilityAllocationMode(mode)) {
    throw new ValidationError([{ path: 'mode', message: 'Invalid allocation mode' }]);
  }
  const existing =
    (await getOrganizationSettingValue<PreferencePayload>(
      context.db,
      context.organizationId,
      BUSINESS_PROFITABILITY_ALLOCATION_MODE_SETTING_KEY,
    )) ?? {};
  const byUserId = { ...(existing.byUserId ?? {}), [context.userId]: mode };
  await upsertOrganizationSettingValue(
    context.db,
    context.organizationId,
    BUSINESS_PROFITABILITY_ALLOCATION_MODE_SETTING_KEY,
    { byUserId },
  );
  return mode;
}