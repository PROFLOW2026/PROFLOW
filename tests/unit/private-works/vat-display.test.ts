import { describe, expect, it } from 'vitest';
import Decimal from 'decimal.js';
import { displayAgreedVat } from '@/modules/private-works/domain/vat-display';
import { money } from '@/shared/money';

function expectMoney(actual: string, expected: string) {
  expect(new Decimal(actual).toFixed(2)).toBe(new Decimal(expected).toFixed(2));
}

describe('displayAgreedVat', () => {
  it('shows 4100 before VAT as 738 VAT and 4838 including VAT at 18%', () => {
    const shown = displayAgreedVat({
      agreedNet: money('4100', 'ILS'),
      vatMode: 'exclusive',
      ratePercent: '18',
    });
    expect(shown.known).toBe(true);
    expectMoney(shown.tax.amount, '738');
    expectMoney(shown.gross.amount, '4838');
  });

  it('keeps a stored net when the work was saved as including VAT', () => {
    const shown = displayAgreedVat({
      agreedNet: money('4100', 'ILS'),
      vatMode: 'inclusive',
      ratePercent: '18',
    });
    expectMoney(shown.tax.amount, '738');
    expectMoney(shown.gross.amount, '4838');
  });

  it('shows zero VAT when the work was saved without VAT', () => {
    const shown = displayAgreedVat({
      agreedNet: money('4100', 'ILS'),
      vatMode: 'zero',
      ratePercent: '18',
    });
    expect(shown.known).toBe(true);
    expectMoney(shown.tax.amount, '0');
    expectMoney(shown.gross.amount, '4100');
  });

  it('does not pretend the VAT is zero when the organization rate is missing', () => {
    const shown = displayAgreedVat({
      agreedNet: money('4100', 'ILS'),
      vatMode: 'exclusive',
      ratePercent: null,
    });
    expect(shown.known).toBe(false);
  });
});
