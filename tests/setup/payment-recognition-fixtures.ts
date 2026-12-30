import { randomUUID } from 'node:crypto';
import { sql, type SQLWrapper } from 'drizzle-orm';
import { confirmExpensePaid } from '@/modules/expenses/application/expense-payments';
import { getBillPayablePosition, recordVendorPayment } from '@/modules/ap';
import type { OrgContext } from '@/shared/auth/context';
import { businessDate } from '@/shared/dates';

type SqlExecutor = {
  execute: (query: string | SQLWrapper) => Promise<unknown>;
};

/** Pay a finalized expense in full so payment-based Actual can recognize it. */
export async function payFinalizedExpense(
  context: OrgContext,
  expenseId: string,
  paidAt: string,
  paidGrossAmount?: string,
): Promise<void> {
  await confirmExpensePaid(context, expenseId, {
    paidAt: businessDate(paidAt),
    paidGrossAmount,
  });
}

/** Record a vendor payment that fully settles one bill. */
export async function payVendorBill(
  context: OrgContext,
  input: {
    readonly billId: string;
    readonly amount: string;
    readonly paymentDate: string;
    readonly currency?: string;
  },
): Promise<void> {
  await recordVendorPayment(context, {
    amount: input.amount,
    currency: input.currency ?? 'ILS',
    paymentDate: input.paymentDate,
    applications: [{ apBillId: input.billId, appliedAmount: input.amount }],
  });
}

/** Pay whatever cash is still outstanding on a bill. */
export async function payVendorBillOutstanding(
  context: OrgContext,
  billId: string,
  paymentDate: string,
  currency = 'ILS',
): Promise<void> {
  const payable = await getBillPayablePosition(context, billId);
  if (!payable) {
    throw new Error(`missing payable position for bill ${billId}`);
  }
  const amount = String(payable.outstanding);
  if (Number(amount) <= 0) return;
  await payVendorBill(context, { billId, amount, paymentDate, currency });
}

/** Insert a recorded AP payment for SQL-seeded bills that must recognize Actual. */
export async function insertRecordedApPayment(
  db: SqlExecutor,
  input: {
    readonly orgId: string;
    readonly vendorId: string;
    readonly billId: string;
    readonly amount: string;
    readonly paymentDate?: string;
    readonly currency?: string;
  },
): Promise<void> {
  const paymentId = randomUUID();
  const currency = input.currency ?? 'ILS';
  const paymentDate = input.paymentDate ?? '2026-06-01';
  await db.execute(sql`
    INSERT INTO ap_payments (
      id, organization_id, vendor_id, amount, currency, payment_date, status
    ) VALUES (
      ${paymentId}::uuid, ${input.orgId}::uuid, ${input.vendorId}::uuid,
      ${input.amount}, ${currency}, ${paymentDate}, 'recorded'
    )
  `);
  await db.execute(sql`
    INSERT INTO ap_payment_applications (
      organization_id, ap_payment_id, ap_bill_id, applied_amount, currency
    ) VALUES (
      ${input.orgId}::uuid, ${paymentId}::uuid, ${input.billId}::uuid,
      ${input.amount}, ${currency}
    )
  `);
}
