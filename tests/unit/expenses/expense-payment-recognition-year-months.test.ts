import { describe, expect, it } from 'vitest';
import {
  listExpensePaymentRecognitionYearMonths,
  type ExpensePaymentRecognitionFields,
} from '@/modules/expenses/domain/installment-payment-recognition';

function fields(partial: Partial<ExpensePaymentRecognitionFields>): ExpensePaymentRecognitionFields {
  return {
    netAmount: '1000',
    grossAmount: '1170',
    taxAmount: '170',
    currency: 'ILS',
    expenseDate: '2026-01-15',
    installmentCount: 1,
    installmentStartDate: null,
    installmentsPaidCount: 0,
    paidGrossAmount: null,
    paidAt: null,
    cashInstallmentSchedule: null,
    ...partial,
  };
}

describe('listExpensePaymentRecognitionYearMonths', () => {
  it('includes unpaid purchase month and paid month separately', () => {
    const unpaid = listExpensePaymentRecognitionYearMonths(fields({}), '2026-03');
    expect(unpaid).toEqual(['2026-01']);

    const paid = listExpensePaymentRecognitionYearMonths(
      fields({
        paidGrossAmount: '1170',
        paidAt: '2026-03-10',
        installmentsPaidCount: 1,
      }),
      '2026-03',
    );
    expect(paid).toEqual(['2026-03']);
  });

  it('returns empty when nothing recognized through month', () => {
    const months = listExpensePaymentRecognitionYearMonths(
      fields({ expenseDate: '2026-05-01' }),
      '2026-04',
    );
    expect(months).toEqual([]);
  });
});