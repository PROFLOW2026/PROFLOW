import { recordAuditEvent } from '@/shared/audit';
import { businessDate } from '@/shared/dates';
import { NotFoundError, ValidationError } from '@/shared/errors';
import type { OrgContext } from '@/shared/auth/context';
import { toNumericString } from '@/shared/money';
import { assertPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import {
  assertMonthOpenForRewrite,
  rethrowClosedPeriodRewrite,
  yearMonthFromBusinessDate,
} from '@/modules/month-close';
import {
  assertBillingVatExplicitForFinalize,
  captureTaxSnapshot,
  inferBillingVatModeForCapture,
  resolveTaxAmounts,
  taxAmountForStorage,
} from '../domain/tax';
import type { BillingVatMode } from '../domain/tax';
import { resolveApplicableDefaultTax } from '@/modules/tax';
import {
  findBillingRecordById,
  insertBillingRecord,
  replaceBillingLines,
  updateBillingRecordRow,
} from '../data/billing.repository';
import { createAdjustmentSchema, type CreateAdjustmentInput } from '../validation/schemas';
import { issueStatutoryCreditForBillingAdjustment } from '@/modules/invoicing-integration/application/credit-statutory-for-billing-adjustment';
import { creditInheritsPrivateIdentity } from '@/modules/private-works/domain/money';
import { canReadPrivateWorks, withPrivateBillingVisible } from './private-billing-session';
import { getBillingRecord } from './get-billing-record';

const BILLING_AUDIT_ADJUSTMENT = 'billing_record.adjustment_created';

/**
 * Explicit adjustment via credit note that references the original record.
 * The credit note is finalized immediately; the original stays on the books for audit.
 */
export async function createBillingAdjustment(context: OrgContext, rawInput: CreateAdjustmentInput) {
  assertPermission(context, PERMISSIONS.BILLING_MANAGE);

  const parsed = createAdjustmentSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  const input = parsed.data;
  return withPrivateBillingVisible(context.db, canReadPrivateWorks(context), async () => {
  const original = await findBillingRecordById(
    context.db,
    context.organizationId,
    input.billingRecordId,
    context.organization.timezone,
  );
  if (!original || !original.projectId) throw new NotFoundError('Billing record');
  const privateIdentity = creditInheritsPrivateIdentity(original);
  if (privateIdentity) assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  if (original.status !== 'finalized') {
    throw new ValidationError([{ path: 'billingRecordId', message: 'Only finalized records can be adjusted' }]);
  }
  if (original.kind === 'credit_note') {
    throw new ValidationError([
      { path: 'billingRecordId', message: 'Credit notes cannot be adjusted with another credit note' },
    ]);
  }

  const currency = original.totalAmount.currency;
  const issueDate = businessDate(input.issueDate);
  const inheritedVatMode = (original.vatMode ?? 'exclusive') as BillingVatMode;
  const taxResolution =
    inheritedVatMode !== 'zero'
      ? await resolveApplicableDefaultTax(context, issueDate)
      : null;
  const amounts = resolveTaxAmounts({
    amount: input.amount,
    currency,
    vatMode: inheritedVatMode,
    resolved: taxResolution?.resolved ?? null,
  });
  const vatModeStored =
    inferBillingVatModeForCapture({
      vatMode: inheritedVatMode,
      netAmount: null,
      taxAmount: amounts.taxAmount?.amount ?? null,
      resolvedTaxAmount: amounts.taxAmount,
    }) ?? inheritedVatMode;
  assertBillingVatExplicitForFinalize({
    vatMode: vatModeStored,
    subtotalAmount: amounts.subtotalAmount,
    taxAmount: amounts.taxAmount,
    totalAmount: amounts.totalAmount,
  });

  let creditNoteId: string;
  try {
    await assertMonthOpenForRewrite(
      context,
      yearMonthFromBusinessDate(issueDate),
      input.changeAcknowledged,
    );

    creditNoteId = await insertBillingRecord(context.db, context.organizationId, {
      projectId: original.projectId,
      clientId: privateIdentity ? null : original.clientId,
      contractId: privateIdentity ? null : original.contractId,
      sourceKind: privateIdentity?.sourceKind,
      sourceId: privateIdentity?.sourceId,
      customerSnapshot: privateIdentity ? original.customerSnapshot : undefined,
      retentionAmount: privateIdentity ? '0' : undefined,
      retentionHeldRemaining: privateIdentity ? '0' : undefined,
      kind: 'credit_note',
      reference: original.reference ? `${original.reference}-ADJ` : null,
      issueDate,
      dueDate: null,
      subtotalAmount: toNumericString(amounts.subtotalAmount),
      taxAmount: taxAmountForStorage(vatModeStored, amounts.taxAmount, currency),
      totalAmount: toNumericString(amounts.totalAmount),
      vatMode: vatModeStored,
      currency,
      externalDocumentId: null,
      notes: input.notes?.trim() || null,
      voidsBillingRecordId: original.id,
      createdByUserId: context.userId,
    });

    await replaceBillingLines(context.db, context.organizationId, creditNoteId, [
      {
        description: 'Billing adjustment',
        lineTotal: toNumericString(amounts.subtotalAmount),
        currency,
        changeOrderId: null,
        sortOrder: 0,
      },
    ]);

    const vatRatePercent =
      vatModeStored === 'zero'
        ? 0
        : (() => {
            const rateRaw = taxResolution?.resolved?.ratePercent;
            if (rateRaw == null || rateRaw === '') return null;
            const parsed = Number(rateRaw);
            return Number.isFinite(parsed) ? parsed : null;
          })();

    const taxSnapshot = captureTaxSnapshot(
      amounts.subtotalAmount,
      amounts.taxAmount,
      amounts.totalAmount,
      { vatMode: vatModeStored, vatRatePercent },
    );

    await updateBillingRecordRow(context.db, context.organizationId, creditNoteId, {
      status: 'finalized',
      finalizedAt: new Date(),
      taxSnapshot,
    });
  } catch (error) {
    rethrowClosedPeriodRewrite(error);
  }

  await recordAuditEvent(context, {
    action: BILLING_AUDIT_ADJUSTMENT,
    entityType: 'billing_record',
    entityId: creditNoteId,
    metadata: { voidsBillingRecordId: original.id },
    after: {
      kind: 'credit_note',
      totalAmount: toNumericString(amounts.totalAmount),
      currency,
    },
  });

  if (!privateIdentity) {
    await issueStatutoryCreditForBillingAdjustment(context, {
      originalBillingRecordId: original.id,
      creditNoteBillingRecordId: creditNoteId,
    });
  }

  const created = await getBillingRecord(context, creditNoteId);
  return created;
  });
}
