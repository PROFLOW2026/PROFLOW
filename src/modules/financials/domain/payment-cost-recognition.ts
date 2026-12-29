/**
 * Payment-based recognized cost.
 * Purchase, incurred cost, liability, recognized cost, cash and expected cost stay separate.
 * Recognized cost uses NET. Liabilities use the document payment basis (GROSS when VAT exists).
 * VAT stays out of profitability.
 */

import {
  addMoney,
  compareMoney,
  isPositiveMoney,
  isZeroMoney,
  money,
  roundMoney,
  subtractMoney,
  toDecimalValue,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';

export interface PaymentRecognitionSlice {
  readonly paidAt: string;
  readonly grossPaid: MoneyValue;
}

export interface CreditRecognitionSlice {
  readonly creditDate: string;
  readonly netReduction: MoneyValue;
  readonly grossReduction: MoneyValue;
}

function netFromGrossSlice(
  grossSlice: MoneyValue,
  netTotal: MoneyValue,
  grossTotal: MoneyValue,
): MoneyValue {
  if (isZeroMoney(grossTotal)) return zeroMoney(grossSlice.currency);
  const raw = toDecimalValue(grossSlice)
    .times(toDecimalValue(netTotal))
    .dividedBy(toDecimalValue(grossTotal));
  return roundMoney(money(raw, grossSlice.currency));
}

function allocateNetFromGrossSlices(
  grossSlices: readonly MoneyValue[],
  netTotal: MoneyValue,
  grossTotal: MoneyValue,
): MoneyValue[] {
  if (grossSlices.length === 0) return [];
  const currency = netTotal.currency;
  const paidGross = grossSlices.reduce(
    (sum, slice) => addMoney(sum, slice),
    zeroMoney(currency),
  );
  const coversFullGross = compareMoney(paidGross, grossTotal) >= 0;
  const nets: MoneyValue[] = [];
  let allocated = zeroMoney(currency);
  for (let index = 0; index < grossSlices.length; index += 1) {
    const slice = grossSlices[index]!;
    const isLast = index === grossSlices.length - 1;
    if (isLast && coversFullGross) {
      nets.push(roundMoney(subtractMoney(netTotal, allocated)));
      continue;
    }
    const net = netFromGrossSlice(slice, netTotal, grossTotal);
    nets.push(net);
    allocated = addMoney(allocated, net);
  }
  return nets;
}

function yearMonthOf(date: string): string {
  return date.slice(0, 7);
}

/**
 * NET recognized in `yearMonth` from verified payments.
 * Unpaid documents recognize 0. A later payment recognizes only the unpaid remainder.
 */
export function recognizedNetFromPaymentsInYearMonth(input: {
  readonly netAmount: MoneyValue;
  readonly grossAmount: MoneyValue;
  readonly payments: readonly PaymentRecognitionSlice[];
  readonly yearMonth: string;
}): MoneyValue | null {
  const ordered = [...input.payments]
    .filter((payment) => isPositiveMoney(payment.grossPaid))
    .sort((left, right) => left.paidAt.localeCompare(right.paidAt));
  if (ordered.length === 0) return null;

  const nets = allocateNetFromGrossSlices(
    ordered.map((payment) => payment.grossPaid),
    input.netAmount,
    input.grossAmount,
  );

  let monthTotal = zeroMoney(input.netAmount.currency);
  for (let index = 0; index < ordered.length; index += 1) {
    if (yearMonthOf(ordered[index]!.paidAt) !== input.yearMonth) continue;
    monthTotal = addMoney(monthTotal, nets[index]!);
  }
  return isZeroMoney(monthTotal) ? null : roundMoney(monthTotal);
}

export function recognizedNetFromPaymentsThrough(input: {
  readonly netAmount: MoneyValue;
  readonly grossAmount: MoneyValue;
  readonly payments: readonly PaymentRecognitionSlice[];
  readonly throughDate: string;
}): MoneyValue {
  const eligible = input.payments.filter((payment) => payment.paidAt <= input.throughDate);
  const ordered = [...eligible].sort((left, right) => left.paidAt.localeCompare(right.paidAt));
  if (ordered.length === 0) return zeroMoney(input.netAmount.currency);
  const nets = allocateNetFromGrossSlices(
    ordered.map((payment) => payment.grossPaid),
    input.netAmount,
    input.grossAmount,
  );
  return roundMoney(nets.reduce((sum, net) => addMoney(sum, net), zeroMoney(input.netAmount.currency)));
}

/**
 * Credit reduces unpaid liability first.
 * Recognized cost falls in the credit month only for the part already recognized by payment.
 * A later cash refund of the same credit must not reduce recognized cost a second time.
 */
export function creditRecognizedReductionInYearMonth(input: {
  readonly netAmount: MoneyValue;
  readonly grossAmount: MoneyValue;
  readonly payments: readonly PaymentRecognitionSlice[];
  readonly credits: readonly CreditRecognitionSlice[];
  readonly yearMonth: string;
}): MoneyValue {
  const currency = input.netAmount.currency;
  let recognized = zeroMoney(currency);
  const orderedCredits = [...input.credits].sort((left, right) =>
    left.creditDate.localeCompare(right.creditDate),
  );

  for (const credit of orderedCredits) {
    const paidGrossBefore = input.payments
      .filter((payment) => payment.paidAt <= credit.creditDate)
      .reduce((sum, payment) => addMoney(sum, payment.grossPaid), zeroMoney(currency));
    const unpaidGross = subtractMoney(input.grossAmount, paidGrossBefore);
    const liabilityReductionGross = compareMoney(credit.grossReduction, unpaidGross) > 0
      ? (compareMoney(unpaidGross, zeroMoney(currency)) > 0 ? unpaidGross : zeroMoney(currency))
      : credit.grossReduction;
    const recognizedReductionGross = subtractMoney(credit.grossReduction, liabilityReductionGross);
    if (
      yearMonthOf(credit.creditDate) === input.yearMonth &&
      isPositiveMoney(recognizedReductionGross)
    ) {
      recognized = addMoney(
        recognized,
        netFromGrossSlice(recognizedReductionGross, input.netAmount, input.grossAmount),
      );
    }
  }
  return roundMoney(recognized);
}

/** Expected cost stays on one money basis: recognized NET + unpaid NET remainder. */
export function expectedCostNet(input: {
  readonly recognizedNet: MoneyValue;
  readonly documentNet: MoneyValue;
}): MoneyValue {
  const remaining = subtractMoney(input.documentNet, input.recognizedNet);
  if (compareMoney(remaining, zeroMoney(input.documentNet.currency)) < 0) {
    return roundMoney(input.recognizedNet);
  }
  return roundMoney(addMoney(input.recognizedNet, remaining));
}
