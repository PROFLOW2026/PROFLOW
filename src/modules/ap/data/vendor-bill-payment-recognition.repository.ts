import { and, eq, inArray } from 'drizzle-orm';
import {
  apCreditApplications,
  apPaymentApplications,
  apPayments,
  apVendorCredits,
} from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';
import { fromNumericString, money, zeroMoney } from '@/shared/money';
import type {
  CreditRecognitionSlice,
  PaymentRecognitionSlice,
} from '@/modules/financials/domain/payment-cost-recognition';
import { creditApplicationActualReduction } from '../domain/vendor-credits';

export interface VendorBillPaymentFacts {
  readonly payments: readonly PaymentRecognitionSlice[];
  readonly credits: readonly CreditRecognitionSlice[];
}

export async function loadVendorBillPaymentFactsByIds(
  db: DbExecutor,
  organizationId: string,
  billIds: readonly string[],
): Promise<Map<string, VendorBillPaymentFacts>> {
  const map = new Map<string, VendorBillPaymentFacts>();
  if (billIds.length === 0) return map;

  const paymentRows = await db
    .select({
      billId: apPaymentApplications.apBillId,
      appliedAmount: apPaymentApplications.appliedAmount,
      currency: apPaymentApplications.currency,
      paymentDate: apPayments.paymentDate,
      status: apPayments.status,
    })
    .from(apPaymentApplications)
    .innerJoin(apPayments, eq(apPayments.id, apPaymentApplications.apPaymentId))
    .where(
      and(
        eq(apPaymentApplications.organizationId, organizationId),
        inArray(apPaymentApplications.apBillId, [...billIds]),
        eq(apPayments.status, 'recorded'),
      ),
    );

  const creditRows = await db
    .select({
      billId: apCreditApplications.apBillId,
      appliedGross: apCreditApplications.amount,
      currency: apCreditApplications.currency,
      creditNet: apVendorCredits.netAmount,
      creditGross: apVendorCredits.grossAmount,
      creditDate: apVendorCredits.creditDate,
    })
    .from(apCreditApplications)
    .innerJoin(apVendorCredits, eq(apVendorCredits.id, apCreditApplications.creditId))
    .where(
      and(
        eq(apCreditApplications.organizationId, organizationId),
        inArray(apCreditApplications.apBillId, [...billIds]),
        eq(apCreditApplications.status, 'applied'),
      ),
    );

  for (const billId of billIds) {
    map.set(billId, { payments: [], credits: [] });
  }

  for (const row of paymentRows) {
    const current = map.get(row.billId) ?? { payments: [], credits: [] };
    const paid = fromNumericString(row.appliedAmount, row.currency);
    if (!paid) continue;
    map.set(row.billId, {
      payments: [...current.payments, { paidAt: row.paymentDate, grossPaid: paid }],
      credits: current.credits,
    });
  }

  for (const row of creditRows) {
    const current = map.get(row.billId) ?? { payments: [], credits: [] };
    const reduction = creditApplicationActualReduction({
      currency: row.currency,
      appliedGross: row.appliedGross,
      creditNet: row.creditNet,
      creditGross: row.creditGross,
    });
    const netReduction = fromNumericString(reduction.amount, row.currency) ?? zeroMoney(row.currency);
    const grossReduction =
      fromNumericString(row.appliedGross, row.currency) ?? money(row.appliedGross, row.currency);
    map.set(row.billId, {
      payments: current.payments,
      credits: [
        ...current.credits,
        {
          creditDate: row.creditDate,
          netReduction,
          grossReduction,
        },
      ],
    });
  }

  return map;
}
