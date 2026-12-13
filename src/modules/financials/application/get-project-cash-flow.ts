import type { OrgContext } from '@/shared/auth/context';
import { businessDate, todayInTimeZone, type BusinessDate } from '@/shared/dates';
import { NotFoundError } from '@/shared/errors';
import { fromNumericString, isPositiveMoney, isZeroMoney, money, type MoneyValue } from '@/shared/money';
import { assertPermission, hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import type { PaymentAmountInput } from '@/modules/billing/domain/outstanding';
import { computeRecordRevenuePosition } from '@/modules/billing/domain/revenue-position';
import type { BillingKind, BillingRecordStatus } from '@/modules/billing/domain/types';
import { computeBillOutstanding, isRecognizedVendorBillStatus } from '@/modules/ap';
import { loadCashFlowPayments } from '../data/billing.repository';
import { appendPrivateCashFlowPayments } from './private-cash-flow';
import {
  loadFinancialsBillingBundle,
  type FinancialsApFactsBundle,
  type FinancialsBillingBundle,
} from '../data/financials-read-bundle.repository';
import { shareFinancialsBillingBundle } from './financials-billing-bundle-share';
import { loadCachedFinancialsApOrgFactsBundle } from './financials-org-read-cache';
import {
  buildCashFlowOutlook,
  type ApBillCashInput,
  type CashFlowOutlook,
} from '../domain/cash-flow';
import { assertProjectInOrg, findProjectCurrency } from '../data/projects.repository';

/**
 * Per-project expected incoming (Forecast from Outstanding due dates) plus
 * Actual Paid collected this month for that project's billing. Requires
 * PROJECT_FINANCIALS_READ and BILLING_READ. Outgoing uses cash outstanding
 * (bill total − active vendor payment applications) when AP_READ is present.
 * Payments never enter Actual Cost.
 *
 * Vendor bills are the header project only. A bill allocated to this project
 * from another header stays out, matching the previous filter on the org list.
 * Bills with this header stay in even when allocation lines also name other
 * projects. Recognized cost still uses those lines in the financials bundle.
 */
export function outstandingRecordsFromFinancialsBillingBundle(
  bundle: FinancialsBillingBundle,
  currency: string,
): { readonly outstandingAmount: MoneyValue; readonly dueDate: BusinessDate | null }[] {
  const paymentsByRecord = new Map<string, PaymentAmountInput[]>();
  for (const payment of bundle.payments) {
    const amount = fromNumericString(payment.amount, payment.currency);
    if (!amount) continue;
    const list = paymentsByRecord.get(payment.billingRecordId) ?? [];
    list.push({
      amount,
      amountBasis: (payment.amountBasis as PaymentAmountInput['amountBasis']) ?? 'net',
      status: payment.status as PaymentAmountInput['status'],
    });
    paymentsByRecord.set(payment.billingRecordId, list);
  }

  const outstanding = [];
  for (const record of bundle.records) {
    const totalAmount = fromNumericString(record.totalAmount, record.currency);
    const subtotalAmount = fromNumericString(record.subtotalAmount, record.currency);
    if (!totalAmount || !subtotalAmount) continue;
    if (totalAmount.currency !== currency) continue;
    const position = computeRecordRevenuePosition(
      {
        kind: record.kind as BillingKind,
        status: record.status as BillingRecordStatus,
        totalAmount,
        subtotalAmount,
        taxAmount: record.taxAmount
          ? fromNumericString(record.taxAmount, record.currency)
          : null,
        payments: paymentsByRecord.get(record.id) ?? [],
        retentionHeldRemaining: record.retentionHeldRemaining
          ? (fromNumericString(record.retentionHeldRemaining, record.currency) ?? undefined)
          : undefined,
      },
      record.currency,
    );
    const outstandingAmount = position?.open.net ?? money('0', record.currency);
    if (isZeroMoney(outstandingAmount)) continue;
    outstanding.push({
      outstandingAmount,
      dueDate: record.dueDate ? businessDate(record.dueDate) : null,
    });
  }
  return outstanding;
}

function openApBillsFromSharedFacts(
  facts: FinancialsApFactsBundle,
  projectId: string,
  currency: string,
): ApBillCashInput[] {
  const applied = new Map<string, string[]>();
  for (const payment of facts.vendorPayments) {
    if (payment.paymentStatus !== 'recorded') continue;
    const list = applied.get(payment.apBillId) ?? [];
    list.push(payment.amount);
    applied.set(payment.apBillId, list);
  }
  const credits = new Map<string, string[]>();
  for (const credit of facts.creditReductions) {
    const list = credits.get(credit.apBillId) ?? [];
    list.push(credit.appliedGross);
    credits.set(credit.apBillId, list);
  }

  const openApBills: ApBillCashInput[] = [];
  for (const row of facts.bills) {
    if (row.projectId !== projectId || !isRecognizedVendorBillStatus(row.status)) continue;
    if (row.currency.toUpperCase() !== currency.toUpperCase()) continue;
    const outstanding = computeBillOutstanding({
      billStatus: row.status,
      billTotal: money(row.totalAmount, row.currency),
      applications: (applied.get(row.id) ?? []).map((amount) => ({
        appliedAmount: money(amount, row.currency),
        paymentStatus: 'recorded' as const,
      })),
      creditApplications: (credits.get(row.id) ?? []).map((amount) => ({
        appliedAmount: money(amount, row.currency),
        status: 'applied' as const,
      })),
      retentionHeldRemaining: money(row.retentionHeldRemaining, row.currency),
    });
    if (!isPositiveMoney(outstanding)) continue;
    openApBills.push({
      status: row.status,
      dueDate: row.dueDate ? (row.dueDate as BusinessDate) : null,
      totalAmount: outstanding,
    });
  }
  return openApBills;
}

export async function getProjectCashFlowOutlook(
  context: OrgContext,
  projectId: string,
): Promise<CashFlowOutlook | null> {
  assertPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ);
  if (!hasPermission(context, PERMISSIONS.BILLING_READ)) return null;

  const exists = await assertProjectInOrg(context.db, context.organizationId, projectId);
  if (!exists) throw new NotFoundError('Project');

  const asOf = todayInTimeZone(context.organization.timezone);
  const currency = await findProjectCurrency(
    context.db,
    context.organizationId,
    projectId,
    context.organization.baseCurrency,
  );

  const canReadAp = hasPermission(context, PERMISSIONS.AP_READ);
  const [billingBundle, paymentRows, apFacts] = await Promise.all([
    shareFinancialsBillingBundle(context.organizationId, projectId, () =>
      loadFinancialsBillingBundle(context.db, context.organizationId, projectId),
    ),
    loadCashFlowPayments(context.db, context.organizationId, { projectId }),
    canReadAp
      ? loadCachedFinancialsApOrgFactsBundle(context.db, context.organizationId)
      : Promise.resolve(null),
  ]);

  const outstandingRecords = outstandingRecordsFromFinancialsBillingBundle(
    billingBundle,
    currency,
  );

  const payments = (
    await appendPrivateCashFlowPayments(context, paymentRows, { projectId })
  ).filter((row) => row.amount.currency === currency);
  const openApBills = apFacts
    ? openApBillsFromSharedFacts(apFacts, projectId, currency)
    : undefined;

  return buildCashFlowOutlook({
    currency,
    asOf,
    outstandingRecords,
    payments,
    openApBills,
  });
}
