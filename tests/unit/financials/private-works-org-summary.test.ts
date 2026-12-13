import { describe, expect, it } from 'vitest';
import {
  addPrivateComponent,
  summarizeOrgPrivateWorks,
} from '@/modules/financials/domain/dashboard-contract-summary';
import { money, zeroMoney } from '@/shared/money';

const ILS = 'ILS';

describe('summarizeOrgPrivateWorks', () => {
  it('keeps the client contract and adds private works once', () => {
    const summary = summarizeOrgPrivateWorks({
      currency: ILS,
      contractTotal: money('2660000.00', ILS),
      contractUnbilled: money('1792885.33', ILS),
      rows: [
        {
          privateAgreedNet: money('4100.00', ILS),
          privateUnbilledNet: money('4100.00', ILS),
          privateBilledNet: zeroMoney(ILS),
          privateCollectedNet: zeroMoney(ILS),
          privateOpenNet: zeroMoney(ILS),
          privateIncludedNet: money('4100.00', ILS),
        },
        {
          privateAgreedNet: money('600.00', ILS),
          privateUnbilledNet: money('600.00', ILS),
          privateBilledNet: zeroMoney(ILS),
          privateCollectedNet: zeroMoney(ILS),
          privateOpenNet: zeroMoney(ILS),
          privateIncludedNet: money('600.00', ILS),
        },
        {
          privateAgreedNet: money('6400.00', ILS),
          privateUnbilledNet: money('6400.00', ILS),
          privateBilledNet: zeroMoney(ILS),
          privateCollectedNet: zeroMoney(ILS),
          privateOpenNet: zeroMoney(ILS),
          privateIncludedNet: money('6400.00', ILS),
        },
      ],
    });

    expect(summary).not.toBeNull();
    expect(summary?.agreedNet.amount).toBe('11100.000000');
    expect(summary?.projectValueNet.amount).toBe('2671100.000000');
    expect(summary?.unbilledNet.amount).toBe('11100.000000');
    expect(summary?.totalUnbilledNet?.amount).toBe('1803985.330000');
    expect(summary?.billedNet.amount).toBe('0.000000');
    expect(summary?.collectedNet.amount).toBe('0.000000');
    expect(summary?.marginRevenueNet.amount).toBe('2671100.000000');
  });

  it('does not invent a private line when every project is quiet', () => {
    expect(
      summarizeOrgPrivateWorks({
        currency: ILS,
        contractTotal: money('100000.00', ILS),
        contractUnbilled: money('100000.00', ILS),
        rows: [{ privateAgreedNet: null }],
      }),
    ).toBeNull();
  });

  it('leaves a client billing figure unchanged when the private component is zero', () => {
    const client = money('150000.00', ILS);
    expect(addPrivateComponent(client, zeroMoney(ILS))).toEqual(client);
    expect(addPrivateComponent(client, null)).toEqual(client);
    expect(addPrivateComponent(client, money('12000.00', ILS)).amount).toBe('162000.000000');
  });
});
