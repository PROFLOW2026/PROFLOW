import { describe, expect, it } from 'vitest';
import { resolveOwnerManagerPayrollExpectedAmount } from '@/modules/workforce/domain/payroll-obligation';

describe('resolveOwnerManagerPayrollExpectedAmount', () => {
  it('uses the stored month cost', () => {
    expect(
      resolveOwnerManagerPayrollExpectedAmount({
        monthKnownAmount: '34958.000000',
      }),
    ).toBe('34958.000000');
  });

  it('returns null when the month cost was never applied', () => {
    expect(
      resolveOwnerManagerPayrollExpectedAmount({
        monthKnownAmount: null,
      }),
    ).toBeNull();
  });
});
