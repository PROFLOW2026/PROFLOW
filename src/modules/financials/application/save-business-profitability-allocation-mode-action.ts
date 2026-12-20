'use server';

import { revalidatePath } from 'next/cache';
import { withOrgContext } from '@/shared/auth/session';
import {
  isBusinessProfitabilityAllocationMode,
  type BusinessProfitabilityAllocationMode,
} from '../domain/business-profitability-allocation-mode';
import { saveBusinessProfitabilityAllocationMode } from './business-profitability-allocation-mode-preference';

export async function saveBusinessProfitabilityAllocationModeAction(
  rawMode: unknown,
): Promise<{ readonly mode: BusinessProfitabilityAllocationMode }> {
  if (!isBusinessProfitabilityAllocationMode(rawMode)) {
    throw new Error('Invalid allocation mode');
  }
  const mode = await withOrgContext(async (context) => {
    const saved = await saveBusinessProfitabilityAllocationMode(context, rawMode);
    const { AUDIT_ACTIONS, recordAuditEvent } = await import('@/shared/audit');
    await recordAuditEvent(context, {
      action: AUDIT_ACTIONS.BUSINESS_PROFITABILITY_ALLOCATION_MODE_SAVED,
      entityType: 'organization_setting',
      entityId: context.organizationId,
      after: { mode: saved },
    });
    const { revalidateTag } = await import('next/cache');
    const { homeDashboardCacheTag } = await import('../domain/home-dashboard-cache');
    revalidateTag(homeDashboardCacheTag(context.organizationId), 'max');
    return saved;
  });
  revalidatePath('/', 'layout');
  return { mode };
}