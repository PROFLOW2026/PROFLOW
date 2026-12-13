import Decimal from 'decimal.js';
import {
  addMoney,
  isNegativeMoney,
  money,
  roundMoney,
  subtractMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';

export const PRIVATE_WORK_STATUSES = ['open', 'in_progress', 'done', 'cancelled'] as const;
export type PrivateWorkStatus = (typeof PRIVATE_WORK_STATUSES)[number];

export const PRIVATE_WORK_BILLING_SOURCE = 'private_work' as const;

export function isPrivateWorkBillingSource(sourceKind: string | null | undefined): boolean {
  return sourceKind === PRIVATE_WORK_BILLING_SOURCE;
}

/** Done stays in internal value. Cancelled leaves agreed value only. */
export function statusCountsInInternalValue(status: PrivateWorkStatus): boolean {
  return status !== 'cancelled';
}

export function agreedNetForStatus(
  status: PrivateWorkStatus,
  events: readonly { amountNet: string }[],
  currency: string,
): MoneyValue {
  if (!statusCountsInInternalValue(status)) return zeroMoney(currency);
  return events.reduce(
    (sum, event) => addMoney(sum, money(event.amountNet, currency)),
    zeroMoney(currency),
  );
}

export function linkWithinCap(sourceNet: string, alreadyLinked: string, nextAmount: string): boolean {
  const next = new Decimal(nextAmount);
  if (next.lessThanOrEqualTo(0)) return false;
  const room = new Decimal(sourceNet).minus(alreadyLinked);
  return next.lessThanOrEqualTo(room.plus('0.0000005'));
}

/**
 * Hours may be linked with no cost snapshot.
 * Missing cost is unavailable — never a zero cost and never a margin.
 */
/** Display cap after a source shrinks. The sum of shares never exceeds the source. */
export function capLinkedShares(
  rows: readonly { id: string; sourceId: string; amount: string }[],
  sourceAmount: (sourceId: string) => string | null,
): Map<string, string> {
  const groups = new Map<string, { id: string; amount: Decimal }[]>();
  for (const row of rows) {
    const amount = new Decimal(row.amount);
    const list = groups.get(row.sourceId) ?? [];
    list.push({ id: row.id, amount: amount.isFinite() && amount.greaterThan(0) ? amount : new Decimal(0) });
    groups.set(row.sourceId, list);
  }
  const capped = new Map<string, string>();
  for (const [sourceId, links] of groups) {
    const sourceText = sourceAmount(sourceId);
    const source = sourceText == null ? new Decimal(0) : new Decimal(sourceText);
    const sum = links.reduce((total, link) => total.plus(link.amount), new Decimal(0));
    const scale =
      !source.isFinite() || source.lessThanOrEqualTo(0) || sum.lessThanOrEqualTo(0)
        ? new Decimal(0)
        : sum.lessThanOrEqualTo(source)
          ? new Decimal(1)
          : source.dividedBy(sum);
    for (const link of links) {
      capped.set(link.id, link.amount.times(scale).toFixed(6));
    }
  }
  return capped;
}

export function analyticalLaborCost(input: {
  entryHours: string;
  linkedHours: string;
  costAmount: string | null;
  currency: string;
}): { linkedHours: string; cost: MoneyValue | null; costAvailable: boolean } {
  const linked = new Decimal(input.linkedHours);
  if (!linked.isFinite() || linked.lessThanOrEqualTo(0)) {
    return { linkedHours: '0.000000', cost: null, costAvailable: false };
  }
  const hoursText = linked.toFixed(6);
  if (input.costAmount == null || input.costAmount.trim() === '') {
    return { linkedHours: hoursText, cost: null, costAvailable: false };
  }
  const entryHours = new Decimal(input.entryHours);
  if (!entryHours.isFinite() || entryHours.lessThanOrEqualTo(0)) {
    return { linkedHours: hoursText, cost: null, costAvailable: false };
  }
  const share = Decimal.min(linked.dividedBy(entryHours), new Decimal(1));
  const cost = roundMoney(money(new Decimal(input.costAmount).times(share).toFixed(6), input.currency));
  return { linkedHours: hoursText, cost, costAvailable: true };
}

export function expenseLinkCounts(supersededByAcceptedAp: boolean): boolean {
  return !supersededByAcceptedAp;
}

/** Expense link drops out once an accepted AP match exists, so the bill is not added on top. */
export function analyticalLinkedCost(input: {
  expenseLinks: readonly { amountNet: string; supersededByAcceptedAp: boolean }[];
  apLinks: readonly { amountNet: string }[];
  currency: string;
}): MoneyValue {
  const expenses = input.expenseLinks
    .filter((link) => expenseLinkCounts(link.supersededByAcceptedAp))
    .reduce((sum, link) => addMoney(sum, money(link.amountNet, input.currency)), zeroMoney(input.currency));
  return input.apLinks.reduce(
    (sum, link) => addMoney(sum, money(link.amountNet, input.currency)),
    expenses,
  );
}

export function unbilledRemainder(agreed: MoneyValue, billed: MoneyValue, status: PrivateWorkStatus): MoneyValue {
  if (!statusCountsInInternalValue(status)) return zeroMoney(agreed.currency);
  const remainder = subtractMoney(agreed, billed);
  return isNegativeMoney(remainder) ? zeroMoney(agreed.currency) : remainder;
}

/** A private credit keeps the work and never falls onto the project client. */
export function creditInheritsPrivateIdentity(original: {
  sourceKind?: string | null;
  sourceId?: string | null;
}): {
  sourceKind: typeof PRIVATE_WORK_BILLING_SOURCE;
  sourceId: string | null;
  clientId: null;
  contractId: null;
} | null {
  if (!isPrivateWorkBillingSource(original.sourceKind)) return null;
  return {
    sourceKind: PRIVATE_WORK_BILLING_SOURCE,
    sourceId: original.sourceId ?? null,
    clientId: null,
    contractId: null,
  };
}
