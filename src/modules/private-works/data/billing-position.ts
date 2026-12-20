import { and, eq, isNull } from 'drizzle-orm';
import { billingRecords, payments } from '@drizzle/schema';
import { withPrivateBillingVisible } from '@/modules/billing/application/private-billing-session';
import { PRIVATE_WORK_BILLING_SOURCE } from '@/modules/private-works/domain/money';
import type { DbExecutor } from '@/shared/db/types';
import { resolvePaymentTriplet } from '@/modules/billing/domain/revenue-position';
import {
  addMoney,
  fromNumericString,
  isZeroMoney,
  negateMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';

export interface PrivateBillingNet {
  readonly netInvoiced: MoneyValue;
  readonly netPaid: MoneyValue;
  readonly grossInvoiced: MoneyValue;
  readonly grossPaid: MoneyValue;
}

function billGrossAmount(
  subtotal: MoneyValue,
  taxAmount: MoneyValue | null,
  total: MoneyValue,
): MoneyValue {
  if (taxAmount && !isZeroMoney(taxAmount)) return addMoney(subtotal, taxAmount);
  return total;
}

function missing(error: unknown): boolean {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    parts.push(current.message);
    const code = (current as Error & { code?: string }).code;
    if (code) parts.push(code);
    current = current.cause;
  }
  const lower = parts.join(' ').toLowerCase();
  return lower.includes('42p01') || lower.includes('does not exist');
}

/** Finalized private NET billed and recorded NET collected, by project. */
export async function loadPrivateBillingNetByProject(
  db: DbExecutor,
  organizationId: string,
): Promise<Map<string, PrivateBillingNet>> {
  try {
    return await withPrivateBillingVisible(db, true, async () => {
      const bills = await db
        .select({
          projectId: billingRecords.projectId,
          kind: billingRecords.kind,
          subtotal: billingRecords.subtotalAmount,
          taxAmount: billingRecords.taxAmount,
          totalAmount: billingRecords.totalAmount,
          billCurrency: billingRecords.currency,
        })
        .from(billingRecords)
        .where(
          and(
            eq(billingRecords.organizationId, organizationId),
            eq(billingRecords.sourceKind, PRIVATE_WORK_BILLING_SOURCE),
            eq(billingRecords.status, 'finalized'),
            isNull(billingRecords.archivedAt),
          ),
        );
      const paid = await db
        .select({
          projectId: billingRecords.projectId,
          amount: payments.amount,
          amountBasis: payments.amountBasis,
          payCurrency: payments.currency,
          subtotalAmount: billingRecords.subtotalAmount,
          taxAmount: billingRecords.taxAmount,
          totalAmount: billingRecords.totalAmount,
          recordCurrency: billingRecords.currency,
        })
        .from(payments)
        .innerJoin(billingRecords, eq(billingRecords.id, payments.billingRecordId))
        .where(
          and(
            eq(payments.organizationId, organizationId),
            eq(payments.status, 'recorded'),
            eq(billingRecords.sourceKind, PRIVATE_WORK_BILLING_SOURCE),
            eq(billingRecords.status, 'finalized'),
            eq(billingRecords.kind, 'invoice'),
            isNull(billingRecords.archivedAt),
          ),
        );

      const map = new Map<
        string,
        {
          invoiced: MoneyValue;
          paid: MoneyValue;
          grossInvoiced: MoneyValue;
          grossPaid: MoneyValue;
          currency: string;
        }
      >();
      for (const bill of bills) {
        if (!bill.projectId) continue;
        const billCurrency = bill.billCurrency.trim().toUpperCase();
        const current = map.get(bill.projectId) ?? {
          invoiced: zeroMoney(billCurrency),
          paid: zeroMoney(billCurrency),
          grossInvoiced: zeroMoney(billCurrency),
          grossPaid: zeroMoney(billCurrency),
          currency: billCurrency,
        };
        if (current.currency !== billCurrency) continue;
        const subtotal = fromNumericString(bill.subtotal, billCurrency);
        const total = fromNumericString(bill.totalAmount, billCurrency);
        if (!subtotal || !total) continue;
        const tax = bill.taxAmount ? fromNumericString(bill.taxAmount, billCurrency) : null;
        const gross = billGrossAmount(subtotal, tax, total);
        const signedNet = bill.kind === 'credit_note' ? negateMoney(subtotal) : subtotal;
        const signedGross = bill.kind === 'credit_note' ? negateMoney(gross) : gross;
        current.invoiced = addMoney(current.invoiced, signedNet);
        current.grossInvoiced = addMoney(current.grossInvoiced, signedGross);
        map.set(bill.projectId, current);
      }
      for (const row of paid) {
        if (!row.projectId) continue;
        const payCurrency = row.payCurrency.trim().toUpperCase();
        const current = map.get(row.projectId) ?? {
          invoiced: zeroMoney(payCurrency),
          paid: zeroMoney(payCurrency),
          grossInvoiced: zeroMoney(payCurrency),
          grossPaid: zeroMoney(payCurrency),
          currency: payCurrency,
        };
        if (current.currency !== payCurrency) continue;
        const applied = fromNumericString(row.amount, row.payCurrency);
        const subtotal = fromNumericString(row.subtotalAmount, row.recordCurrency);
        const total = fromNumericString(row.totalAmount, row.recordCurrency);
        if (!applied || !subtotal || !total) continue;
        const triplet = resolvePaymentTriplet(applied, row.amountBasis ?? 'net', {
          subtotalAmount: subtotal,
          taxAmount: row.taxAmount ? fromNumericString(row.taxAmount, row.recordCurrency) : null,
          totalAmount: total,
        });
        current.paid = addMoney(current.paid, triplet.net);
        current.grossPaid = addMoney(current.grossPaid, triplet.gross);
        map.set(row.projectId, current);
      }
      const result = new Map<string, PrivateBillingNet>();
      for (const [projectId, totals] of map) {
        result.set(projectId, {
          netInvoiced: totals.invoiced,
          netPaid: totals.paid,
          grossInvoiced: totals.grossInvoiced,
          grossPaid: totals.grossPaid,
        });
      }
      return result;
    });
  } catch (error) {
    if (missing(error)) return new Map();
    throw error;
  }
}

export async function loadPrivateBillingNet(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<PrivateBillingNet | null> {
  const map = await loadPrivateBillingNetByProject(db, organizationId);
  return map.get(projectId) ?? null;
}
