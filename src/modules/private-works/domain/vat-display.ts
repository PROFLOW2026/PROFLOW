import { computeTaxAmountBreakdown } from '@/modules/tax/domain/amounts';
import { zeroMoney, type MoneyValue } from '@/shared/money';

/**
 * Agreed value is stored as NET after the existing tax resolver.
 * This only presents that net with the organization rate. It does not
 * calculate a bill or a receipt.
 */
export function displayAgreedVat(input: {
  readonly agreedNet: MoneyValue;
  readonly vatMode: 'exclusive' | 'inclusive' | 'zero';
  readonly ratePercent: string | null;
}): { readonly tax: MoneyValue; readonly gross: MoneyValue; readonly known: boolean } {
  const currency = input.agreedNet.currency;
  if (input.vatMode === 'zero') {
    return { tax: zeroMoney(currency), gross: input.agreedNet, known: true };
  }
  const rate = input.ratePercent?.trim() ?? '';
  if (!rate) {
    return { tax: zeroMoney(currency), gross: input.agreedNet, known: false };
  }
  const breakdown = computeTaxAmountBreakdown({
    enteredAmount: input.agreedNet,
    currency,
    amountIncludesTax: false,
    resolved: { method: 'percentage', ratePercent: rate },
  });
  return { tax: breakdown.tax, gross: breakdown.gross, known: true };
}
