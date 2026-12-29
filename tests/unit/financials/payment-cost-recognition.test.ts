import { describe, expect, it } from 'vitest';
import { money } from '@/shared/money';
import {
  creditRecognizedReductionInYearMonth,
  expectedCostNet,
  recognizedNetFromPaymentsInYearMonth,
} from '@/modules/financials/domain/payment-cost-recognition';
import { recognizedVendorBillNetInYearMonth } from '@/modules/ap/domain/vendor-bill-payment-recognition';
import { computeAsOfBalancePosition } from '@/modules/billing/domain/as-of-balances';
import { resolveProjectPopulation } from '@/modules/financials/domain/project-population';
import { isProjectEligibleForAllocationInYearMonth } from '@/modules/financials/domain/project-activity-period';
import { parseBusinessProfitabilityAllocationMode } from '@/modules/financials/domain/business-profitability-allocation-mode';
import { decideClosedMonthSourceEdit } from '@/shared/business-change/assert-owner-retroactive';

const ils = (amount: string) => money(amount, 'ILS');

describe('payment-based recognized cost', () => {
  it('recognizes 0 in December and 100000 in January for a January payment', () => {
    const payments = [{ paidAt: '2027-01-10', grossPaid: ils('118000') }];
    expect(
      recognizedNetFromPaymentsInYearMonth({
        netAmount: ils('100000'),
        grossAmount: ils('118000'),
        payments,
        yearMonth: '2026-12',
      }),
    ).toBeNull();
    expect(
      recognizedNetFromPaymentsInYearMonth({
        netAmount: ils('100000'),
        grossAmount: ils('118000'),
        payments,
        yearMonth: '2027-01',
      })?.amount,
    ).toBe('100000.000000');
  });

  it('recognizes only the paid net share on a partial payment', () => {
    expect(
      recognizedNetFromPaymentsInYearMonth({
        netAmount: ils('100000'),
        grossAmount: ils('118000'),
        payments: [{ paidAt: '2026-12-20', grossPaid: ils('59000') }],
        yearMonth: '2026-12',
      })?.amount,
    ).toBe('50000.000000');
  });

  it('uses the same payment rule for a vendor bill', () => {
    expect(
      recognizedVendorBillNetInYearMonth(
        {
          netAmount: '100000',
          grossAmount: '118000',
          currency: 'ILS',
          payments: [{ paidAt: '2027-01-10', grossPaid: ils('118000') }],
          credits: [],
        },
        '2026-12',
      ).amount,
    ).toBe('0.000000');
  });

  it('lets a credit reduce unpaid liability before recognized cost', () => {
    const reduction = creditRecognizedReductionInYearMonth({
      netAmount: ils('100000'),
      grossAmount: ils('118000'),
      payments: [{ paidAt: '2026-12-10', grossPaid: ils('59000') }],
      credits: [
        {
          creditDate: '2027-01-05',
          netReduction: ils('10000'),
          grossReduction: ils('11800'),
        },
      ],
      yearMonth: '2027-01',
    });
    expect(reduction.amount).toBe('0.000000');
  });

  it('keeps expected cost on net recognized plus unpaid net remainder', () => {
    expect(
      expectedCostNet({
        recognizedNet: ils('50000'),
        documentNet: ils('100000'),
      }).amount,
    ).toBe('100000.000000');
  });
});

describe('as-of balances and retention', () => {
  it('keeps total debt after retention release until cash arrives', () => {
    const before = computeAsOfBalancePosition({
      billedOrInvoiced: ils('100000'),
      credits: ils('0'),
      paymentsApplied: ils('90000'),
      retentionHeld: ils('10000'),
      dueDate: '2026-12-31',
      asOf: '2026-12-31',
    });
    expect(before.totalDebt.amount).toBe('10000.000000');
    expect(before.held.amount).toBe('10000.000000');
    expect(before.available.amount).toBe('0.000000');

    const afterRelease = computeAsOfBalancePosition({
      billedOrInvoiced: ils('100000'),
      credits: ils('0'),
      paymentsApplied: ils('90000'),
      retentionHeld: ils('0'),
      dueDate: '2026-12-31',
      asOf: '2026-12-31',
    });
    expect(afterRelease.totalDebt.amount).toBe('10000.000000');
    expect(afterRelease.available.amount).toBe('10000.000000');
  });
});

describe('populations, allocation, owner gate, retired mode', () => {
  it('keeps a completed project with history in business results', () => {
    const ids = resolveProjectPopulation(
      [
        {
          id: 'closed',
          status: 'completed',
          archivedAt: null,
          startDate: '2026-01-01',
          actualEndDate: '2026-12-15',
          hasFinancialHistory: true,
        },
      ],
      'business_results',
    );
    expect(ids).toEqual(['closed']);
  });

  it('keeps a project that ended on 15 December eligible in December', () => {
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

  it('requires owner acknowledgement on a closed month', () => {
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
    expect(
      decideClosedMonthSourceEdit({
        monthStatus: 'closed',
        isOwner: true,
        changeAcknowledged: false,
      }),
    ).toBe('reject-acknowledgement');
  });

  it('maps a stored contract_ccv preference to direct_only', () => {
    expect(parseBusinessProfitabilityAllocationMode('contract_ccv')).toBe('direct_only');
  });
});
