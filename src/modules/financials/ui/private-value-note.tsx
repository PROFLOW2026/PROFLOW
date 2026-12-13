import { MoneyText } from '@/components/patterns/money-text';
import { addMoney, isZeroMoney, type MoneyValue } from '@/shared/money';
import type { OrgPrivateWorksSummary } from '../domain/dashboard-contract-summary';

export function PrivateWorksSummaryLines({
  summary,
  labels,
}: {
  readonly summary: OrgPrivateWorksSummary;
  readonly labels: {
    readonly privateWorks: string;
    readonly projectValue: string;
    readonly privateUnbilled: string;
    readonly totalUnbilled: string;
    readonly privateBilled: string;
    readonly privateCollected: string;
    readonly privateOpen: string;
  };
}) {
  return (
    <dl className="mt-3 grid min-w-0 grid-cols-1 gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
      <Line label={labels.privateWorks} value={summary.agreedNet} strong />
      <Line label={labels.projectValue} value={summary.projectValueNet} strong />
      <Line label={labels.privateUnbilled} value={summary.unbilledNet} />
      {summary.totalUnbilledNet ? (
        <Line label={labels.totalUnbilled} value={summary.totalUnbilledNet} strong />
      ) : null}
      {!isZeroMoney(summary.billedNet) ? (
        <Line label={labels.privateBilled} value={summary.billedNet} />
      ) : null}
      {!isZeroMoney(summary.collectedNet) ? (
        <Line label={labels.privateCollected} value={summary.collectedNet} />
      ) : null}
      {!isZeroMoney(summary.openNet) ? <Line label={labels.privateOpen} value={summary.openNet} /> : null}
    </dl>
  );
}

function Line({
  label,
  value,
  strong = false,
}: {
  readonly label: string;
  readonly value: MoneyValue;
  readonly strong?: boolean;
}) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3">
      <dt className="text-[var(--pf-text-secondary)]">{label}</dt>
      <dd className={strong ? 'min-w-0 overflow-x-auto font-medium' : 'min-w-0 overflow-x-auto'}>
        <MoneyText value={value} />
      </dd>
    </div>
  );
}

/** Compact private-works line under an existing contract figure. Hidden when there is nothing to add. */
export function PrivateValueNote({
  contract,
  agreed,
  privateLabel,
  totalLabel,
}: {
  readonly contract: MoneyValue | null;
  readonly agreed: MoneyValue | null | undefined;
  readonly privateLabel: string;
  readonly totalLabel: string;
}) {
  if (!agreed || isZeroMoney(agreed)) return null;
  if (contract && contract.currency !== agreed.currency) return null;
  const total = contract ? addMoney(contract, agreed) : agreed;
  return (
    <p className="mt-1 text-xs text-[var(--pf-text-secondary)]">
      {privateLabel} <MoneyText value={agreed} />
      {' · '}
      {totalLabel} <MoneyText value={total} />
    </p>
  );
}
