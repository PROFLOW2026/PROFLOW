/**
 * Client and vendor balances as of a date.
 * Retention release is not a receipt and does not cancel debt.
 * All legs of one formula use the same cash basis.
 */

import {
  addMoney,
  compareMoney,
  isPositiveMoney,
  subtractMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';

export interface AsOfBalancePosition {
  readonly totalDebt: MoneyValue;
  readonly held: MoneyValue;
  readonly available: MoneyValue;
  readonly dueNow: MoneyValue;
}

function minMoney(left: MoneyValue, right: MoneyValue): MoneyValue {
  return compareMoney(left, right) <= 0 ? left : right;
}

function nonNegative(value: MoneyValue): MoneyValue {
  return compareMoney(value, zeroMoney(value.currency)) < 0 ? zeroMoney(value.currency) : value;
}

export function computeAsOfBalancePosition(input: {
  readonly billedOrInvoiced: MoneyValue;
  readonly credits: MoneyValue;
  readonly paymentsApplied: MoneyValue;
  readonly retentionHeld: MoneyValue;
  readonly dueDate: string | null;
  readonly asOf: string;
}): AsOfBalancePosition {
  const currency = input.billedOrInvoiced.currency;
  const totalDebt = nonNegative(
    subtractMoney(subtractMoney(input.billedOrInvoiced, input.credits), input.paymentsApplied),
  );
  const held = minMoney(totalDebt, nonNegative(input.retentionHeld));
  const available = nonNegative(subtractMoney(totalDebt, held));
  const dueReached = input.dueDate != null && input.dueDate <= input.asOf;
  return {
    totalDebt,
    held,
    available,
    dueNow: dueReached ? available : zeroMoney(currency),
  };
}

export function sumAsOfBalancePositions(
  rows: readonly AsOfBalancePosition[],
  currency: string,
): AsOfBalancePosition {
  return rows.reduce<AsOfBalancePosition>(
    (sum, row) => ({
      totalDebt: addMoney(sum.totalDebt, row.totalDebt),
      held: addMoney(sum.held, row.held),
      available: addMoney(sum.available, row.available),
      dueNow: addMoney(sum.dueNow, row.dueNow),
    }),
    {
      totalDebt: zeroMoney(currency),
      held: zeroMoney(currency),
      available: zeroMoney(currency),
      dueNow: zeroMoney(currency),
    },
  );
}

export function hasOpenDebt(position: AsOfBalancePosition): boolean {
  return isPositiveMoney(position.totalDebt);
}
