import { describe, expect, it } from 'vitest';
import { canUseBusinessProfitabilityAllocationMode } from '@/modules/financials/application/business-profitability-allocation-mode-preference';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import type { OrgContext } from '@/shared/auth/context';

function ctx(permissions: string[]): OrgContext {
  return {
    userId: 'u1',
    organizationId: 'o1',
    locale: 'he-IL',
    organization: { baseCurrency: 'ILS', timezone: 'Asia/Jerusalem', name: 'T' },
    db: {} as OrgContext['db'],
    permissions: new Set(permissions),
  } as unknown as OrgContext;
}

describe('canUseBusinessProfitabilityAllocationMode', () => {
  it('allows finance-style permission bundle', () => {
    expect(
      canUseBusinessProfitabilityAllocationMode(
        ctx([
          PERMISSIONS.EXPENSES_READ,
          PERMISSIONS.WORKFORCE_COST_READ,
          PERMISSIONS.PROJECT_FINANCIALS_READ,
          PERMISSIONS.PROJECT_PROFIT_READ,
        ]),
      ),
    ).toBe(true);
  });

  it('denies profit without business expense visibility', () => {
    expect(
      canUseBusinessProfitabilityAllocationMode(
        ctx([PERMISSIONS.PROJECT_FINANCIALS_READ, PERMISSIONS.PROJECT_PROFIT_READ]),
      ),
    ).toBe(false);
  });

  it('denies worker expense read without profit bundle', () => {
    expect(
      canUseBusinessProfitabilityAllocationMode(
        ctx([PERMISSIONS.EXPENSES_READ, PERMISSIONS.PROJECT_FINANCIALS_READ]),
      ),
    ).toBe(false);
  });
});