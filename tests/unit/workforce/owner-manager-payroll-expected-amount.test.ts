import { describe, expect, it } from 'vitest';
import { resolveOwnerManagerPayrollExpectedAmount } from '@/modules/workforce/domain/payroll-obligation';

describe('resolveOwnerManagerPayrollExpectedAmount', () => {
  it('prefers the stored month cost and does not replace it with a draft', () => {
    expect(
      resolveOwnerManagerPayrollExpectedAmount({
        monthKnownAmount: '34958.000000',
        draftSkipped: false,
        draftKnownAmount: '33000.000000',
      }),
    ).toBe('34958.000000');
  });

  it('uses the read-only draft when the month cost is missing', () => {
    expect(
      resolveOwnerManagerPayrollExpectedAmount({
        monthKnownAmount: null,
        draftSkipped: false,
        draftKnownAmount: '33000.000000',
      }),
    ).toBe('33000.000000');
  });

  it('returns null when neither month cost nor draft can produce an amount', () => {
    expect(
      resolveOwnerManagerPayrollExpectedAmount({
        monthKnownAmount: null,
        draftSkipped: true,
        draftKnownAmount: '33000.000000',
      }),
    ).toBeNull();
  });
});
