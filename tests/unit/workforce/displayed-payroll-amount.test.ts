import { describe, expect, it } from 'vitest';
import {
  displayedPayrollAmount,
  resolveFullPayrollPaymentAmount,
} from '@/modules/workforce/domain/payroll-obligation';

describe('displayedPayrollAmount', () => {
  it('shows the corrected paid amount after a manual cost alignment', () => {
    expect(
      displayedPayrollAmount({
        paidAt: '2026-10-11',
        paidAmount: '8205.000000',
        expectedAmount: '8250.000000',
      }),
    ).toBe('8205.000000');
  });

  it('shows the expected amount while the month is still unpaid', () => {
    expect(
      displayedPayrollAmount({
        paidAt: null,
        paidAmount: null,
        expectedAmount: '33000.000000',
      }),
    ).toBe('33000.000000');
  });
});

describe('resolveFullPayrollPaymentAmount', () => {
  it('uses the approved actual employer cost for a full payment', () => {
    expect(
      resolveFullPayrollPaymentAmount({
        expectedAmount: '33000.000000',
        monthKnownAmount: '34958.000000',
        monthKnownQuality: 'actual',
      }),
    ).toBe('34958.000000');
  });

  it('keeps an explicit partial amount', () => {
    expect(
      resolveFullPayrollPaymentAmount({
        expectedAmount: '34958.000000',
        explicitPaidAmount: '10000.000000',
        monthKnownAmount: '34958.000000',
        monthKnownQuality: 'actual',
      }),
    ).toBe('10000.000000');
  });

  it('falls back to the estimate when no actual cost is approved', () => {
    expect(
      resolveFullPayrollPaymentAmount({
        expectedAmount: '33000.000000',
        monthKnownAmount: '33000.000000',
        monthKnownQuality: 'estimated',
      }),
    ).toBe('33000.000000');
  });
});
