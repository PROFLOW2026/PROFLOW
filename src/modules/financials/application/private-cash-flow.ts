import { and, eq, isNull, sql } from 'drizzle-orm';
import { billingRecords, paymentApplications, payments } from '@drizzle/schema';
import { withPrivateBillingVisible } from '@/modules/billing/application/private-billing-session';
import { PRIVATE_WORK_BILLING_SOURCE } from '@/modules/private-works/domain/money';
import type { OrgContext } from '@/shared/auth/context';
import type { BusinessDate } from '@/shared/dates';
import { fromNumericString } from '@/shared/money';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import type { CashFlowPaymentRow } from '../data/billing.repository';
import {
  loadCollectionFactsInDateRange,
  type CollectionFactSet,
} from '../data/billing.repository';

/**
 * Private receipts are business cash. They are loaded separately from the
 * client cash query and appended once. Callers without private_works.read
 * receive only the client rows they already loaded.
 */
export async function appendPrivateCashFlowPayments(
  context: OrgContext,
  clientRows: readonly CashFlowPaymentRow[],
  options: { readonly projectId?: string } = {},
): Promise<CashFlowPaymentRow[]> {
  if (!hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ)) return [...clientRows];
  const extra = await loadPrivateCashFlowPayments(context, options);
  return [...clientRows, ...extra];
}

async function loadPrivateCashFlowPayments(
  context: OrgContext,
  options: { readonly projectId?: string },
): Promise<CashFlowPaymentRow[]> {
  return withPrivateBillingVisible(context.db, true, async () => {
    if (options.projectId) {
      const rows = await context.db
        .select({
          amount: payments.amount,
          currency: payments.currency,
          paymentDate: payments.paymentDate,
          status: payments.status,
          projectId: billingRecords.projectId,
        })
        .from(payments)
        .innerJoin(billingRecords, eq(billingRecords.id, payments.billingRecordId))
        .where(
          and(
            eq(payments.organizationId, context.organizationId),
            eq(billingRecords.organizationId, context.organizationId),
            eq(billingRecords.projectId, options.projectId),
            eq(billingRecords.sourceKind, PRIVATE_WORK_BILLING_SOURCE),
            isNull(billingRecords.archivedAt),
            sql`not exists (
              select 1 from payment_applications pa
              where pa.payment_id = ${payments.id}
                and pa.organization_id = ${payments.organizationId}
            )`,
          ),
        );
      const applied = await context.db
        .select({
          amount: paymentApplications.appliedAmount,
          currency: paymentApplications.currency,
          paymentDate: payments.paymentDate,
          status: payments.status,
          projectId: billingRecords.projectId,
        })
        .from(paymentApplications)
        .innerJoin(payments, eq(payments.id, paymentApplications.paymentId))
        .innerJoin(billingRecords, eq(billingRecords.id, paymentApplications.billingRecordId))
        .where(
          and(
            eq(paymentApplications.organizationId, context.organizationId),
            eq(billingRecords.projectId, options.projectId),
            eq(billingRecords.sourceKind, PRIVATE_WORK_BILLING_SOURCE),
            isNull(billingRecords.archivedAt),
          ),
        );
      return mapRows([...rows, ...applied]);
    }

    const rows = await context.db
      .select({
        amount: payments.amount,
        currency: payments.currency,
        paymentDate: payments.paymentDate,
        status: payments.status,
        projectId: billingRecords.projectId,
      })
      .from(payments)
      .innerJoin(billingRecords, eq(billingRecords.id, payments.billingRecordId))
      .where(
        and(
          eq(payments.organizationId, context.organizationId),
          eq(billingRecords.sourceKind, PRIVATE_WORK_BILLING_SOURCE),
          isNull(billingRecords.archivedAt),
        ),
      );
    return mapRows(rows);
  });
}

function mapRows(
  rows: readonly {
    amount: string;
    currency: string;
    paymentDate: string;
    status: string;
    projectId: string | null;
  }[],
): CashFlowPaymentRow[] {
  const mapped: CashFlowPaymentRow[] = [];
  for (const row of rows) {
    const amount = fromNumericString(row.amount, row.currency);
    if (!amount) continue;
    if (row.status !== 'recorded' && row.status !== 'void') continue;
    mapped.push({
      amount,
      paymentDate: row.paymentDate as BusinessDate,
      status: row.status,
      projectId: row.projectId,
    });
  }
  return mapped;
}

export async function collectionFactsIncludingPrivate(
  context: OrgContext,
  currency: string,
  fromDate: BusinessDate,
  toDate: BusinessDate,
): Promise<CollectionFactSet> {
  const client = await loadCollectionFactsInDateRange(
    context.db,
    context.organizationId,
    currency,
    fromDate,
    toDate,
  );
  if (!hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ)) return client;
  const extra = await withPrivateBillingVisible(context.db, true, async () =>
    context.db
      .select({
        id: payments.id,
        amount: payments.amount,
        amountBasis: payments.amountBasis,
        paymentCurrency: payments.currency,
        paymentDate: payments.paymentDate,
        subtotalAmount: billingRecords.subtotalAmount,
        totalAmount: billingRecords.totalAmount,
        taxAmount: billingRecords.taxAmount,
        recordCurrency: billingRecords.currency,
      })
      .from(payments)
      .innerJoin(billingRecords, eq(billingRecords.id, payments.billingRecordId))
      .where(
        and(
          eq(payments.organizationId, context.organizationId),
          eq(payments.currency, currency),
          sql`${payments.status} = 'recorded'`,
          sql`${payments.paymentDate} >= ${fromDate}`,
          sql`${payments.paymentDate} <= ${toDate}`,
          eq(billingRecords.sourceKind, PRIVATE_WORK_BILLING_SOURCE),
          isNull(billingRecords.archivedAt),
        ),
      ),
  );
  if (extra.length === 0) return client;
  return {
    payments: [
      ...client.payments,
      ...extra.map((row) => ({
        id: row.id,
        amount: row.amount,
        amountBasis: row.amountBasis,
        paymentCurrency: row.paymentCurrency,
        paymentDate: row.paymentDate,
      })),
    ],
    applications: [
      ...client.applications,
      ...extra.map((row) => ({
        paymentId: row.id,
        appliedAmount: row.amount,
        appliedCurrency: row.paymentCurrency,
        subtotalAmount: row.subtotalAmount,
        totalAmount: row.totalAmount,
        taxAmount: row.taxAmount,
        recordCurrency: row.recordCurrency,
      })),
    ],
  };
}
