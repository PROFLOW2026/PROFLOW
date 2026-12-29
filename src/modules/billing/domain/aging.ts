import { daysBetween, type BusinessDate } from '@/shared/dates';
import {
  addMoney,
  isPositiveMoney,
  isZeroMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';
import type { BillingRecordSummary } from './types';
import { computeAsOfBalancePosition } from './as-of-balances';

export type AgingBucketKey = 'current' | 'days_1_30' | 'days_31_60' | 'days_61_90' | 'days_90_plus';

export interface AgingBucket {
  readonly key: AgingBucketKey;
  readonly total: MoneyValue;
  readonly count: number;
}

export interface ReceivablesAging {
  readonly currency: string;
  readonly asOf: BusinessDate;
  readonly buckets: readonly AgingBucket[];
  readonly totalOutstanding: MoneyValue;
  readonly totalDebt: MoneyValue;
  readonly held: MoneyValue;
  readonly available: MoneyValue;
  readonly note: string;
}

function bucketForDaysPastDue(daysPastDue: number | null): AgingBucketKey {
  if (daysPastDue === null || daysPastDue <= 0) return 'current';
  if (daysPastDue <= 30) return 'days_1_30';
  if (daysPastDue <= 60) return 'days_31_60';
  if (daysPastDue <= 90) return 'days_61_90';
  return 'days_90_plus';
}

/**
 * Aging is derived from Outstanding (never Invoiced alone) and due dates.
 * Credit notes / overpayments (negative outstanding) net into `current` so
 * totalOutstanding matches org AR. Draft/void already have zero outstanding.
 */
export function computeReceivablesAging(
  records: readonly BillingRecordSummary[],
  currency: string,
  asOf: BusinessDate,
): ReceivablesAging {
  const totals = new Map<AgingBucketKey, MoneyValue>();
  const counts = new Map<AgingBucketKey, number>();
  const keys: AgingBucketKey[] = [
    'current',
    'days_1_30',
    'days_31_60',
    'days_61_90',
    'days_90_plus',
  ];
  for (const key of keys) {
    totals.set(key, zeroMoney(currency));
    counts.set(key, 0);
  }

  let totalOutstanding = zeroMoney(currency);
  let totalDebt = zeroMoney(currency);
  let held = zeroMoney(currency);
  let available = zeroMoney(currency);

  for (const record of records) {
    if (record.totalAmount.currency !== currency) continue;
    if (record.kind === 'credit_note') {
      if (isZeroMoney(record.outstandingAmount)) continue;
      totals.set('current', addMoney(totals.get('current')!, record.outstandingAmount));
      counts.set('current', (counts.get('current') ?? 0) + 1);
      totalOutstanding = addMoney(totalOutstanding, record.outstandingAmount);
      totalDebt = addMoney(totalDebt, record.outstandingAmount);
      available = addMoney(available, record.outstandingAmount);
      continue;
    }
    const position = computeAsOfBalancePosition({
      billedOrInvoiced: record.totalAmount,
      credits: zeroMoney(currency),
      paymentsApplied: record.paidAmount,
      retentionHeld: record.retentionHeldRemaining ?? zeroMoney(currency),
      dueDate: record.dueDate,
      asOf,
    });
    totalDebt = addMoney(totalDebt, position.totalDebt);
    held = addMoney(held, position.held);
    available = addMoney(available, position.available);

    if (isZeroMoney(position.available) && isZeroMoney(record.outstandingAmount)) continue;

    // Credits/overpayments reduce AR; they are not past-due collectibles.
    if (!isPositiveMoney(position.available) && !isPositiveMoney(record.outstandingAmount)) {
      totals.set('current', addMoney(totals.get('current')!, record.outstandingAmount));
      counts.set('current', (counts.get('current') ?? 0) + 1);
      totalOutstanding = addMoney(totalOutstanding, record.outstandingAmount);
      continue;
    }

    if (isZeroMoney(position.available)) continue;
    const daysPastDue = record.dueDate ? daysBetween(record.dueDate, asOf) : null;
    const key = bucketForDaysPastDue(daysPastDue);
    const aged = record.dueDate ? position.dueNow : position.available;
    if (isZeroMoney(aged) && record.dueDate) {
      totals.set('current', addMoney(totals.get('current')!, position.available));
      counts.set('current', (counts.get('current') ?? 0) + 1);
      continue;
    }
    totals.set(key, addMoney(totals.get(key)!, aged));
    counts.set(key, (counts.get(key) ?? 0) + 1);
    totalOutstanding = addMoney(totalOutstanding, aged);
  }

  return {
    currency,
    asOf,
    buckets: keys.map((key) => ({
      key,
      total: totals.get(key)!,
      count: counts.get(key) ?? 0,
    })),
    totalOutstanding,
    totalDebt,
    held,
    available,
    note: 'Aging of amount due now uses the collectible balance. Total debt and held retention stay visible beside it. Retention release is not a receipt. Foreign-currency records are excluded.',
  };
}
