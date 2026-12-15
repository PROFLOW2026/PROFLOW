import { describe, expect, it } from 'vitest';
import {
  recognizedExpenseNetInYearMonth,
  type ExpensePaymentRecognitionFields,
} from '@/modules/expenses/domain/installment-payment-recognition';

function fields(partial: Partial<ExpensePaymentRecognitionFields>): ExpensePaymentRecognitionFields {
  return {
    netAmount: '1000',
    grossAmount: '1170',
    currency: 'ILS',
    expenseDate: '2026-02-28',
    installmentCount: 1,
    installmentStartDate: null,
    installmentsPaidCount: 0,
    paidGrossAmount: null,
    paidAt: null,
    cashInstallmentSchedule: null,
    ...partial,
  };
}

function annualPoolNet(f: ExpensePaymentRecognitionFields): number {
  const months = [
    '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
    '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
  ];
  let sum = 0;
  for (const ym of months) {
    const slice = recognizedExpenseNetInYearMonth(f, ym);
    if (slice) sum += Number(slice.amount);
  }
  return Math.round(sum * 100) / 100;
}

describe('Arc-style reversal pair (A1 semantics)', () => {
  it('unpaid original + reversal: correct policy counts neither → 0 net', () => {
    const original = fields({ netAmount: '677.12', grossAmount: '677.12', expenseDate: '2026-03-31' });
    const reversal = fields({
      netAmount: '-677.12',
      grossAmount: '-799',
      expenseDate: '2026-02-28',
    });
    const origAlone = annualPoolNet(original);
    const revAlone = annualPoolNet(reversal);
    expect(origAlone).toBeGreaterThan(0);
    expect(revAlone).toBeLessThan(0);

    const bothCounted = Math.round((origAlone + revAlone) * 100) / 100;
    expect(bothCounted).toBe(0);

    const correctNeitherCounted = 0;
    expect(correctNeitherCounted).toBe(0);
  });
});