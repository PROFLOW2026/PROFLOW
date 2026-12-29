'use server';

import { revalidatePath } from 'next/cache';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  acceptApMatch,
  applyBillProjectAllocations,
  applyVendorCredit,
  createApBill,
  createVendorCredit,
  postApBill,
  postVendorCredit,
  proposeApMatch,
  recordVendorPayment,
  rejectApMatch,
  saveBillProjectAllocations,
  updateDraftApBillRetention,
  updateVendorCredit,
  voidApBill,
  restoreApBill,
  editRecognizedApBill,
  updateRecordedVendorPaymentDate,
  correctRecordedVendorPaymentAmount,
  voidVendorCredit,
  restoreVendorPayment,
  voidVendorPayment,
} from '@/modules/ap';
import { releaseVendorBillRetention, voidRetentionRelease } from '@/modules/retention';
import { withOrgContext } from '@/shared/auth/session';
import { mapServerActionError, ValidationError } from '@/shared/errors';
import { redirect } from '@/shared/i18n/navigation';
import { readPendingDuplicateWarning, type PendingDuplicateWarning } from '@/modules/duplicate-warnings';

export interface ApFormState {
  error?: string;
  fieldErrors?: Record<string, string>;
  success?: boolean;
  pendingDuplicateWarning?: {
    recordId: string;
    snapshotHash: string;
    warningTypes: string[];
  };
}

function billAckOptions(formData: FormData) {
  return {
    confirmDistinctCosts: formData.get('confirmDistinctCosts') === 'true',
    acknowledgeDuplicateVendorReference:
      formData.get('acknowledgeDuplicateVendorReference') === 'true',
    changeAcknowledged: formData.get('changeAcknowledged') === 'true',
  };
}

async function pendingBillState(pending: PendingDuplicateWarning): Promise<ApFormState> {
  const tAp = await getTranslations('ap');
  const tExpenses = await getTranslations('expenses');
  const messages: string[] = [];
  for (const warning of pending.warnings) {
    if (warning.warningType === 'expense_ap_overlap') {
      messages.push(tExpenses('errors.unlinkedApOverlap'));
    } else if (warning.warningType === 'duplicate_vendor_reference') {
      messages.push(tAp('create.duplicateReferenceBody'));
    }
  }
  return {
    error: messages.join(' '),
    pendingDuplicateWarning: {
      recordId: pending.recordId,
      snapshotHash: pending.snapshotHash,
      warningTypes: pending.warnings.map((warning) => warning.warningType),
    },
  };
}

function formValue(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  if (value === null) return undefined;
  const text = String(value).trim();
  return text === '' ? undefined : text;
}

function requiredFormValue(formData: FormData, key: string): string {
  return formValue(formData, key) ?? '';
}

async function mapAppError(error: unknown): Promise<ApFormState> {
  const tErrors = await getTranslations('errors');
  const tValidation = await getTranslations('validation');
  const tAp = await getTranslations('ap');
  const tMonthClose = await getTranslations('monthClose');
  const tApprovals = await getTranslations('approvals');
  return mapServerActionError(error, {
    tErrors: (key) => tErrors(key as 'unexpected'),
    tValidation: (key) => tValidation(key as 'invalidDate'),
    namespaces: {
      ap: (key) => tAp(key as 'errors.targetRequired'),
      monthClose: (key) => tMonthClose(key as 'errors.monthClosed'),
      approvals: (key) => tApprovals(key as 'errors.pending'),
    },
  });
}

function revalidateCreditPaths(creditId?: string, billId?: string): void {
  revalidatePath('/procurement/ap');
  revalidatePath('/procurement/ap/credits');
  revalidatePath('/procurement/ap/aging');
  if (creditId) revalidatePath(`/procurement/ap/credits/${creditId}`);
  if (billId) revalidatePath(`/procurement/ap/${billId}`);
}

function parseLines(formData: FormData) {
  const raw = formData.get('lines');
  if (!raw || typeof raw !== 'string') return [];
  const families = new Set([
    'direct_project',
    'shared',
    'business_overhead',
    'asset_capital',
  ] as const);
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((line) => {
      const row = line as Record<string, unknown>;
      const purchaseOrderLineId =
        typeof row.purchaseOrderLineId === 'string' && row.purchaseOrderLineId.trim()
          ? row.purchaseOrderLineId.trim()
          : null;
      const costFamilyRaw =
        typeof row.costFamily === 'string' && row.costFamily.trim() ? row.costFamily.trim() : null;
      const costFamily =
        costFamilyRaw && families.has(costFamilyRaw as 'direct_project')
          ? (costFamilyRaw as
              | 'direct_project'
              | 'shared'
              | 'business_overhead'
              | 'asset_capital')
          : null;
      return {
        lineId:
          typeof row.lineId === 'string' && row.lineId.trim() ? row.lineId.trim() : undefined,
        description: String(row.description ?? ''),
        quantity: String(row.quantity ?? '1'),
        unitAmount: String(row.unitAmount ?? ''),
        lineTotal: String(row.lineTotal ?? ''),
        currency: String(row.currency ?? ''),
        purchaseOrderLineId,
        costCategoryId:
          typeof row.costCategoryId === 'string' && row.costCategoryId.trim()
            ? row.costCategoryId.trim()
            : null,
        costFamily,
        inventoryItemId:
          typeof row.inventoryItemId === 'string' && row.inventoryItemId.trim()
            ? row.inventoryItemId.trim()
            : null,
      };
    });
  } catch {
    return [];
  }
}

export async function createApBillAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const locale = await getLocale();
  const t = await getTranslations('ap');
  const lines = parseLines(formData);
  const vendorId = formValue(formData, 'vendorId');

  if (!vendorId) return { error: t('errors.vendorRequired') };
  if (lines.length === 0) return { error: t('errors.linesRequired') };

  try {
    const resumeBillId = formValue(formData, 'resumeBillId');
    const bill = await withOrgContext((context) => {
      const ack = billAckOptions(formData);
      if (resumeBillId) {
        return postApBill(context, resumeBillId, {
          ...ack,
          inventoryStockPurchase: formData.get('inventoryStockPurchase') === 'on',
          inventoryItemId: formValue(formData, 'inventoryItemId'),
          inventoryPurchaseQty: formValue(formData, 'inventoryPurchaseQty'),
        });
      }
      return createApBill(context, {
        vendorId,
        projectId: formValue(formData, 'projectId'),
        purchaseOrderId: formValue(formData, 'purchaseOrderId'),
        reference: formValue(formData, 'reference'),
        billDate: formValue(formData, 'billDate'),
        dueDate: formValue(formData, 'dueDate'),
        paymentTermId: formValue(formData, 'paymentTermId'),
        currency: requiredFormValue(formData, 'currency'),
        totalAmount: requiredFormValue(formData, 'totalAmount'),
        amountIncludesTax: formData.get('amountIncludesTax') === 'on',
        asDraft: formData.get('asDraft') === 'on',
        confirmDistinctCosts: ack.confirmDistinctCosts,
        acknowledgeDuplicateVendorReference: ack.acknowledgeDuplicateVendorReference,
        changeAcknowledged: ack.changeAcknowledged ? (true as const) : undefined,
        inventoryStockPurchase: formData.get('inventoryStockPurchase') === 'on',
        inventoryItemId: formValue(formData, 'inventoryItemId'),
        inventoryPurchaseQty: formValue(formData, 'inventoryPurchaseQty'),
        retentionAmount: formValue(formData, 'retentionAmount'),
        retentionPercent: formValue(formData, 'retentionPercent'),
        notes: formValue(formData, 'notes'),
        lines,
      });
    });
    const pendingBill = readPendingDuplicateWarning(bill);
    if (pendingBill && formData.get('asDraft') !== 'on') {
      return pendingBillState(pendingBill);
    }
    revalidatePath('/procurement/ap');
    const linkExpenseId = formValue(formData, 'linkExpenseId');
    const href = linkExpenseId
      ? `/procurement/ap/${bill.id}?linkExpenseId=${encodeURIComponent(linkExpenseId)}`
      : `/procurement/ap/${bill.id}`;
    redirect({ href, locale });
  } catch (error) {
    return mapAppError(error);
  }
}

export async function proposeApMatchAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const purchaseOrderId = formValue(formData, 'purchaseOrderId');
  const expenseId = formValue(formData, 'expenseId');
  const t = await getTranslations('ap');

  if (!purchaseOrderId && !expenseId) {
    return { error: t('errors.targetRequired') };
  }

  try {
    const billId = requiredFormValue(formData, 'apBillId');
    await withOrgContext((context) =>
      proposeApMatch(context, {
        apBillId: billId,
        purchaseOrderId: purchaseOrderId === 'none' ? null : purchaseOrderId,
        expenseId: expenseId === 'none' ? null : expenseId,
        matchedAmount: requiredFormValue(formData, 'matchedAmount'),
        currency: requiredFormValue(formData, 'currency'),
        notes: formValue(formData, 'notes'),
      }),
    );
    revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function acceptApMatchAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  try {
    const billId = formValue(formData, 'apBillId');
    await withOrgContext((context) =>
      acceptApMatch(context, { matchId: requiredFormValue(formData, 'matchId') }),
    );
    if (billId) revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function rejectApMatchAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  try {
    const billId = formValue(formData, 'apBillId');
    await withOrgContext((context) =>
      rejectApMatch(context, { matchId: requiredFormValue(formData, 'matchId') }),
    );
    if (billId) revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function recordVendorPaymentAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = requiredFormValue(formData, 'apBillId');
  const amount = requiredFormValue(formData, 'amount');
  try {
    await withOrgContext((context) =>
      recordVendorPayment(context, {
        amount,
        currency: requiredFormValue(formData, 'currency'),
        paymentDate: requiredFormValue(formData, 'paymentDate'),
        method: formValue(formData, 'method'),
        reference: formValue(formData, 'reference'),
        notes: formValue(formData, 'notes'),
        applications: [{ apBillId: billId, appliedAmount: amount }],
        changeAcknowledged:
          formData.get('changeAcknowledged') === 'true' ? (true as const) : undefined,
      }),
    );
    revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function restoreVendorPaymentAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = formValue(formData, 'apBillId');
  try {
    await withOrgContext((context) =>
      restoreVendorPayment(context, requiredFormValue(formData, 'paymentId'), {
        changeAcknowledged: formData.get('changeAcknowledged') === 'true' ? true : undefined,
      }),
    );
    if (billId) revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function voidVendorPaymentAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = formValue(formData, 'apBillId');
  try {
    await withOrgContext((context) =>
      voidVendorPayment(context, requiredFormValue(formData, 'paymentId'), {
        changeAcknowledged: formData.get('changeAcknowledged') === 'true' ? true : undefined,
      }),
    );
    if (billId) revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

function parseBillAllocationLines(raw: string | undefined) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((line) => {
      const row = line as Record<string, unknown>;
      return {
        projectId: String(row.projectId ?? ''),
        method: String(row.method ?? 'manual_amount') as
          | 'manual_amount'
          | 'manual_percent'
          | 'active_days'
          | 'equal_split',
        amount: row.amount != null ? String(row.amount) : null,
        percent: row.percent != null ? String(row.percent) : null,
        days: row.days != null ? String(row.days) : null,
        notes: row.notes != null ? String(row.notes) : null,
      };
    });
  } catch {
    return [];
  }
}

export async function saveBillProjectAllocationsAction(input: {
  apBillId: string;
  linesJson: string;
  apply?: boolean;
  remainderAllocationIntent?: 'auto_pool' | 'company_only';
  changeAcknowledged?: true;
}): Promise<ApFormState> {
  try {
    await withOrgContext((context) =>
      saveBillProjectAllocations(context, {
        apBillId: input.apBillId,
        lines: parseBillAllocationLines(input.linesJson),
        apply: input.apply === true,
        remainderAllocationIntent: input.remainderAllocationIntent,
        ...(input.changeAcknowledged === true ? { changeAcknowledged: true as const } : {}),
      }),
    );
    revalidatePath(`/procurement/ap/${input.apBillId}`);
    revalidatePath('/procurement/ap');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function applyBillProjectAllocationsAction(input: {
  apBillId: string;
  changeAcknowledged?: true;
}): Promise<ApFormState> {
  try {
    await withOrgContext((context) =>
      applyBillProjectAllocations(context, {
        apBillId: input.apBillId,
        ...(input.changeAcknowledged === true ? { changeAcknowledged: true as const } : {}),
      }),
    );
    revalidatePath(`/procurement/ap/${input.apBillId}`);
    revalidatePath('/procurement/ap');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function postApBillAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = requiredFormValue(formData, 'apBillId');
  try {
    const posted = await withOrgContext((context) =>
      postApBill(context, billId, {
        ...billAckOptions(formData),
        inventoryStockPurchase: formData.get('inventoryStockPurchase') === 'on',
        inventoryItemId: formValue(formData, 'inventoryItemId'),
        inventoryPurchaseQty: formValue(formData, 'inventoryPurchaseQty'),
      }),
    );
    const pendingPosted = readPendingDuplicateWarning(posted);
    if (pendingPosted) return pendingBillState(pendingPosted);
    revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    revalidatePath('/procurement/ap/aging');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function postVendorCreditAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const creditId = requiredFormValue(formData, 'creditId');
  const billId = formValue(formData, 'apBillId');
  try {
    await withOrgContext((context) =>
      postVendorCredit(context, creditId, formData.get('changeAcknowledged') === 'true'),
    );
    revalidateCreditPaths(creditId, billId);
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function updateVendorCreditAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const creditId = requiredFormValue(formData, 'creditId');
  try {
    await withOrgContext((context) =>
      updateVendorCredit(context, {
        creditId,
        amount: requiredFormValue(formData, 'amount'),
        creditDate: requiredFormValue(formData, 'creditDate'),
        reference: formValue(formData, 'reference'),
        amountIncludesTax: formData.get('amountIncludesTax') === 'on',
        netAmount: formValue(formData, 'netAmount'),
        taxAmount: formValue(formData, 'taxAmount'),
        notes: formValue(formData, 'notes'),
        ...(formData.get('changeAcknowledged') === 'true'
          ? { changeAcknowledged: true as const }
          : {}),
      }),
    );
    revalidateCreditPaths(creditId);
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function voidVendorCreditAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const creditId = requiredFormValue(formData, 'creditId');
  const billId = formValue(formData, 'apBillId');
  try {
    await withOrgContext((context) =>
      voidVendorCredit(context, {
        creditId,
        changeAcknowledged: formData.get('changeAcknowledged') === 'true' ? true : undefined,
      }),
    );
    revalidateCreditPaths(creditId, billId);
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function voidApBillAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = requiredFormValue(formData, 'apBillId');
  try {
    await withOrgContext((context) =>
      voidApBill(context, {
        billId,
        ...(formData.get('changeAcknowledged') === 'true'
          ? { changeAcknowledged: true as const }
          : {}),
      }),
    );
    revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    revalidatePath('/procurement/ap/aging');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function restoreApBillAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = requiredFormValue(formData, 'apBillId');
  try {
    await withOrgContext((context) =>
      restoreApBill(context, {
        billId,
        ...(formData.get('changeAcknowledged') === 'true'
          ? { changeAcknowledged: true as const }
          : {}),
      }),
    );
    revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    revalidatePath('/procurement/ap/aging');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function updateRecordedVendorPaymentDateAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const paymentId = requiredFormValue(formData, 'paymentId');
  const paymentDate = requiredFormValue(formData, 'paymentDate');
  const apBillId = formValue(formData, 'apBillId');

  if (formData.get('changeAcknowledged') !== 'true') {
    const t = await getTranslations('ap');
    return { error: t('errors.confirmRequired') };
  }

  try {
    const amount = formValue(formData, 'amount');
    await withOrgContext(async (context) => {
      const amountResult = amount
        ? await correctRecordedVendorPaymentAmount(context, {
            paymentId,
            amount,
            changeAcknowledged: true,
          })
        : { changed: false };
      try {
        await updateRecordedVendorPaymentDate(context, {
          paymentId,
          paymentDate,
          changeAcknowledged: true,
        });
      } catch (error) {
        const unchangedDate =
          amountResult.changed &&
          error instanceof ValidationError &&
          error.issues.some((issue) => issue.path === 'paymentDate');
        if (!unchangedDate) throw error;
      }
    });
    if (apBillId) revalidatePath(`/procurement/ap/${apBillId}`);
    revalidatePath('/procurement/ap');
    revalidatePath('/procurement/ap/aging');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function editRecognizedApBillAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const t = await getTranslations('ap');
  const billId = requiredFormValue(formData, 'billId');
  const vendorId = formValue(formData, 'vendorId');
  const parsedLines = parseLines(formData).filter(
    (line) => line.costCategoryId && line.description.trim(),
  );

  if (!vendorId) return { error: t('errors.vendorRequired') };
  if (parsedLines.length === 0) return { error: t('errors.linesRequired') };
  if (formData.get('changeAcknowledged') !== 'true') {
    return { error: t('errors.confirmRequired') };
  }

  try {
    await withOrgContext((context) =>
      editRecognizedApBill(context, {
        billId,
        vendorId,
        projectId: formValue(formData, 'projectId'),
        billDate: formValue(formData, 'billDate'),
        currency: requiredFormValue(formData, 'currency'),
        totalAmount: requiredFormValue(formData, 'totalAmount'),
        amountIncludesTax: formData.get('amountIncludesTax') === 'on',
        notes: formValue(formData, 'notes'),
        lines: parsedLines.map((line) => ({
          lineId: line.lineId,
          description: line.description,
          quantity: line.quantity,
          unitAmount: line.unitAmount,
          lineTotal: line.lineTotal,
          currency: line.currency,
          purchaseOrderLineId: line.purchaseOrderLineId,
          costCategoryId: line.costCategoryId!,
          costFamily: line.costFamily,
        })),
        changeAcknowledged: true,
      }),
    );
    revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    revalidatePath('/procurement/ap/aging');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function createVendorCreditAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = formValue(formData, 'apBillId');
  try {
    const credit = await withOrgContext((context) =>
      createVendorCredit(context, {
        vendorId: requiredFormValue(formData, 'vendorId'),
        apBillId: billId,
        projectId: formValue(formData, 'projectId'),
        reference: formValue(formData, 'reference'),
        creditDate: requiredFormValue(formData, 'creditDate'),
        currency: requiredFormValue(formData, 'currency'),
        amount: requiredFormValue(formData, 'amount'),
        amountIncludesTax: formData.get('amountIncludesTax') === 'on',
        netAmount: formValue(formData, 'netAmount'),
        taxAmount: formValue(formData, 'taxAmount'),
        notes: formValue(formData, 'notes'),
      }),
    );
    revalidateCreditPaths(credit.id, billId);
    const locale = await getLocale();
    redirect({ href: `/procurement/ap/credits/${credit.id}`, locale });
  } catch (error) {
    return mapAppError(error);
  }
}

export async function applyVendorCreditAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = requiredFormValue(formData, 'apBillId');
  try {
    const creditId = requiredFormValue(formData, 'creditId');
    await withOrgContext((context) =>
      applyVendorCredit(context, {
        creditId,
        apBillId: billId,
        amount: requiredFormValue(formData, 'amount'),
        changeAcknowledged: formData.get('changeAcknowledged') === 'true' ? true : undefined,
      }),
    );
    revalidateCreditPaths(creditId, billId);
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function updateDraftApBillRetentionAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = requiredFormValue(formData, 'sourceId');
  try {
    await withOrgContext((context) =>
      updateDraftApBillRetention(context, {
        billId,
        retentionAmount: formValue(formData, 'retentionAmount'),
        retentionPercent: formValue(formData, 'retentionPercent'),
      }),
    );
    revalidatePath(`/procurement/ap/${billId}`);
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function releaseVendorBillRetentionAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = requiredFormValue(formData, 'sourceId');
  try {
    await withOrgContext((context) =>
      releaseVendorBillRetention(context, {
        sourceId: billId,
        amount: requiredFormValue(formData, 'amount'),
        releasedOn: requiredFormValue(formData, 'releasedOn'),
        notes: formValue(formData, 'notes'),
      }),
    );
    revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    revalidatePath('/procurement/ap/aging');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}

export async function voidVendorBillRetentionReleaseAction(
  _prev: ApFormState,
  formData: FormData,
): Promise<ApFormState> {
  const billId = requiredFormValue(formData, 'sourceId');
  try {
    await withOrgContext((context) =>
      voidRetentionRelease(context, {
        releaseId: requiredFormValue(formData, 'releaseId'),
        sourceId: billId,
        voidReason: formValue(formData, 'voidReason'),
        changeAcknowledged: formData.get('changeAcknowledged') === 'true' ? true : undefined,
      }),
    );
    revalidatePath(`/procurement/ap/${billId}`);
    revalidatePath('/procurement/ap');
    revalidatePath('/procurement/ap/aging');
    return { success: true };
  } catch (error) {
    return mapAppError(error);
  }
}
