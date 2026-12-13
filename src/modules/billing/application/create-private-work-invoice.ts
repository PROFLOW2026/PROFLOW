import type { CustomerSnapshot } from '@/modules/billing/domain/types';
import { PRIVATE_WORK_BILLING_SOURCE } from '@/modules/private-works/domain/money';
import type { OrgContext } from '@/shared/auth/context';
import type { BusinessDate } from '@/shared/dates';
import { insertBillingRecord, replaceBillingLines } from '../data/billing.repository';
import { withPrivateBillingVisible } from './private-billing-session';

/**
 * Draft invoice for a private work. No client, no contract, no retention.
 * The caller finalizes it through the existing billing path.
 */
export async function insertPrivateWorkInvoiceDraft(
  context: OrgContext,
  input: {
    projectId: string;
    workId: string;
    label: string;
    issueDate: BusinessDate;
    subtotalAmount: string;
    taxAmount: string | null;
    totalAmount: string;
    vatMode: string;
    currency: string;
    customerSnapshot: CustomerSnapshot;
  },
): Promise<string> {
  return withPrivateBillingVisible(context.db, true, async () => {
    const id = await insertBillingRecord(context.db, context.organizationId, {
      projectId: input.projectId,
      clientId: null,
      contractId: null,
      sourceKind: PRIVATE_WORK_BILLING_SOURCE,
      sourceId: input.workId,
      kind: 'invoice',
      reference: null,
      issueDate: input.issueDate,
      dueDate: input.issueDate,
      subtotalAmount: input.subtotalAmount,
      taxAmount: input.taxAmount,
      totalAmount: input.totalAmount,
      vatMode: input.vatMode,
      currency: input.currency,
      retentionAmount: '0',
      retentionHeldRemaining: '0',
      customerSnapshot: input.customerSnapshot,
      externalDocumentId: null,
      notes: null,
      voidsBillingRecordId: null,
      createdByUserId: context.userId,
    });
    await replaceBillingLines(context.db, context.organizationId, id, [
      {
        description: input.label,
        lineTotal: input.subtotalAmount,
        currency: input.currency,
        changeOrderId: null,
        sortOrder: 0,
      },
    ]);
    return id;
  });
}
