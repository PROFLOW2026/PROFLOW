import { cache } from 'react';
import type { FinancialsBillingBundle } from '../data/financials-read-bundle.repository';

/**
 * One billing-bundle read per request, shared by project financials and the
 * cash outlook. Keyed by organization and project. Not a cross-request cache.
 */
const billingBundleSlot = cache(
  () => new Map<string, Promise<FinancialsBillingBundle>>(),
);

export function shareFinancialsBillingBundle(
  organizationId: string,
  projectId: string,
  load: () => Promise<FinancialsBillingBundle>,
): Promise<FinancialsBillingBundle> {
  const map = billingBundleSlot();
  const key = `${organizationId}:${projectId}`;
  const existing = map.get(key);
  if (existing) return existing;
  const pending = load().catch((error: unknown) => {
    map.delete(key);
    throw error;
  });
  map.set(key, pending);
  return pending;
}
