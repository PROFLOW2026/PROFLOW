import { describe, expect, it } from 'vitest';
import { money } from '@/shared/money';
import { remainingCollectFromProject } from '@/modules/financials/domain/remaining-collect-from-project';
import { currentContractGrossFromOriginal } from '@/modules/financials/domain/contract-gross';
import { foldBillingRowsFromBundle } from '@/modules/financials/application/fold-financials-billing-bundle';
import { computeBillingPositionFromRows } from '@/modules/financials/data/billing.repository';

describe('remainingCollectFromProject', () => {
  it('Pines: contract minus actual receipts, unpaid billings ignored', () => {
    const remaining = remainingCollectFromProject({
      currency: 'ILS',
      contractNet: money('470000', 'ILS'),
      contractGross: money('554600', 'ILS'),
      clientCollectedNet: money('305500', 'ILS'),
      clientCollectedGross: money('360490', 'ILS'),
    });
    expect(remaining.net.amount).toBe('164500.000000');
    expect(remaining.gross.amount).toBe('194110.000000');
  });

  it('adds private agreed value and private receipts once', () => {
    const remaining = remainingCollectFromProject({
      currency: 'ILS',
      contractNet: money('380000', 'ILS'),
      contractGross: money('448400', 'ILS'),
      privateAgreedNet: money('11100', 'ILS'),
      privateAgreedGross: money('13098', 'ILS'),
      clientCollectedNet: money('320092.39', 'ILS'),
      clientCollectedGross: money('377709.0202', 'ILS'),
      privateCollectedNet: money('11100', 'ILS'),
      privateCollectedGross: money('13098', 'ILS'),
    });
    expect(remaining.net.amount).toBe('59907.610000');
    expect(remaining.gross.amount).toBe('70690.979800');
  });
});

describe('currentContractGrossFromOriginal', () => {
  it('keeps the stored original VAT ratio on the current net', () => {
    const gross = currentContractGrossFromOriginal({
      currentNet: money('470000', 'ILS'),
      originalNetAmount: '470000',
      originalGrossAmount: '554600',
    });
    expect(gross.amount).toBe('554600.000000');
  });
});

describe('project financials fold keeps invoice VAT for collected gross', () => {
  it('Pines collected gross is 360490 after taxAmount is folded', () => {
    const folded = foldBillingRowsFromBundle({
      records: [
        {
          id: 'a17835ee-3708-433d-a4bb-90626ea13779',
          dueDate: null,
          kind: 'invoice',
          status: 'finalized',
          totalAmount: '41300.000000',
          subtotalAmount: '35000.000000',
          taxAmount: '6300.000000',
          currency: 'ILS',
          retentionHeldRemaining: '0',
        },
      ],
      payments: [
        {
          billingRecordId: 'a17835ee-3708-433d-a4bb-90626ea13779',
          amount: '35000.000000',
          amountBasis: 'net',
          currency: 'ILS',
          status: 'recorded',
        },
      ],
    });
    const position = computeBillingPositionFromRows(folded, 'ILS');
    expect(position.netPaid.amount).toBe('35000.000000');
    expect(position.paid.amount).toBe('41300.000000');
  });
});
