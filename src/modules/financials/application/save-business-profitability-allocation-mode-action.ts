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
  const mode = await withOrgContext((context) =>
    saveBusinessProfitabilityAllocationMode(context, rawMode),
  );
  revalidatePath('/', 'layout');
  return { mode };
}