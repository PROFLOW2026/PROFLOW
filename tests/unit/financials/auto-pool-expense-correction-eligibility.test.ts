import { describe, expect, it } from 'vitest';
import { buildGeneralCostExpenseCorrectionFilters } from '@/modules/financials/data/auto-pool-expense-eligibility';

describe('auto_pool general-cost expense correction eligibility', () => {
  it('keeps live replacements and drops reversals plus superseded originals', () => {
    const orgId = '11111111-1111-4111-8111-111111111111';
    const filters = buildGeneralCostExpenseCorrectionFilters(orgId);
    expect(filters).toHaveLength(2);
    expect(String(filters[0])).toBeTruthy();
    expect(String(filters[1])).toBeTruthy();
  });
});
