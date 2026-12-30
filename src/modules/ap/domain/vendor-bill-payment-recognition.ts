/**
 * Vendor-bill recognized cost follows verified payments, same as expenses.
 * Purchase and liability stay on the bill date. Unpaid bills recognize 0.
 */

import {
  addMoney,
  compareMoney,
  fromNumericString,
  isPositiveMoney,
  isZeroMoney,
  money,
  roundMoney,
  subtractMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';
import {
  creditRecognizedReductionInYearMonth,
  recognizedNetFromPaymentsInYearMonth,
  recognizedNetFromPaymentsThrough,
  type CreditRecognitionSlice,
  type PaymentRecognitionSlice,
} from '@/modules/financials/domain/payment-cost-recognition';

export interface VendorBillRecognitionInput {
  readonly netAmount: string;
  readonly grossAmount: string;
  readonly currency: string;
  readonly payments: readonly PaymentRecognitionSlice[];
  readonly credits: readonly CreditRecognitionSlice[];
}

function moneyOrZero(amount: string, currency: string): MoneyValue {
  return fromNumericString(amount, currency) ?? zeroMoney(currency);
}

export function recognizedVendorBillNetInYearMonth(
  input: VendorBillRecognitionInput,
  yearMonth: string,
): MoneyValue {
  const currency = input.currency.toUpperCase();
  const netAmount = moneyOrZero(input.netAmount, currency);
  const grossAmount = moneyOrZero(input.grossAmount, currency);
  const paid =
    recognizedNetFromPaymentsInYearMonth({
      netAmount,
      grossAmount,
      payments: input.payments,
      yearMonth,
    }) ?? zeroMoney(currency);
  const creditReduction = creditRecognizedReductionInYearMonth({
    netAmount,
    grossAmount,
    payments: input.payments,
    credits: input.credits,
    yearMonth,
  });
  const net = subtractMoney(paid, creditReduction);
  const capped = capRecognizedByCreditNet(
    net,
    netAmount,
    input.credits.filter((credit) => credit.creditDate.slice(0, 7) <= yearMonth),
    `${yearMonth}-31`,
  );
  return compareMoney(capped, zeroMoney(currency)) < 0 ? zeroMoney(currency) : roundMoney(capped);
}

function capRecognizedByCreditNet(
  recognized: MoneyValue,
  netAmount: MoneyValue,
  credits: VendorBillRecognitionInput['credits'],
  throughDate: string,
): MoneyValue {
  const creditNet = credits
    .filter((credit) => credit.creditDate <= throughDate)
    .reduce((sum, credit) => addMoney(sum, credit.netReduction), zeroMoney(netAmount.currency));
  const cap = subtractMoney(netAmount, creditNet);
  if (compareMoney(cap, zeroMoney(netAmount.currency)) < 0) return zeroMoney(netAmount.currency);
  return compareMoney(recognized, cap) > 0 ? cap : recognized;
}

export function recognizedVendorBillNetThrough(
  input: VendorBillRecognitionInput,
  throughDate: string,
): MoneyValue {
  const currency = input.currency.toUpperCase();
  const netAmount = moneyOrZero(input.netAmount, currency);
  const grossAmount = moneyOrZero(input.grossAmount, currency);
  const paid = recognizedNetFromPaymentsThrough({
    netAmount,
    grossAmount,
    payments: input.payments,
    throughDate,
  });
  let creditReduction = zeroMoney(currency);
  const months = new Set(
    input.credits
      .filter((credit) => credit.creditDate <= throughDate)
      .map((credit) => credit.creditDate.slice(0, 7)),
  );
  for (const yearMonth of months) {
    creditReduction = addMoney(
      creditReduction,
      creditRecognizedReductionInYearMonth({
        netAmount,
        grossAmount,
        payments: input.payments,
        credits: input.credits,
        yearMonth,
      }),
    );
  }
  const net = subtractMoney(paid, creditReduction);
  const capped = capRecognizedByCreditNet(net, netAmount, input.credits, throughDate);
  return compareMoney(capped, zeroMoney(currency)) < 0 ? zeroMoney(currency) : roundMoney(capped);
}

export function scaleAmountByRecognizedShare(
  amount: string,
  fullNet: string,
  recognizedNet: MoneyValue,
): string {
  const currency = recognizedNet.currency;
  const full = moneyOrZero(fullNet, currency);
  const line = moneyOrZero(amount, currency);
  if (isZeroMoney(full) || isZeroMoney(recognizedNet) || !isPositiveMoney(line)) {
    return zeroMoney(currency).amount;
  }
  if (full.amount === recognizedNet.amount) return line.amount;
  const scaled = money(
    String((Number(line.amount) * Number(recognizedNet.amount)) / Number(full.amount)),
    currency,
  );
  return roundMoney(scaled).amount;
}
