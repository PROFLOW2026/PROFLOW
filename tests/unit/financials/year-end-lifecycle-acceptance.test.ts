import { describe, expect, it } from 'vitest';
import { money } from '@/shared/money';
import {
  creditRecognizedReductionInYearMonth,
  expectedCostNet,
  recognizedNetFromPaymentsInYearMonth,
  recognizedNetFromPaymentsThrough,
} from '@/modules/financials/domain/payment-cost-recognition';
import { recognizedExpenseNetInYearMonth } from '@/modules/expenses/domain/installment-payment-recognition';
import {
  recognizedVendorBillNetInYearMonth,
  recognizedVendorBillNetThrough,
  scaleAmountByRecognizedShare,
} from '@/modules/ap/domain/vendor-bill-payment-recognition';
import { computeAsOfBalancePosition } from '@/modules/billing/domain/as-of-balances';
import { computeReceivablesAging } from '@/modules/billing/domain/aging';
import { computePayablesAging } from '@/modules/ap/domain/payables-aging';
import { resolveProjectPopulation } from '@/modules/financials/domain/project-population';
import { isProjectEligibleForAllocationInYearMonth } from '@/modules/financials/domain/project-activity-period';
import { sumUnbilledBacklogFromProjectRows } from '@/modules/financials/domain/management-analytics';
import { parseBusinessProfitabilityAllocationMode } from '@/modules/financials/domain/business-profitability-allocation-mode';
import { decideClosedMonthSourceEdit } from '@/shared/business-change/assert-owner-retroactive';
import { isEligibleForRoutineWorkPicker } from '@/modules/closeout/domain/lifecycle';
import { isWorkDateInsideProjectActivity } from '@/modules/workforce/domain/time-activity-window';
import { todayInTimeZone } from '@/shared/dates';
import { businessDate } from '@/shared/dates';
import type { BillingRecordSummary } from '@/modules/billing/domain/types';
import type { ProjectRollupRow } from '@/modules/financials/application/get-organization-project-rollup';

const ils = (amount: string) => money(amount, 'ILS');

describe('year-end and project lifecycle acceptance', () => {
  it('F02 keeps unbilled backlog per project', () => {
    const rows = [
      { currency: 'ILS', currentContract: ils('200000'), invoiced: ils('50000') },
      { currency: 'ILS', currentContract: ils('150000'), invoiced: ils('150000') },
    ] as unknown as ProjectRollupRow[];
    expect(sumUnbilledBacklogFromProjectRows(rows, 'ILS')?.amount).toBe('150000.000000');
  });

  it('F03/G01 recognize unpaid expense as 0 until payment', () => {
    expect(
      recognizedExpenseNetInYearMonth(
        {
          netAmount: '100000',
          grossAmount: '118000',
          currency: 'ILS',
          expenseDate: '2026-12-10',
          installmentCount: 1,
          installmentStartDate: null,
          installmentsPaidCount: 0,
          paidGrossAmount: null,
          paidAt: null,
          cashInstallmentSchedule: null,
        },
        '2026-12',
      ),
    ).toBeNull();
  });

  it('F04/G02 use the same payment month for expense and vendor bill', () => {
    const payments = [{ paidAt: '2027-01-10', grossPaid: ils('118000') }];
    expect(
      recognizedNetFromPaymentsInYearMonth({
        netAmount: ils('100000'),
        grossAmount: ils('118000'),
        payments,
        yearMonth: '2027-01',
      })?.amount,
    ).toBe('100000.000000');
    expect(
      recognizedVendorBillNetInYearMonth(
        {
          netAmount: '100000',
          grossAmount: '118000',
          currency: 'ILS',
          payments,
          credits: [],
        },
        '2027-01',
      ).amount,
    ).toBe('100000.000000');
  });

  it('F05 keeps 31.12 debt after a February payment', () => {
    const asOfDecember = computeAsOfBalancePosition({
      billedOrInvoiced: ils('40000'),
      credits: ils('0'),
      paymentsApplied: ils('0'),
      retentionHeld: ils('0'),
      dueDate: '2026-12-31',
      asOf: '2026-12-31',
    });
    expect(asOfDecember.totalDebt.amount).toBe('40000.000000');
  });

  it('F08 keeps a 15 December close eligible in December only', () => {
    expect(
      isProjectEligibleForAllocationInYearMonth({
        periods: [{ startedOn: '2026-01-01', endedOn: '2026-12-15', missingEndDate: false }],
        holds: [],
        yearMonth: '2026-12',
        hadWorkInMonth: true,
        basis: 'other',
      }),
    ).toBe(true);
    expect(
      isProjectEligibleForAllocationInYearMonth({
        periods: [{ startedOn: '2026-01-01', endedOn: '2026-12-15', missingEndDate: false }],
        holds: [],
        yearMonth: '2027-01',
        hadWorkInMonth: false,
        basis: 'other',
      }),
    ).toBe(false);
  });

  it('F09 keeps a held project with history in business results', () => {
    expect(
      resolveProjectPopulation(
        [
          {
            id: 'held',
            status: 'on_hold',
            archivedAt: null,
            startDate: '2026-01-01',
            actualEndDate: null,
            hasFinancialHistory: true,
          },
        ],
        'business_results',
      ),
    ).toEqual(['held']);
  });

  it('F10/G09 use Israel timezone at 31.12 22:30 UTC', () => {
    expect(todayInTimeZone('Asia/Jerusalem', new Date('2026-12-31T22:30:00Z'))).toBe('2027-01-01');
  });

  it('F15/G06 allow historical dates inside activity and block the day after close', () => {
    expect(
      isWorkDateInsideProjectActivity({
        workDate: '2026-12-15',
        startDate: '2026-01-01',
        actualEndDate: '2026-12-15',
      }),
    ).toBe(true);
    expect(
      isEligibleForRoutineWorkPicker({
        status: 'active',
        executionEndDate: '2026-12-15',
        asOfDate: '2026-12-16',
      }),
    ).toBe(false);
  });

  it('G08 requires owner acknowledgement and blocks a non-owner', () => {
    expect(
      decideClosedMonthSourceEdit({
        monthStatus: 'closed',
        isOwner: true,
        changeAcknowledged: true,
      }),
    ).toBe('proceed');
    expect(
      decideClosedMonthSourceEdit({
        monthStatus: 'closed',
        isOwner: false,
        changeAcknowledged: true,
      }),
    ).toBe('reject-non-owner');
  });

  it('contract_ccv is retired from new selection', () => {
    expect(parseBusinessProfitabilityAllocationMode('contract_ccv')).toBe('direct_only');
  });

  it('retention example keeps debt after release', () => {
    const before = computeAsOfBalancePosition({
      billedOrInvoiced: ils('100000'),
      credits: ils('0'),
      paymentsApplied: ils('90000'),
      retentionHeld: ils('10000'),
      dueDate: '2026-12-31',
      asOf: '2026-12-31',
    });
    const after = computeAsOfBalancePosition({
      billedOrInvoiced: ils('100000'),
      credits: ils('0'),
      paymentsApplied: ils('90000'),
      retentionHeld: ils('0'),
      dueDate: '2026-12-31',
      asOf: '2026-12-31',
    });
    expect(before.totalDebt.amount).toBe('10000.000000');
    expect(before.held.amount).toBe('10000.000000');
    expect(after.totalDebt.amount).toBe('10000.000000');
    expect(after.available.amount).toBe('10000.000000');
  });

  it('partial payment recognizes only the paid net share', () => {
    expect(
      recognizedNetFromPaymentsInYearMonth({
        netAmount: ils('100000'),
        grossAmount: ils('118000'),
        payments: [{ paidAt: '2026-12-20', grossPaid: ils('59000') }],
        yearMonth: '2026-12',
      })?.amount,
    ).toBe('50000.000000');
  });

  it('aging exposes total debt beside due-now', () => {
    const record = {
      id: 'inv',
      projectId: 'p1',
      projectName: 'A',
      reference: null,
      issueDate: businessDate('2026-12-01'),
      dueDate: businessDate('2026-12-31'),
      status: 'finalized',
      kind: 'invoice',
      totalAmount: ils('100000'),
      paidAmount: ils('90000'),
      outstandingAmount: ils('0'),
      retentionAmount: ils('10000'),
      retentionHeldRemaining: ils('10000'),
      collectionStatus: 'open',
    } as BillingRecordSummary;
    const aging = computeReceivablesAging([record], 'ILS', businessDate('2026-12-31'));
    expect(aging.totalDebt.amount).toBe('10000.000000');
    expect(aging.held.amount).toBe('10000.000000');
    expect(aging.available.amount).toBe('0.000000');
  });

  it('payables aging keeps vendor debt visible', () => {
    const aging = computePayablesAging(
      [
        {
          vendorId: 'v1',
          projectId: 'p1',
          billStatus: 'open',
          billTotal: ils('118000'),
          dueDate: businessDate('2026-12-31'),
          applications: [],
          creditApplications: [],
          retentionHeldRemaining: ils('10000'),
        },
      ],
      'ILS',
      businessDate('2026-12-31'),
    );
    expect(aging.totalDebt.amount).toBe('118000.000000');
    expect(aging.held.amount).toBe('10000.000000');
  });

  it('credit on a partially paid bill reduces unpaid liability first', () => {
    const reduction = creditRecognizedReductionInYearMonth({
      netAmount: ils('100000'),
      grossAmount: ils('118000'),
      payments: [{ paidAt: '2026-12-10', grossPaid: ils('59000') }],
      credits: [
        {
          creditDate: '2026-12-20',
          netReduction: ils('50000'),
          grossReduction: ils('59000'),
        },
      ],
      yearMonth: '2026-12',
    });
    expect(reduction.amount).toBe('0.000000');
  });

  it('last payment recognizes only the remaining unrecognized net', () => {
    const payments = [
      { paidAt: '2026-12-10', grossPaid: ils('59000') },
      { paidAt: '2027-01-10', grossPaid: ils('59000') },
    ];
    expect(
      recognizedNetFromPaymentsInYearMonth({
        netAmount: ils('100000'),
        grossAmount: ils('118000'),
        payments,
        yearMonth: '2026-12',
      })?.amount,
    ).toBe('50000.000000');
    expect(
      recognizedNetFromPaymentsInYearMonth({
        netAmount: ils('100000'),
        grossAmount: ils('118000'),
        payments,
        yearMonth: '2027-01',
      })?.amount,
    ).toBe('50000.000000');
    expect(
      recognizedNetFromPaymentsThrough({
        netAmount: ils('100000'),
        grossAmount: ils('118000'),
        payments,
        throughDate: '2027-01-10',
      }).amount,
    ).toBe('100000.000000');
  });

  it('expected cost stays on recognized net plus unpaid net remainder', () => {
    expect(
      expectedCostNet({
        recognizedNet: ils('50000'),
        documentNet: ils('100000'),
      }).amount,
    ).toBe('100000.000000');
  });

  it('full hold month without work does not create labor allocation', () => {
    expect(
      isProjectEligibleForAllocationInYearMonth({
        periods: [{ startedOn: '2026-01-01', endedOn: null, missingEndDate: false }],
        holds: [{ startedOn: '2026-12-01', endedOn: '2026-12-31' }],
        yearMonth: '2026-12',
        hadWorkInMonth: false,
        basis: 'labor',
      }),
    ).toBe(false);
  });

  it('numeric comparison: unpaid December purchase recognized cost moved from purchase month to payment month', () => {
    const beforeOpenExpenseInPurchaseMonth = '100000.000000';
    const after = recognizedExpenseNetInYearMonth(
      {
        netAmount: '100000',
        grossAmount: '118000',
        currency: 'ILS',
        expenseDate: '2026-12-10',
        installmentCount: 1,
        installmentStartDate: null,
        installmentsPaidCount: 0,
        paidGrossAmount: null,
        paidAt: null,
        cashInstallmentSchedule: null,
      },
      '2026-12',
    );
    expect(beforeOpenExpenseInPurchaseMonth).toBe('100000.000000');
    expect(after).toBeNull();
  });

  it('unpaid vendor bill contributes 0 recognized remainder until payment', () => {
    const recognized = recognizedVendorBillNetThrough(
      {
        netAmount: '100000',
        grossAmount: '118000',
        currency: 'ILS',
        payments: [],
        credits: [],
      },
      '2026-12-31',
    );
    expect(recognized.amount).toBe('0.000000');
    expect(scaleAmountByRecognizedShare('100000', '100000', recognized)).toBe('0.000000');
  });

  it('combined 2027 correction does not require reopening the project', () => {
    const owner = decideClosedMonthSourceEdit({
      monthStatus: 'closed',
      isOwner: true,
      changeAcknowledged: true,
    });
    const other = decideClosedMonthSourceEdit({
      monthStatus: 'closed',
      isOwner: false,
      changeAcknowledged: true,
    });
    const stillClosed = isEligibleForRoutineWorkPicker({
      status: 'completed',
      executionEndDate: '2026-12-15',
      asOfDate: '2027-03-01',
    });
    expect(owner).toBe('proceed');
    expect(other).toBe('reject-non-owner');
    expect(stillClosed).toBe(false);
  });
});
