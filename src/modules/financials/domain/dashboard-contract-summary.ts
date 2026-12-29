import type { OrgCommercialTotals } from './aggregate-org-report';
import { computeUnbilledBacklog } from './management-analytics';
import {
  addMoney,
  compareMoney,
  isZeroMoney,
  subtractMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';

export interface OrgContractSummary {
  readonly originalContractTotal: MoneyValue;
  readonly approvedChangesTotal: MoneyValue;
  readonly totalIncludingApproved: MoneyValue;
  readonly remainingContract: MoneyValue | null;
  /** original + approvedChanges − totalIncludingApproved (expect 0.00). */
  readonly reconciliationDifference: MoneyValue;
}

/**
 * Organization contract cards for the dashboard.
 * Pending changes are excluded — only original + approved net delta → current total.
 */
export function buildOrgContractSummary(
  commercial: OrgCommercialTotals | null,
  netInvoiced: MoneyValue | null,
  options?: { readonly remainingContract?: MoneyValue | null },
): OrgContractSummary | null {
  if (!commercial) return null;

  const originalContractTotal = commercial.original.value;
  const totalIncludingApproved = commercial.current.value;
  const approvedChangesTotal = subtractMoney(totalIncludingApproved, originalContractTotal);
  const remainingContract =
    options && 'remainingContract' in options
      ? (options.remainingContract ?? null)
      : computeUnbilledBacklog(totalIncludingApproved, netInvoiced);
  const recomposedTotal = addMoney(originalContractTotal, approvedChangesTotal);
  const reconciliationDifference = subtractMoney(recomposedTotal, totalIncludingApproved);

  return {
    originalContractTotal,
    approvedChangesTotal,
    totalIncludingApproved,
    remainingContract,
    reconciliationDifference,
  };
}

export function isContractSummaryReconciled(summary: OrgContractSummary): boolean {
  return (
    compareMoney(
      summary.reconciliationDifference,
      zeroMoney(summary.originalContractTotal.currency),
    ) === 0
  );
}

/** One project's private-works slice already composed on the rollup. Null means absent, not zero. */
export interface OrgPrivateWorkRow {
  readonly privateAgreedNet?: MoneyValue | null;
  readonly privateUnbilledNet?: MoneyValue | null;
  readonly privateBilledNet?: MoneyValue | null;
  readonly privateCollectedNet?: MoneyValue | null;
  readonly privateOpenNet?: MoneyValue | null;
  /** Agreed NET already inside project profit. Not added to profit again. */
  readonly privateIncludedNet?: MoneyValue | null;
}

/**
 * Separate private-works line for internal value. Client contract fields stay unchanged.
 * Returns null when there is no private agreed value, so screens stay as they are.
 */
export interface OrgPrivateWorksSummary {
  readonly agreedNet: MoneyValue;
  readonly unbilledNet: MoneyValue;
  readonly billedNet: MoneyValue;
  readonly collectedNet: MoneyValue;
  readonly openNet: MoneyValue;
  readonly collectedGross: MoneyValue;
  readonly billedGross: MoneyValue;
  readonly openGross: MoneyValue;
  readonly projectValueNet: MoneyValue;
  readonly totalUnbilledNet: MoneyValue | null;
  /** Client contract plus private agreed that profit already uses. Margin denominator only. */
  readonly marginRevenueNet: MoneyValue;
}

function sameCurrency(value: MoneyValue | null | undefined, currency: string): MoneyValue | null {
  if (!value) return null;
  if (value.currency.toUpperCase() !== currency.toUpperCase()) return null;
  return value;
}

function sumSameCurrency(
  currency: string,
  values: readonly (MoneyValue | null | undefined)[],
): MoneyValue {
  return values.reduce<MoneyValue>((total, value) => {
    const next = sameCurrency(value, currency);
    return next ? addMoney(total, next) : total;
  }, zeroMoney(currency));
}

export function summarizeOrgPrivateWorks(input: {
  readonly currency: string;
  readonly contractTotal: MoneyValue | null;
  readonly contractUnbilled: MoneyValue | null;
  readonly rows: readonly OrgPrivateWorkRow[];
}): OrgPrivateWorksSummary | null {
  const currency = input.currency.toUpperCase();
  const agreedNet = sumSameCurrency(
    currency,
    input.rows.map((row) => row.privateAgreedNet),
  );
  if (isZeroMoney(agreedNet)) return null;

  const unbilledNet = sumSameCurrency(
    currency,
    input.rows.map((row) => row.privateUnbilledNet),
  );
  const billedNet = sumSameCurrency(
    currency,
    input.rows.map((row) => row.privateBilledNet),
  );
  const collectedNet = sumSameCurrency(
    currency,
    input.rows.map((row) => row.privateCollectedNet),
  );
  const openNet = sumSameCurrency(
    currency,
    input.rows.map((row) => row.privateOpenNet),
  );
  const includedNet = sumSameCurrency(
    currency,
    input.rows.map((row) => row.privateIncludedNet),
  );
  const contract = sameCurrency(input.contractTotal, currency);
  const contractUnbilled = sameCurrency(input.contractUnbilled, currency);

  return {
    agreedNet,
    unbilledNet,
    billedNet,
    collectedNet,
    openNet,
    collectedGross: collectedNet,
    billedGross: billedNet,
    openGross: openNet,
    projectValueNet: contract ? addMoney(contract, agreedNet) : agreedNet,
    totalUnbilledNet: contractUnbilled ? addMoney(contractUnbilled, unbilledNet) : null,
    marginRevenueNet: contract ? addMoney(contract, includedNet) : includedNet,
  };
}

/** Overlay stored private gross onto the org private-works summary. Net fields stay unchanged. */
export function withPrivateWorksGross(
  summary: OrgPrivateWorksSummary,
  collectedGross: MoneyValue,
  billedGross: MoneyValue,
): OrgPrivateWorksSummary {
  return {
    ...summary,
    collectedGross,
    billedGross,
    openGross: subtractMoney(billedGross, collectedGross),
  };
}

/** Adds a private component once. A missing or zero component leaves the client figure unchanged. */
export function addPrivateComponent(
  client: MoneyValue,
  extra: MoneyValue | null | undefined,
): MoneyValue {
  if (!extra || isZeroMoney(extra) || extra.currency !== client.currency) return client;
  return addMoney(client, extra);
}
