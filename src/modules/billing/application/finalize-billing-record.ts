import { recordAuditEvent } from '@/shared/audit';
import { NotFoundError } from '@/shared/errors';
import type { OrgContext } from '@/shared/auth/context';
import { assertPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import {
  assertMonthOpenForRewrite,
  rethrowClosedPeriodRewrite,
  yearMonthFromBusinessDate,
} from '@/modules/month-close';
import { getClientDetail } from '@/modules/clients';
import { heldRemainingOnPost } from '@/modules/retention';
import { resolveApplicableDefaultTax } from '@/modules/tax';
import { money } from '@/shared/money';
import { findBillingRecordById, updateBillingRecordRow } from '../data/billing.repository';
import { isPrivateWorkBillingSource } from '@/modules/private-works/domain/money';
import { canReadPrivateWorks, withPrivateBillingVisible } from './private-billing-session';
import { captureCustomerSnapshot } from '../domain/customer-snapshot';
import { assertFinalizeDueDateOrder } from '../domain/draft-rules';
import { assertFinalizable } from '../domain/lifecycle';
import { assertBillingVatExplicitForFinalize, captureTaxSnapshot } from '../domain/tax';
import type { BillingVatMode } from '../domain/tax';
import type { CustomerSnapshot } from '../domain/types';

const BILLING_AUDIT_FINALIZED = 'billing_record.finalized';

export type BillingFinalizePermission =
  | typeof PERMISSIONS.BILLING_MANAGE
  | typeof PERMISSIONS.BOQ_BILLING_CREATE;

/**
 * Shared financial finalization (tax snapshot, retention held, finalizedAt, audit).
 * Callers must assert the appropriate capability before invoking.
 */
/** Internal shared finalization engine - not part of the public billing barrel. */
export async function finalizeBillingRecordCore(
  context: OrgContext,
  billingRecordId: string,
  changeAcknowledged?: boolean,
) {
  const existing = await findBillingRecordById(
    context.db,
    context.organizationId,
    billingRecordId,
    context.organization.timezone,
  );
  if (!existing) throw new NotFoundError('Billing record');
  assertFinalizable(existing.status);
  assertFinalizeDueDateOrder(existing.issueDate, existing.dueDate);
  assertBillingVatExplicitForFinalize({
    vatMode: existing.vatMode as BillingVatMode | null | undefined,
    subtotalAmount: existing.subtotalAmount,
    taxAmount: existing.taxAmount,
    totalAmount: existing.totalAmount,
  });

  const finalizedAt = new Date();
  const vatMode = existing.vatMode as BillingVatMode | null | undefined;
  let vatRatePercent: number | null = null;
  if (vatMode === 'zero') {
    vatRatePercent = 0;
  } else if (vatMode === 'exclusive' || vatMode === 'inclusive') {
    const taxResolution = await resolveApplicableDefaultTax(context, existing.issueDate);
    const rateRaw = taxResolution.resolved?.ratePercent;
    if (rateRaw != null && rateRaw !== '') {
      const parsed = Number(rateRaw);
      vatRatePercent = Number.isFinite(parsed) ? parsed : null;
    }
  }

  const taxSnapshot = captureTaxSnapshot(
    existing.subtotalAmount,
    existing.taxAmount,
    existing.totalAmount,
    { vatMode, vatRatePercent },
  );

  let customerSnapshot: CustomerSnapshot | null = null;
  const clientId = existing.clientId;
  if (clientId) {
    const clientDetail = await getClientDetail(context.db, context.organizationId, clientId);
    if (clientDetail) {
      customerSnapshot = captureCustomerSnapshot(clientDetail, clientDetail.identifiers, {
        billingVatMode: vatMode,
      });
    }
  }

  let finalized;
  try {
    await assertMonthOpenForRewrite(
      context,
      yearMonthFromBusinessDate(existing.issueDate),
      changeAcknowledged,
    );

    await updateBillingRecordRow(context.db, context.organizationId, billingRecordId, {
      status: 'finalized',
      finalizedAt,
      taxSnapshot,
      customerSnapshot: isPrivateWorkBillingSource(existing.sourceKind)
        ? existing.customerSnapshot
        : customerSnapshot,
      retentionHeldRemaining: heldRemainingOnPost(
        existing.retentionAmount ?? money('0', existing.totalAmount.currency),
      ),
    });

    await recordAuditEvent(context, {
      action: BILLING_AUDIT_FINALIZED,
      entityType: 'billing_record',
      entityId: billingRecordId,
      before: { status: 'draft' },
      after: { status: 'finalized', finalizedAt },
    });

    finalized = await findBillingRecordById(
      context.db,
      context.organizationId,
      billingRecordId,
      context.organization.timezone,
    );
    if (!finalized) throw new NotFoundError('Billing record');
  } catch (error) {
    rethrowClosedPeriodRewrite(error);
  }

  const { captureBrandSnapshot } = await import('@/modules/branding');
  await captureBrandSnapshot(context, {
    entityType: 'billing_record',
    entityId: finalized.id,
    projectId: finalized.projectId,
  });

  return finalized;
}

/** Normal Billing UI entrypoint - requires billing.manage. */
export async function finalizeBillingRecord(
  context: OrgContext,
  billingRecordId: string,
  changeAcknowledged?: boolean,
) {
  assertPermission(context, PERMISSIONS.BILLING_MANAGE);
  return withPrivateBillingVisible(context.db, canReadPrivateWorks(context), async () => {
    const existing = await findBillingRecordById(
      context.db,
      context.organizationId,
      billingRecordId,
      context.organization.timezone,
    );
    if (isPrivateWorkBillingSource(existing?.sourceKind)) {
      assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
    }
    return finalizeBillingRecordCore(context, billingRecordId, changeAcknowledged);
  });
}

/**
 * Finalization under an alternate capability (BOQ progress billing).
 * Same financial engine as {@link finalizeBillingRecord}; does not expand manager roles.
 */
export async function finalizeBillingRecordWithPermission(
  context: OrgContext,
  billingRecordId: string,
  permission: BillingFinalizePermission,
  changeAcknowledged?: boolean,
) {
  assertPermission(context, permission);
  return finalizeBillingRecordCore(context, billingRecordId, changeAcknowledged);
}
