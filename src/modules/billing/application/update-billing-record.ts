import { recordAuditEvent } from '@/shared/audit';
import { DomainRuleError, NotFoundError, ValidationError } from '@/shared/errors';
import type { OrgContext } from '@/shared/auth/context';
import { assertPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { assertEditable } from '../domain/lifecycle';
import { assertBillingCurrencyMatchesProject } from '../domain/currency';
import {
  inferBillingVatModeForCapture,
  resolveTaxAmounts,
  taxAmountForStorage,
  type BillingVatMode,
} from '../domain/tax';
import { resolveApplicableDefaultTax } from '@/modules/tax';
import { money, toNumericString } from '@/shared/money';
import { assertRetentionFitsTotal, resolveRetentionCapture } from '@/modules/retention';
import { businessDate } from '@/shared/dates';
import {
  assertMonthOpenForRewrite,
  rethrowClosedPeriodRewrite,
  yearMonthFromBusinessDate,
} from '@/modules/month-close';
import {
  billingRecordHasIssuedStatutoryDocument,
  findBillingRecordById,
  findChangeOrdersWithNetInProject,
  findProjectInOrganization,
  replaceBillingLines,
  updateBillingRecordRow,
} from '../data/billing.repository';
import { buildNetBillingLines } from '../domain/billing-line-split';
import { updateBillingRecordSchema, type UpdateBillingRecordInput } from '../validation/schemas';
import { resolveCurrency } from './create-billing-record';

const BILLING_AUDIT_UPDATED = 'billing_record.updated';

export async function updateBillingRecord(context: OrgContext, rawInput: UpdateBillingRecordInput) {
  assertPermission(context, PERMISSIONS.BILLING_MANAGE);

  const parsed = updateBillingRecordSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  const input = parsed.data;
  const existing = await findBillingRecordById(
    context.db,
    context.organizationId,
    input.billingRecordId,
    context.organization.timezone,
  );
  if (!existing) throw new NotFoundError('Billing record');
  assertEditable(existing.status);
  if (
    await billingRecordHasIssuedStatutoryDocument(
      context.db,
      context.organizationId,
      input.billingRecordId,
    )
  ) {
    throw new DomainRuleError(
      'Issued statutory documents cannot be edited through the draft path',
      'billing.errors.notEditable',
      { billingRecordId: input.billingRecordId },
    );
  }

  const nextIssueDate = input.issueDate ? businessDate(input.issueDate) : existing.issueDate;

  const projectId = input.projectId ?? existing.projectId;
  if (!projectId) throw new NotFoundError('Project');

  const project = await findProjectInOrganization(context.db, context.organizationId, projectId);
  if (!project) throw new NotFoundError('Project');

  const currency = input.currency
    ? input.currency.toUpperCase()
    : await resolveCurrency(context, projectId, undefined);

  if (input.currency) {
    assertBillingCurrencyMatchesProject(currency, project.currency ?? context.organization.baseCurrency);
  }

  const amount = input.amount ?? existing.totalAmount.amount;
  const vatModeForAmounts = input.vatMode ?? (existing.vatMode as BillingVatMode | null);
  const taxResolution =
    vatModeForAmounts != null
      ? await resolveApplicableDefaultTax(context, nextIssueDate)
      : null;
  const amounts = resolveTaxAmounts({
    amount,
    netAmount: input.netAmount,
    taxAmount: input.taxAmount,
    currency,
    vatMode: vatModeForAmounts,
    resolved: taxResolution?.resolved ?? null,
  });
  const vatModeStored: BillingVatMode | null =
    inferBillingVatModeForCapture({
      vatMode: input.vatMode ?? (existing.vatMode as BillingVatMode | null | undefined),
      netAmount: input.netAmount,
      taxAmount: input.taxAmount,
      resolvedTaxAmount: amounts.taxAmount,
    }) ?? (existing.vatMode as BillingVatMode | null);

  const changeOrderIds = input.changeOrderIds;
  const amountFieldsTouched =
    input.amount !== undefined ||
    input.netAmount !== undefined ||
    input.taxAmount !== undefined ||
    input.vatMode !== undefined;
  try {
    await assertMonthOpenForRewrite(
      context,
      yearMonthFromBusinessDate(nextIssueDate),
      input.changeAcknowledged,
    );

    if (changeOrderIds !== undefined || amountFieldsTouched) {
      const resolvedChangeOrderIds =
        changeOrderIds ??
        existing.lines
          .slice()
          .sort((left, right) => left.sortOrder - right.sortOrder)
          .map((line) => line.changeOrderId)
          .filter((id): id is string => id != null);

      const changeOrders =
        resolvedChangeOrderIds.length > 0
          ? await findChangeOrdersWithNetInProject(
              context.db,
              context.organizationId,
              projectId,
              resolvedChangeOrderIds,
            )
          : [];

      if (resolvedChangeOrderIds.length !== changeOrders.length) {
        throw new NotFoundError('Change order');
      }

      await replaceBillingLines(
        context.db,
        context.organizationId,
        input.billingRecordId,
        buildNetBillingLines({
          subtotal: amounts.subtotalAmount,
          changeOrders,
        }),
      );
    }

    const retentionTouched =
      input.retentionAmount !== undefined || input.retentionPercent !== undefined;
    const retention = retentionTouched
      ? resolveRetentionCapture({
          totalAmount: toNumericString(amounts.totalAmount),
          currency,
          retentionAmount: input.retentionAmount,
          retentionPercent: input.retentionPercent,
          side: 'ar',
        })
      : (existing.retentionAmount ?? money('0', currency));
    assertRetentionFitsTotal(retention, amounts.totalAmount, 'ar');

    await updateBillingRecordRow(context.db, context.organizationId, input.billingRecordId, {
      projectId,
      reference: input.reference === undefined ? undefined : input.reference?.trim() || null,
      issueDate: input.issueDate ? nextIssueDate : undefined,
      dueDate:
        input.dueDate === undefined ? undefined : input.dueDate ? businessDate(input.dueDate) : null,
      subtotalAmount: toNumericString(amounts.subtotalAmount),
      taxAmount: taxAmountForStorage(vatModeStored, amounts.taxAmount, currency),
      totalAmount: toNumericString(amounts.totalAmount),
      vatMode: vatModeStored,
      currency,
      retentionAmount: toNumericString(retention),
      retentionHeldRemaining: toNumericString(money('0', currency)),
      externalDocumentId:
        input.externalDocumentId === undefined ? undefined : input.externalDocumentId ?? null,
      notes: input.notes === undefined ? undefined : input.notes?.trim() || null,
    });
  } catch (error) {
    rethrowClosedPeriodRewrite(error);
  }

  await recordAuditEvent(context, {
    action: BILLING_AUDIT_UPDATED,
    entityType: 'billing_record',
    entityId: input.billingRecordId,
    before: { status: 'draft', totalAmount: existing.totalAmount.amount },
    after: { status: 'draft', totalAmount: amounts.totalAmount.amount, currency },
  });

  const updated = await findBillingRecordById(
    context.db,
    context.organizationId,
    input.billingRecordId,
    context.organization.timezone,
  );
  if (!updated) throw new NotFoundError('Billing record');
  return updated;
}
