import { describe, expect, it } from 'vitest';
import { composeProjectFinancials } from '@/modules/financials/application/compose-project-financials';
import {
  agreedNetForStatus,
  analyticalLaborCost,
  analyticalLinkedCost,
  capLinkedShares,
  creditInheritsPrivateIdentity,
  linkWithinCap,
  statusCountsInInternalValue,
  unbilledRemainder,
} from '@/modules/private-works/domain/money';
import { composePrivateCollectionSplit } from '@/modules/private-works/domain/totals';
import { ROLE_TEMPLATES } from '@/shared/permissions/role-templates';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { money, zeroMoney } from '@/shared/money';
import Decimal from 'decimal.js';

function expectMoney(actual: string | undefined, expected: string) {
  expect(new Decimal(actual ?? 'NaN').toFixed(2)).toBe(new Decimal(expected).toFixed(2));
}

const ILS = 'ILS';

function baseCompose(privateWorksAgreedNet?: ReturnType<typeof money> | null) {
  return composeProjectFinancials({
    projectId: 'p1',
    currency: ILS,
    expectedRemainingCostAmount: null,
    canReadCommercial: true,
    canReadBilling: true,
    canReadProfit: true,
    commercialData: {
      currency: ILS,
      position: {
        originalContractValue: money('820000', ILS),
        approvedAdditions: money('30000', ILS),
        approvedReductions: zeroMoney(ILS),
        currentContractValue: money('850000', ILS),
        pendingChanges: zeroMoney(ILS),
      },
    },
    billingRows: { currency: ILS, records: [] },
    expenseContributions: [],
    laborInput: null,
    committed: { total: zeroMoney(ILS), excludedForeignCurrencyCount: 0 },
    openAp: { total: zeroMoney(ILS), excludedForeignCurrencyCount: 0, billCount: 0 },
    recognizedVendor: null,
    ...(privateWorksAgreedNet === undefined ? {} : { privateWorksAgreedNet }),
  });
}

describe('private work money', () => {
  it('keeps a finished paid work in internal value and drops only a cancelled agreed value', () => {
    const events = [{ amountNet: '25000.00' }];
    expectMoney(agreedNetForStatus('done', events, ILS).amount, '25000.00');
    expect(statusCountsInInternalValue('done')).toBe(true);
    expectMoney(agreedNetForStatus('cancelled', events, ILS).amount, '0.00');
    expectMoney(unbilledRemainder(money('25000', ILS), money('25000', ILS), 'done').amount, '0.00');
    expectMoney(unbilledRemainder(money('0', ILS), money('8000', ILS), 'cancelled').amount, '0.00');
  });

  it('does not treat missing labor cost as zero', () => {
    const missing = analyticalLaborCost({
      entryHours: '8',
      linkedHours: '4',
      costAmount: null,
      currency: ILS,
    });
    expect(missing.costAvailable).toBe(false);
    expect(missing.cost).toBeNull();
    const known = analyticalLaborCost({
      entryHours: '8',
      linkedHours: '4',
      costAmount: '800.00',
      currency: ILS,
    });
    expect(known.costAvailable).toBe(true);
    expectMoney(known.cost?.amount, '400.00');
  });

  it('drops an expense link after it is replaced by an accepted supplier bill', () => {
    const total = analyticalLinkedCost({
      currency: ILS,
      expenseLinks: [
        { amountNet: '100.00', supersededByAcceptedAp: true },
        { amountNet: '40.00', supersededByAcceptedAp: false },
      ],
      apLinks: [{ amountNet: '100.00' }],
    });
    expectMoney(total.amount, '140.00');
  });

  it('rejects a link above the remaining source', () => {
    expect(linkWithinCap('8', '6', '3')).toBe(false);
    expect(linkWithinCap('8', '6', '2')).toBe(true);
  });

  it('keeps a private credit on the private work and off the original client', () => {
    const identity = creditInheritsPrivateIdentity({
      sourceKind: 'private_work',
      sourceId: 'work-1',
    });
    expect(identity).toEqual({
      sourceKind: 'private_work',
      sourceId: 'work-1',
      clientId: null,
      contractId: null,
    });
    expect(creditInheritsPrivateIdentity({ sourceKind: 'manual', sourceId: null })).toBeNull();
  });
});

describe('private work profit identity', () => {
  it('leaves profit unchanged when private value is omitted or zero', () => {
    const omitted = baseCompose();
    const zero = baseCompose(zeroMoney(ILS));
    expect(omitted.privateWorks).toBeUndefined();
    expect(zero.privateWorks).toBeUndefined();
    expect(zero.profit?.estimatedProfit.amount).toBe(omitted.profit?.estimatedProfit.amount);
    expectMoney(zero.commercial?.currentContractValue.amount, '850000.00');
  });

  it('adds agreed private value to internal profit without changing contract value', () => {
    const omitted = baseCompose();
    const withPrivate = baseCompose(money('25000', ILS));
    expectMoney(withPrivate.commercial?.currentContractValue.amount, '850000.00');
    expectMoney(withPrivate.privateWorks?.agreedNet.amount, '25000.00');
    expect(withPrivate.profit?.estimatedProfit.amount).not.toBe(omitted.profit?.estimatedProfit.amount);
  });
});

describe('private collection split', () => {
  it('matches the approved net scenario and keeps the client side unchanged', () => {
    const split = composePrivateCollectionSplit({
      clientContractNet: money('850000', ILS),
      hasPrimaryContract: true,
      mainPriceKnown: true,
      privateAgreedNet: money('25000', ILS),
      clientBilledNet: money('150000', ILS),
      privateBilledNet: money('12000', ILS),
      clientCollectedNet: money('100000', ILS),
      privateCollectedNet: money('8000', ILS),
      projectCostNet: money('400000', ILS),
    });
    expectMoney(split.clientContractNet?.amount, '850000.00');
    expectMoney(split.privateAgreedNet.amount, '25000.00');
    expectMoney(split.internalValueNet?.amount, '875000.00');
    expectMoney(split.totalBilledNet.amount, '162000.00');
    expectMoney(split.totalCollectedNet.amount, '108000.00');
    expectMoney(split.clientOpenNet.amount, '50000.00');
    expectMoney(split.privateOpenNet.amount, '4000.00');
    expectMoney(split.totalOpenNet.amount, '54000.00');
    expectMoney(split.clientUnbilledNet?.amount, '700000.00');
    expectMoney(split.privateUnbilledNet.amount, '13000.00');
    expectMoney(split.totalUnbilledNet?.amount, '713000.00');
    expectMoney(split.projectCostNet?.amount, '400000.00');
    expectMoney(split.internalMarginNet?.amount, '475000.00');
    expectMoney(split.clientCollectedNet.amount, '100000.00');
  });

  it('uses a known private amount when there is no primary contract', () => {
    const split = composePrivateCollectionSplit({
      clientContractNet: null,
      hasPrimaryContract: false,
      mainPriceKnown: false,
      privateAgreedNet: money('8000', ILS),
      clientBilledNet: zeroMoney(ILS),
      privateBilledNet: money('8000', ILS),
      clientCollectedNet: zeroMoney(ILS),
      privateCollectedNet: money('8000', ILS),
    });
    expect(split.profitBasis).toBe('private_only');
    expectMoney(split.internalValueNet?.amount, '8000.00');
    expectMoney(split.totalCollectedNet.amount, '8000.00');
  });

  it('shows the known private money when the main price is unknown and withholds the margin', () => {
    const split = composePrivateCollectionSplit({
      clientContractNet: null,
      hasPrimaryContract: true,
      mainPriceKnown: false,
      privateAgreedNet: money('8000', ILS),
      clientBilledNet: zeroMoney(ILS),
      privateBilledNet: money('8000', ILS),
      clientCollectedNet: zeroMoney(ILS),
      privateCollectedNet: money('3000', ILS),
      projectCostNet: money('1000', ILS),
    });
    expect(split.profitBasis).toBe('withheld');
    expect(split.internalValueNet).toBeNull();
    expect(split.internalMarginNet).toBeNull();
    expectMoney(split.privateAgreedNet.amount, '8000.00');
    expectMoney(split.privateCollectedNet.amount, '3000.00');
  });

  it('caps linked shares after the source shrinks', () => {
    const capped = capLinkedShares(
      [
        { id: 'a', sourceId: 'entry', amount: '6' },
        { id: 'b', sourceId: 'entry', amount: '6' },
      ],
      () => '8',
    );
    expect(new Decimal(capped.get('a') ?? '0').plus(capped.get('b') ?? '0').toFixed(2)).toBe('8.00');
  });
});

describe('private work permissions', () => {
  it('grants the capability to owner and finance only', () => {
    for (const role of ROLE_TEMPLATES) {
      const keys = role.permissions;
      const allowed = role.key === 'owner' || role.key === 'finance';
      expect(keys.includes(PERMISSIONS.PRIVATE_WORKS_READ)).toBe(allowed);
      expect(keys.includes(PERMISSIONS.PRIVATE_WORKS_MANAGE)).toBe(allowed);
    }
  });
});
