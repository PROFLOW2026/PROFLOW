import {
  fromNumericString,
  isZeroMoney,
  multiplyMoney,
  toDecimalValue,
  type MoneyValue,
} from '@/shared/money';

/** Current contract GROSS using the stored original net/gross VAT ratio. */
export function currentContractGrossFromOriginal(input: {
  readonly currentNet: MoneyValue;
  readonly originalNetAmount: string | null | undefined;
  readonly originalGrossAmount: string | null | undefined;
}): MoneyValue {
  const originalNet = input.originalNetAmount
    ? fromNumericString(input.originalNetAmount, input.currentNet.currency)
    : null;
  const originalGross = input.originalGrossAmount
    ? fromNumericString(input.originalGrossAmount, input.currentNet.currency)
    : null;
  if (!originalNet || !originalGross || isZeroMoney(originalNet)) {
    return input.currentNet;
  }
  const ratio = toDecimalValue(originalGross).dividedBy(toDecimalValue(originalNet));
  return multiplyMoney(input.currentNet, ratio);
}
