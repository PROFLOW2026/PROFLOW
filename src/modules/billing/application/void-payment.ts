import { recordAuditEvent } from '@/shared/audit';
import { assertClosedMonthSourceEdit } from '@/shared/business-change/assert-owner-retroactive';
import { NotFoundError } from '@/shared/errors';
import type { OrgContext } from '@/shared/auth/context';
import { assertMonthOpenForRewrite, yearMonthFromBusinessDate } from '@/modules/month-close';
import { assertPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { assertPaymentVoidable } from '../domain/lifecycle';
import { isPrivateWorkBillingSource } from '@/modules/private-works/domain/money';
import { findBillingRecordById } from '../data/billing.repository';
import { canReadPrivateWorks, withPrivateBillingVisible } from './private-billing-session';
import {
  findPaymentById,
  listBillingRecordIdsForPayment,
  updatePaymentStatus,
} from '../data/payments.repository';

const PAYMENT_AUDIT_VOIDED = 'payment.voided';

export async function voidPayment(
  context: OrgContext,
  paymentId: string,
  options?: { readonly changeAcknowledged?: boolean },
) {
  assertPermission(context, PERMISSIONS.BILLING_MANAGE);

  return withPrivateBillingVisible(context.db, canReadPrivateWorks(context), async () => {
  const payment = await findPaymentById(context.db, context.organizationId, paymentId);
  if (!payment) throw new NotFoundError('Payment');
  assertPaymentVoidable(payment.status);
  await assertClosedMonthSourceEdit(
    context,
    yearMonthFromBusinessDate(payment.paymentDate),
    options?.changeAcknowledged,
    'billing.errors.confirmRequired',
  );
  await assertMonthOpenForRewrite(
    context,
    yearMonthFromBusinessDate(payment.paymentDate),
    options?.changeAcknowledged,
  );

  const affectedBillingRecordIds = await listBillingRecordIdsForPayment(
    context.db,
    context.organizationId,
    paymentId,
  );

  const linkedBills = [];
  for (const billingRecordId of affectedBillingRecordIds) {
    const billingRecord = await findBillingRecordById(
      context.db,
      context.organizationId,
      billingRecordId,
      context.organization.timezone,
    );
    if (billingRecord) linkedBills.push(billingRecord);
  }
  if (linkedBills.some((record) => isPrivateWorkBillingSource(record.sourceKind))) {
    assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  }

  const voidedAt = new Date();
  await updatePaymentStatus(context.db, context.organizationId, paymentId, 'void', voidedAt);

  await recordAuditEvent(context, {
    action: PAYMENT_AUDIT_VOIDED,
    entityType: 'payment',
    entityId: paymentId,
    before: { status: 'recorded' },
    after: { status: 'void', voidedAt: voidedAt.toISOString() },
  });

  const billingRecords = [];
  for (const billingRecordId of affectedBillingRecordIds) {
    const billingRecord = await findBillingRecordById(
      context.db,
      context.organizationId,
      billingRecordId,
      context.organization.timezone,
    );
    if (billingRecord) billingRecords.push(billingRecord);
  }

  return {
    billingRecords,
    primaryBillingRecord: billingRecords[0] ?? null,
  };
  });
}
