/**
 * Owner policy: installment expense Actual / profitability NET is recognized
 * only in the calendar month when cash was paid — not on purchase date or planned spread.
 *
 * Installment rows require verified payment evidence (audit or stored schedule paidAt).
 * due_date alone is never treated as payment date.
 */

import { yearMonthFromBusinessDate } from '@/modules/month-close';
import { businessDate, type BusinessDate } from '@/shared/dates';
import {
  addMoney,
  fromNumericString,
  isPositiveMoney,
  isZeroMoney,
  money,
  moneyEquals,
  roundMoney,
  subtractMoney,
  sumMoney,
  toDecimalValue,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';
import { resolveCashInstallmentLines } from './cash-installment-schedule';
import type {
  ExpenseInstallmentPaymentStatus,
  InstallmentPaymentSlice,
} from './expense-installment-payment-evidence';

export interface ExpensePaymentRecognitionFields {
  readonly netAmount: string;
  readonly grossAmount: string;
  readonly taxAmount?: string | null;
  readonly currency: string;
  readonly expenseDate: string;
  readonly installmentCount: number;
  readonly installmentStartDate: string | null;
  readonly installmentsPaidCount: number;
  readonly paidGrossAmount: string | null;
  readonly paidAt: string | null;
  readonly cashInstallmentSchedule: unknown;
  readonly verifiedInstallmentPayments?: readonly InstallmentPaymentSlice[];
  readonly dateUnknownGross?: string | null;
  readonly installmentPaymentStatus?: ExpenseInstallmentPaymentStatus;
}

/** Proportional NET for one gross slice, rounded to the currency minor unit. */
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

/**
 * NET shares for the gross slices of one expense.
 * Earlier slices round on their own. When those slices cover the full gross,
 * the last slice is netTotal minus the sum of the earlier nets, so the shares
 * re-sum to the full net. A partial cover stays proportional — the residue
 * waits for the final slice. This does not rewrite stored payment rows.
 */
function allocateNetFromGrossSlices(
  grossSlices: readonly MoneyValue[],
  netTotal: MoneyValue,
  grossTotal: MoneyValue,
): MoneyValue[] {
  if (grossSlices.length === 0) return [];
  const currency = netTotal.currency;
  const coversFullGross = moneyEquals(sumMoney(grossSlices, currency), grossTotal);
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

function paymentYearMonth(date: BusinessDate | null): string | null {
  if (!date) return null;
  return yearMonthFromBusinessDate(date);
}

function recognizedFromVerifiedInstallments(
  fields: ExpensePaymentRecognitionFields,
  yearMonth: string,
  mode: 'net' | 'gross',
): MoneyValue | null {
  const verified = fields.verifiedInstallmentPayments ?? [];
  if (verified.length === 0) return null;

  const currency = fields.currency;
  const netTotal = fromNumericString(fields.netAmount, currency);
  const grossTotal = fromNumericString(fields.grossAmount, currency);
  if (!netTotal || !grossTotal) return null;

  const eligible = verified
    .filter((payment) => payment.verification === 'verified' && payment.actualPaidAt != null)
    .slice()
    .sort((left, right) => left.installmentIndex - right.installmentIndex);
  if (eligible.length === 0) return null;

  const nets =
    mode === 'net'
      ? allocateNetFromGrossSlices(
          eligible.map((payment) => payment.grossPaid),
          netTotal,
          grossTotal,
        )
      : null;

  let monthTotal = zeroMoney(currency);
  for (let index = 0; index < eligible.length; index += 1) {
    const payment = eligible[index]!;
    if (!payment.actualPaidAt) continue;
    if (yearMonthFromBusinessDate(payment.actualPaidAt) !== yearMonth) continue;
    if (mode === 'gross' || !nets) {
      monthTotal = addMoney(monthTotal, payment.grossPaid);
    } else {
      monthTotal = addMoney(monthTotal, nets[index]!);
    }
  }
  return isZeroMoney(monthTotal) ? null : roundMoney(monthTotal);
}

/**
 * NET recognized in `yearMonth` for one expense (installments + single-payment partials).
 * Returns null when nothing is recognized that month.
 */
export function recognizedExpenseNetInYearMonth(
  fields: ExpensePaymentRecognitionFields,
  yearMonth: string,
): MoneyValue | null {
  const currency = fields.currency;
  const netTotal = fromNumericString(fields.netAmount, currency);
  const grossTotal = fromNumericString(fields.grossAmount, currency);
  if (!netTotal || !grossTotal || isZeroMoney(grossTotal)) return null;

  const count = fields.installmentCount;
  if (!Number.isInteger(count) || count <= 1) {
    const paidGross = fromNumericString(fields.paidGrossAmount ?? '0', currency) ?? zeroMoney(currency);
    const purchaseYm = yearMonthFromBusinessDate(businessDate(fields.expenseDate));
    if (isPositiveMoney(paidGross)) {
      const paidYm = paymentYearMonth(fields.paidAt ? businessDate(fields.paidAt) : null);
      const paidNet =
        Number(paidGross.amount) >= Number(grossTotal.amount)
          ? netTotal
          : netFromGrossSlice(paidGross, netTotal, grossTotal);
      if (paidYm === yearMonth) return roundMoney(paidNet);
      if (purchaseYm === yearMonth) {
        const remainder = subtractMoney(netTotal, paidNet);
        if (isPositiveMoney(remainder)) return roundMoney(remainder);
      }
      return null;
    }
    if (purchaseYm === yearMonth) return roundMoney(netTotal);
    return null;
  }

  const verifiedSlice = recognizedFromVerifiedInstallments(fields, yearMonth, 'net');
  if (verifiedSlice) return verifiedSlice;

  const dateUnknownGross =
    fromNumericString(fields.dateUnknownGross ?? '0', currency) ?? zeroMoney(currency);
  if (
    isPositiveMoney(dateUnknownGross) ||
    fields.installmentPaymentStatus === 'PAID_DATE_UNKNOWN'
  ) {
    return null;
  }

  const schedule = resolveCashInstallmentLines({
    totalGross: grossTotal,
    installmentCount: count,
    startDate: businessDate(fields.installmentStartDate ?? fields.expenseDate),
    stored: fields.cashInstallmentSchedule,
  });
  const paidGross =
    fromNumericString(fields.paidGrossAmount ?? '0', currency) ?? zeroMoney(currency);
  const completed = Math.min(Math.max(fields.installmentsPaidCount, 0), schedule.length);

  if (completed <= 0 || !isPositiveMoney(paidGross)) return null;

  let covered = zeroMoney(currency);
  for (let index = 0; index < completed; index += 1) {
    const line = schedule[index];
    if (line) covered = addMoney(covered, line.amount);
  }
  const extra = subtractMoney(paidGross, covered);
  const openIndex = completed < schedule.length ? completed : null;
  const paidYm = paymentYearMonth(fields.paidAt ? businessDate(fields.paidAt) : null);
  if (isPositiveMoney(extra) && openIndex != null && paidYm === yearMonth) {
    return netFromGrossSlice(extra, netTotal, grossTotal);
  }

  return null;
}

/** GROSS cash recognized in `yearMonth` (paid installments / partial payments). */
export function recognizedExpenseGrossInYearMonth(
  fields: ExpensePaymentRecognitionFields,
  yearMonth: string,
): MoneyValue | null {
  const currency = fields.currency;
  const grossTotal = fromNumericString(fields.grossAmount, currency);
  if (!grossTotal || isZeroMoney(grossTotal)) return null;

  const count = fields.installmentCount;
  if (!Number.isInteger(count) || count <= 1) {
    const paidGross = fromNumericString(fields.paidGrossAmount ?? '0', currency) ?? zeroMoney(currency);
    const purchaseYm = yearMonthFromBusinessDate(businessDate(fields.expenseDate));
    if (isPositiveMoney(paidGross)) {
      const paidYm = paymentYearMonth(fields.paidAt ? businessDate(fields.paidAt) : null);
      if (paidYm === yearMonth) return roundMoney(paidGross);
      if (purchaseYm === yearMonth) {
        const remainder = subtractMoney(grossTotal, paidGross);
        if (isPositiveMoney(remainder)) return roundMoney(remainder);
      }
      return null;
    }
    if (purchaseYm === yearMonth) return roundMoney(grossTotal);
    return null;
  }

  const verifiedSlice = recognizedFromVerifiedInstallments(fields, yearMonth, 'gross');
  if (verifiedSlice) return verifiedSlice;

  const dateUnknownGross =
    fromNumericString(fields.dateUnknownGross ?? '0', currency) ?? zeroMoney(currency);
  if (
    isPositiveMoney(dateUnknownGross) ||
    fields.installmentPaymentStatus === 'PAID_DATE_UNKNOWN'
  ) {
    return null;
  }

  const schedule = resolveCashInstallmentLines({
    totalGross: grossTotal,
    installmentCount: count,
    startDate: businessDate(fields.installmentStartDate ?? fields.expenseDate),
    stored: fields.cashInstallmentSchedule,
  });
  const paidGross =
    fromNumericString(fields.paidGrossAmount ?? '0', currency) ?? zeroMoney(currency);
  const completed = Math.min(Math.max(fields.installmentsPaidCount, 0), schedule.length);
  if (completed <= 0 || !isPositiveMoney(paidGross)) return null;

  let covered = zeroMoney(currency);
  for (let index = 0; index < completed; index += 1) {
    const line = schedule[index];
    if (line) covered = addMoney(covered, line.amount);
  }
  const extra = subtractMoney(paidGross, covered);
  const openIndex = completed < schedule.length ? completed : null;
  const paidYm = paymentYearMonth(fields.paidAt ? businessDate(fields.paidAt) : null);
  if (isPositiveMoney(extra) && openIndex != null && paidYm === yearMonth) {
    return roundMoney(extra);
  }

  return null;
}

function* yearMonthsInclusive(fromYm: string, toYm: string): Generator<string> {
  let [y, m] = fromYm.split('-').map(Number) as [number, number];
  const [ty, tm] = toYm.split('-').map(Number) as [number, number];
  while (y < ty || (y === ty && m <= tm)) {
    yield `${y}-${String(m).padStart(2, '0')}`;
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
}

/** Cumulative NET recognized from expense month through `throughYearMonth` (inclusive). */
export function recognizedExpenseNetThroughYearMonth(
  fields: ExpensePaymentRecognitionFields,
  throughYearMonth: string,
): MoneyValue {
  const currency = fields.currency;
  let total = zeroMoney(currency);
  const startYm = yearMonthFromBusinessDate(businessDate(fields.expenseDate));
  for (const ym of yearMonthsInclusive(startYm, throughYearMonth)) {
    const slice = recognizedExpenseNetInYearMonth(fields, ym);
    if (slice) total = addMoney(total, slice);
  }
  return roundMoney(total);
}

/** Calendar months with non-zero payment-based NET recognition (for GCM refresh). */
export function listExpensePaymentRecognitionYearMonths(
  fields: ExpensePaymentRecognitionFields,
  throughYearMonth: string,
): readonly string[] {
  const startYm = yearMonthFromBusinessDate(businessDate(fields.expenseDate));
  const months: string[] = [];
  for (const ym of yearMonthsInclusive(startYm, throughYearMonth)) {
    const slice = recognizedExpenseNetInYearMonth(fields, ym);
    if (slice && !isZeroMoney(slice)) months.push(ym);
  }
  return months;
}
