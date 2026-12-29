import { describe, expect, it } from 'vitest';
import {
  resolveInstallmentPaymentState,
  resolveVerifiedInstallmentPayments,
} from '@/modules/expenses/domain/expense-installment-payment-evidence';
import { businessDate } from '@/shared/dates';
import { money } from '@/shared/money';

describe('expense installment payment evidence', () => {
  it('builds verified indexed payments from audit events', () => {
    const state = resolveInstallmentPaymentState({
      grossAmount: '1180.000000',
      currency: 'ILS',
      installmentCount: 2,
      installmentStartDate: '2026-03-01',
      expenseDate: '2026-03-01',
      cashInstallmentSchedule: null,
      installmentsPaidCount: 1,
      paidGrossAmount: '590.000000',
      paidAt: '2026-03-01',
      audits: [
        {
          action: 'expense.payment_confirmed',
          createdAt: '2026-09-06T20:14:33.150Z',
          after: {
            paidAt: '2026-03-01',
            paidGrossAmount: '590.000000',
            installmentIndex: 0,
            source: 'automatic_installment_policy',
          },
        },
      ],
    });
    expect(state.status).toBe('PAID_VERIFIED');
    expect(state.slices).toHaveLength(1);
    expect(state.slices[0]?.actualPaidAt).toBe('2026-03-01');
  });

  it('BMS owner-approved ledger: nine verified months Jan–Sep, no date_unknown', () => {
    const ledgerSlices = Array.from({ length: 9 }, (_, index) => {
      const paidAt = businessDate(`2026-${String(index + 1).padStart(2, '0')}-01`);
      return {
        installmentIndex: index,
        dueDate: paidAt,
        actualPaidAt: paidAt,
        grossPaid: money('724.080000', 'ILS'),
        verification: 'verified' as const,
        source: 'ledger' as const,
      };
    });
    const state = resolveInstallmentPaymentState({
      grossAmount: '8689.000000',
      currency: 'ILS',
      installmentCount: 12,
      installmentStartDate: '2026-01-01',
      expenseDate: '2026-01-01',
      cashInstallmentSchedule: null,
      installmentsPaidCount: 9,
      paidGrossAmount: '6516.720000',
      paidAt: '2026-09-01',
      audits: [
        {
          action: 'expense.payment_confirmed',
          createdAt: '2026-09-06T18:29:02.081Z',
          after: {
            paidAt: '2026-09-06',
            source: 'manual',
            paidGrossAmount: '8689.000000',
          },
        },
        {
          action: 'expense.payment_confirmation_voided',
          createdAt: '2026-09-07T10:00:00.000Z',
          after: null,
        },
      ],
      ledgerSlices,
    });
    expect(state.status).toBe('PAID_VERIFIED');
    expect(state.dateUnknownGross.amount).toBe('0.000000');
    expect(state.verifiedGrossTotal.amount).toBe('6516.720000');
    expect(state.slices.filter((s) => s.source === 'ledger')).toHaveLength(9);
  });

  it('manual lump audit on multi-installment expense is PAID_DATE_UNKNOWN (BMS)', () => {
    const state = resolveInstallmentPaymentState({
      grossAmount: '8689.000000',
      currency: 'ILS',
      installmentCount: 12,
      installmentStartDate: '2026-01-01',
      expenseDate: '2026-01-01',
      cashInstallmentSchedule: null,
      installmentsPaidCount: 9,
      paidGrossAmount: '8689.000000',
      paidAt: '2026-09-06',
      audits: [
        {
          action: 'expense.payment_confirmed',
          createdAt: '2026-09-06T18:29:02.081Z',
          after: {
            paidAt: '2026-09-06',
            source: 'manual',
            paidGrossAmount: '8689.000000',
          },
        },
      ],
    });
    expect(state.status).toBe('PAID_DATE_UNKNOWN');
    expect(state.verifiedGrossTotal.amount).toBe('0.000000');
    expect(state.dateUnknownGross.amount).toBe('8689.000000');
    expect(state.slices[0]?.verification).toBe('date_unknown');
    expect(state.slices[0]?.actualPaidAt).toBeNull();
  });

  it('clears verified slices when payment void reset expense row to unpaid', () => {
    const state = resolveInstallmentPaymentState({
      grossAmount: '14160.000000',
      currency: 'ILS',
      installmentCount: 12,
      installmentStartDate: '2026-01-01',
      expenseDate: '2026-01-01',
      cashInstallmentSchedule: null,
      installmentsPaidCount: 0,
      paidGrossAmount: null,
      paidAt: null,
      audits: [
        {
          action: 'expense.payment_confirmed',
          createdAt: '2026-03-15T10:00:00.000Z',
          after: {
            paidAt: '2026-03-15',
            paidGrossAmount: '1180.000000',
            installmentIndex: 0,
            source: 'manual',
          },
        },
        {
          action: 'expense.payment_confirmation_voided',
          createdAt: '2026-03-15T11:00:00.000Z',
          after: null,
        },
      ],
      ledgerSlices: [
        {
          installmentIndex: 0,
          dueDate: businessDate('2026-01-01'),
          actualPaidAt: businessDate('2026-03-15'),
          grossPaid: money('1180.000000', 'ILS'),
          verification: 'verified',
          source: 'ledger',
        },
      ],
    });
    expect(state.slices).toHaveLength(1);
    expect(resolveVerifiedInstallmentPayments({
      grossAmount: '14160.000000',
      currency: 'ILS',
      installmentCount: 12,
      installmentStartDate: '2026-01-01',
      expenseDate: '2026-01-01',
      cashInstallmentSchedule: null,
      installmentsPaidCount: 0,
      paidGrossAmount: null,
      paidAt: null,
      audits: [
        {
          action: 'expense.payment_confirmed',
          createdAt: '2026-03-15T10:00:00.000Z',
          after: {
            paidAt: '2026-03-15',
            paidGrossAmount: '1180.000000',
            installmentIndex: 0,
          },
        },
        {
          action: 'expense.payment_confirmation_voided',
          createdAt: '2026-03-15T11:00:00.000Z',
          after: null,
        },
      ],
      ledgerSlices: [],
    })).toHaveLength(0);
  });

  it('resolveVerifiedInstallmentPayments for cellular-like row', () => {
    const resolved = resolveVerifiedInstallmentPayments({
      grossAmount: '8450.000000',
      currency: 'ILS',
      installmentCount: 24,
      installmentStartDate: '2026-03-01',
      expenseDate: '2026-03-01',
      cashInstallmentSchedule: null,
      installmentsPaidCount: 1,
      paidGrossAmount: '352.080000',
      paidAt: '2026-03-01',
      audits: [
        {
          action: 'expense.payment_confirmed',
          createdAt: '2026-09-06T20:14:33.150Z',
          after: {
            paidAt: '2026-03-01',
            paidGrossAmount: '352.080000',
            installmentIndex: 0,
          },
        },
      ],
    });
    expect(resolved.length).toBeGreaterThanOrEqual(1);
    expect(resolved[0]?.grossPaid.amount).toBe('352.080000');
  });

  it('uses ledger payment dates even when installment count stayed at 1', () => {
    const resolved = resolveVerifiedInstallmentPayments({
      grossAmount: '14160.000000',
      currency: 'ILS',
      installmentCount: 1,
      installmentStartDate: '2026-11-10',
      expenseDate: '2026-11-10',
      cashInstallmentSchedule: null,
      installmentsPaidCount: 0,
      paidGrossAmount: null,
      paidAt: null,
      audits: [],
      ledgerSlices: [
        {
          installmentIndex: 0,
          dueDate: null,
          actualPaidAt: businessDate('2026-11-20'),
          grossPaid: money('7080.000000', 'ILS'),
          verification: 'verified',
          source: 'ledger',
        },
        {
          installmentIndex: 1,
          dueDate: null,
          actualPaidAt: businessDate('2027-01-15'),
          grossPaid: money('7080.000000', 'ILS'),
          verification: 'verified',
          source: 'ledger',
        },
      ],
    });
    expect(resolved).toHaveLength(2);
    expect(resolved[0]?.actualPaidAt).toBe('2026-11-20');
    expect(resolved[1]?.actualPaidAt).toBe('2027-01-15');
  });
});
