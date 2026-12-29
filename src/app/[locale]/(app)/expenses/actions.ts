'use server';

import { revalidatePath } from 'next/cache';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  createExpense,
  createExpenseAdjustment,
  createExpenseAdjustmentSchema,
  createExpenseReversal,
  createExpenseSchema,
  finalizeExpense,
  listSimilarExpenses,
  parseAllocationsFromForm,
  updateExpense,
  updateExpenseSchema,
  voidExpense,
} from '@/modules/expenses';
import type { PreviewSimilarExpenseInput } from '@/modules/expenses/validation/schemas';
import { expenseHasProjectAttribution } from '@/modules/expenses/domain/targeting';
import { expenseFormValuesFromFormData } from '@/modules/expenses/ui/expense-form-preservation';
import type { ExpenseFormValues } from '@/modules/expenses/ui/expense-form';
import { confirmExpensePaid } from '@/modules/expenses/application/expense-payments';
import { parseSafeInternalReturnTo } from '@/modules/expenses/domain/expense-return-navigation';
import { businessDate } from '@/shared/dates';
import { promoteVendorFromTransaction } from '@/modules/vendors';
import { withOrgContext } from '@/shared/auth/session';
import {
  AppError,
  DomainRuleError,
  ValidationError,
  mapServerActionError,
} from '@/shared/errors';
import { redirect } from '@/shared/i18n/navigation';
import { readPendingDuplicateWarning, type PendingDuplicateWarning } from '@/modules/duplicate-warnings';

async function mapMonthCloseError(error: unknown): Promise<ExpenseActionState | null> {
  if (!(error instanceof DomainRuleError) || !error.messageKey.startsWith('monthClose.')) {
    return null;
  }
  const tMonthClose = await getTranslations('monthClose');
  const tErrors = await getTranslations('errors');
  const mapped = mapServerActionError(error, {
    tErrors: (key) => tErrors(key as 'unexpected'),
    namespaces: {
      monthClose: (key) => tMonthClose(key as 'errors.monthClosed'),
    },
  });
  return { error: mapped.error };
}

/**
 * Map DomainRuleError `expenses.errors.*` keys via the expenses namespace.
 * Never surface raw keys like `errors.expenses.allocationAmountRequired`.
 */
async function mapExpenseDomainError(error: unknown): Promise<ExpenseActionState | null> {
  if (!(error instanceof DomainRuleError) || !error.messageKey.startsWith('expenses.errors.')) {
    return null;
  }
  const tExpenses = await getTranslations('expenses');
  const tErrors = await getTranslations('errors');
  const mapped = mapServerActionError(error, {
    tErrors: (key) => tErrors(key as 'unexpected'),
    namespaces: {
      expenses: (key) => tExpenses(key as 'errors.allocationAmountRequired'),
    },
  });
  return { error: mapped.error };
}

async function mapExpenseActionError(error: unknown): Promise<ExpenseActionState> {
  const closed = await mapMonthCloseError(error);
  if (closed) return closed;
  const domain = await mapExpenseDomainError(error);
  if (domain) return domain;
  const tErrors = await getTranslations('errors');
  if (error instanceof AppError) {
    return mapServerActionError(error, {
      tErrors: (key) => tErrors(key as 'unexpected'),
    });
  }
  throw error;
}

export interface ExpenseActionState {
  ok?: boolean;
  error?: string;
  expenseId?: string;
  fieldErrors?: Record<string, string>;
  /** Re-applied client form state after a failed submit. */
  formValues?: Partial<ExpenseFormValues>;
  /** Local draft queued - not server truth. */
  offlineQueued?: boolean;
  /** Offline queue includes save+approve intent (not yet approved on server). */
  pendingApproveSync?: boolean;
  pendingDuplicateWarning?: {
    recordId: string;
    snapshotHash: string;
    warningTypes: string[];
  };
}

async function duplicateWarningState(pending: PendingDuplicateWarning): Promise<ExpenseActionState> {
  const tExpenses = await getTranslations('expenses');
  const messages: string[] = [];
  for (const warning of pending.warnings) {
    if (warning.warningType === 'expense_ap_overlap') {
      messages.push(tExpenses('errors.unlinkedApOverlap'));
    } else if (warning.warningType === 'duplicate_vendor_reference') {
      messages.push(tExpenses('capture.referenceMatchBody'));
    }
  }
  return {
    error: messages.join(' '),
    expenseId: pending.recordId,
    pendingDuplicateWarning: {
      recordId: pending.recordId,
      snapshotHash: pending.snapshotHash,
      warningTypes: pending.warnings.map((warning) => warning.warningType),
    },
  };
}

function expenseAckOptions(formData: FormData) {
  return {
    confirmDistinctCosts: formData.get('confirmDistinctCosts') === 'true',
    acknowledgeDuplicateVendorReference: formData.get('acknowledgeDuplicateVendorReference') === 'true',
    changeAcknowledged: formData.get('changeAcknowledged') === 'true',
  };
}

function withPreservedFormValues(
  formData: FormData,
  state: ExpenseActionState,
): ExpenseActionState {
  return {
    ...state,
    formValues: expenseFormValuesFromFormData(formData),
  };
}

function canApproveWithoutCategory(data: {
  readonly costCategoryId?: string | null;
  readonly projectId?: string | null;
  readonly allocations?: readonly {
    readonly targetType?: string | null;
    readonly projectId?: string | null;
  }[];
}): boolean {
  return Boolean(data.costCategoryId) || expenseHasProjectAttribution(data);
}

function formValue(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  if (value === null || value === undefined) return undefined;
  const text = String(value).trim();
  return text === '' ? undefined : text;
}

function buildExpensePayload(formData: FormData) {
  return {
    amount: formValue(formData, 'amount') ?? '',
    currency: formValue(formData, 'currency') ?? '',
    description: formValue(formData, 'description') ?? null,
    expenseDate: formValue(formData, 'expenseDate'),
    supplierName: formValue(formData, 'supplierName') ?? null,
    vendorId: formValue(formData, 'vendorId') ?? null,
    projectId: formValue(formData, 'projectId') ?? null,
    workPackageId: formValue(formData, 'workPackageId') ?? null,
    costFamily: formValue(formData, 'costFamily') ?? null,
    costCategoryId: formValue(formData, 'costCategoryId') ?? null,
    amountIncludesTax: formValue(formData, 'amountIncludesTax'),
    vatMode: formValue(formData, 'vatMode'),
    netAmount: formValue(formData, 'netAmount') ?? null,
    taxAmount: formValue(formData, 'taxAmount') ?? null,
    paymentMethod: formValue(formData, 'paymentMethod') ?? null,
    paymentInstrumentId: formValue(formData, 'paymentInstrumentId') ?? null,
    markPaidOnCreate: formValue(formData, 'markPaidOnCreate'),
    paidAt: formValue(formData, 'paidAt') ?? null,
    notes: formValue(formData, 'notes') ?? null,
    recurrenceCadence: formValue(formData, 'recurrenceCadence') as
      | 'one_time'
      | 'monthly'
      | 'quarterly'
      | 'yearly'
      | 'custom'
      | undefined,
    recurrenceCustomLabel: formValue(formData, 'recurrenceCustomLabel') ?? null,
    allocations: parseAllocationsFromForm(formData),
    allocationPeriodStart: formValue(formData, 'allocationPeriodStart') ?? null,
    allocationPeriodEnd: formValue(formData, 'allocationPeriodEnd') ?? null,
    allocationDriverMethod: formValue(formData, 'allocationDriverMethod') ?? null,
    allocationScheduleMode: formValue(formData, 'allocationScheduleMode') ?? null,
    allocationIntent: formValue(formData, 'allocationIntent') as
      | 'project_allocate'
      | 'auto_pool'
      | 'company_only'
      | undefined,
    finalizeOnCreate: formValue(formData, 'finalizeOnCreate'),
    installmentCount: formValue(formData, 'installmentCount'),
    installmentStartDate: formValue(formData, 'installmentStartDate') ?? null,
    paymentTermId: formValue(formData, 'paymentTermId') ?? null,
    dueDate: formValue(formData, 'dueDate') ?? null,
    automaticInstallmentPayment: formValue(formData, 'automaticInstallmentPayment'),
    paymentStructure: formValue(formData, 'paymentStructure') as 'single' | 'installments' | undefined,
    cashInstallmentSchedule: formValue(formData, 'cashInstallmentSchedule') ?? null,
    inventoryStockPurchase: formValue(formData, 'inventoryStockPurchase'),
    inventoryItemId: formValue(formData, 'inventoryItemId') ?? null,
    inventoryPurchaseQty: formValue(formData, 'inventoryPurchaseQty') ?? null,
    changeAcknowledged:
      formData.get('changeAcknowledged') === 'true' ? (true as const) : undefined,
  };
}

export async function createExpenseAction(
  _prev: ExpenseActionState,
  formData: FormData,
): Promise<ExpenseActionState> {
  const tErrors = await getTranslations('errors');
  const locale = await getLocale();
  const parsed = createExpenseSchema.safeParse(buildExpensePayload(formData));

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    const tExpenses = await getTranslations('expenses');
    for (const issue of parsed.error.issues) {
      const path = issue.path[0];
      if (path === 'inventoryItemId') {
        fieldErrors.inventoryItemId = tExpenses('errors.inventoryItemRequired');
      } else if (path === 'inventoryPurchaseQty') {
        fieldErrors.inventoryPurchaseQty = tExpenses('errors.inventoryQtyRequired');
      }
    }
    return withPreservedFormValues(formData, {
      error: tErrors('validationFailed'),
      ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
    });
  }

  if (parsed.data.finalizeOnCreate === true && !canApproveWithoutCategory(parsed.data)) {
    const tExpenses = await getTranslations('expenses');
    return withPreservedFormValues(formData, {
      error: tExpenses('errors.classificationRequired'),
    });
  }

  try {
    const expense = await withOrgContext(async (context) => {
      const resumeExpenseId = formValue(formData, 'resumeExpenseId');
      if (resumeExpenseId) {
        const finalized = await finalizeExpense(context, resumeExpenseId, expenseAckOptions(formData));
        if (readPendingDuplicateWarning(finalized)) return finalized;
        const refreshed = await import('@/modules/expenses/application/queries').then((m) =>
          m.getExpense(context, resumeExpenseId),
        );
        return refreshed;
      }
      const created = await createExpense(context, parsed.data);
      const wantsApprove = parsed.data.finalizeOnCreate === true;
      const canFinalizeWithoutCategory = expenseHasProjectAttribution(parsed.data);
      const shouldFinalize =
        wantsApprove ||
        (parsed.data.markPaidOnCreate === true &&
          parsed.data.paymentStructure !== 'installments' &&
          (Boolean(parsed.data.costCategoryId) || canFinalizeWithoutCategory));
      if (shouldFinalize && (parsed.data.costCategoryId || canFinalizeWithoutCategory)) {
        const finalized = await finalizeExpense(context, created.id, expenseAckOptions(formData));
        if (readPendingDuplicateWarning(finalized)) return finalized;
      }
      const refreshed = await import('@/modules/expenses/application/queries').then((m) =>
        m.getExpense(context, created.id),
      );
      if (wantsApprove && refreshed.status !== 'finalized') {
        throw new DomainRuleError(
          'Expense could not be approved',
          'expenses.errors.approveFailed',
        );
      }
      if (
        parsed.data.markPaidOnCreate === true &&
        parsed.data.paymentStructure !== 'installments' &&
        refreshed.status === 'finalized'
      ) {
        const paidAt = parsed.data.paidAt
          ? businessDate(parsed.data.paidAt)
          : undefined;
        await confirmExpensePaid(context, refreshed.id, { paidAt });
      }
      return refreshed;
    });
    const pendingCreated = readPendingDuplicateWarning(expense);
    if (pendingCreated) {
      return withPreservedFormValues(formData, await duplicateWarningState(pendingCreated));
    }
    revalidatePath('/expenses');
    redirect({ href: `/expenses/${expense.id}`, locale });
  } catch (error) {
    if (error instanceof ValidationError) {
      const taxIssue = error.issues.find(
        (issue) => issue.path === 'amountIncludesTax' || issue.path === 'vatMode',
      );
      if (taxIssue) {
        const tExpenses = await getTranslations('expenses');
        return withPreservedFormValues(formData, {
          error: tExpenses('errors.inclusiveTaxRateRequired'),
          fieldErrors: { vatMode: tExpenses('errors.inclusiveTaxRateRequired') },
        });
      }
      return withPreservedFormValues(formData, { error: tErrors('validationFailed') });
    }
    return withPreservedFormValues(formData, await mapExpenseActionError(error));
  }
}

export async function updateExpenseAction(
  _prev: ExpenseActionState,
  formData: FormData,
): Promise<ExpenseActionState> {
  const tErrors = await getTranslations('errors');
  const locale = await getLocale();

  const parsed = updateExpenseSchema.safeParse({
    ...buildExpensePayload(formData),
    expenseId: formValue(formData, 'expenseId'),
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    const tExpenses = await getTranslations('expenses');
    for (const issue of parsed.error.issues) {
      const path = issue.path[0];
      if (path === 'inventoryItemId') {
        fieldErrors.inventoryItemId = tExpenses('errors.inventoryItemRequired');
      } else if (path === 'inventoryPurchaseQty') {
        fieldErrors.inventoryPurchaseQty = tExpenses('errors.inventoryQtyRequired');
      }
    }
    return withPreservedFormValues(formData, {
      error: tErrors('validationFailed'),
      ...(Object.keys(fieldErrors).length > 0 ? { fieldErrors } : {}),
    });
  }

  if (parsed.data.finalizeOnCreate === true && !canApproveWithoutCategory(parsed.data)) {
    const tExpenses = await getTranslations('expenses');
    return withPreservedFormValues(formData, {
      error: tExpenses('errors.classificationRequired'),
    });
  }

  try {
    const expense = await withOrgContext(async (context) => {
      const updated = await updateExpense(context, parsed.data);
      const wantsApprove = parsed.data.finalizeOnCreate === true;
      const canFinalizeWithoutCategory = expenseHasProjectAttribution(parsed.data);
      if (
        wantsApprove &&
        updated.status === 'draft' &&
        (parsed.data.costCategoryId || canFinalizeWithoutCategory)
      ) {
        const finalized = await finalizeExpense(context, updated.id, expenseAckOptions(formData));
        if (readPendingDuplicateWarning(finalized)) return finalized;
      }
      const refreshed = await import('@/modules/expenses/application/queries').then((m) =>
        m.getExpense(context, updated.id),
      );
      if (wantsApprove && refreshed.status !== 'finalized') {
        throw new DomainRuleError(
          'Expense could not be approved',
          'expenses.errors.approveFailed',
        );
      }
      const alreadyPaid = Boolean(refreshed.paidAt || refreshed.paidGrossAmount);
      if (
        parsed.data.markPaidOnCreate === true &&
        parsed.data.paymentStructure !== 'installments' &&
        refreshed.status === 'finalized' &&
        !alreadyPaid
      ) {
        const paidAt = parsed.data.paidAt
          ? businessDate(parsed.data.paidAt)
          : undefined;
        await confirmExpensePaid(context, refreshed.id, { paidAt });
      }
      return refreshed;
    });
    const pendingUpdated = readPendingDuplicateWarning(expense);
    if (pendingUpdated) {
      return withPreservedFormValues(formData, await duplicateWarningState(pendingUpdated));
    }
    const detailPath =
      formValue(formData, 'detailPath') === `/employee/expenses/${expense.id}`
        ? `/employee/expenses/${expense.id}`
        : `/expenses/${expense.id}`;
    const returnTo = parseSafeInternalReturnTo(formValue(formData, 'returnTo'));
    const savedParams = new URLSearchParams({ saved: '1' });
    if (returnTo) savedParams.set('returnTo', returnTo);
    revalidatePath('/expenses');
    revalidatePath('/employee/expenses');
    revalidatePath('/today');
    revalidatePath(detailPath);
    redirect({ href: `${detailPath}?${savedParams.toString()}`, locale });
  } catch (error) {
    if (error instanceof ValidationError) {
      const taxIssue = error.issues.find(
        (issue) => issue.path === 'amountIncludesTax' || issue.path === 'vatMode',
      );
      if (taxIssue) {
        const tExpenses = await getTranslations('expenses');
        return withPreservedFormValues(formData, {
          error: tExpenses('errors.inclusiveTaxRateRequired'),
          fieldErrors: { vatMode: tExpenses('errors.inclusiveTaxRateRequired') },
        });
      }
      return withPreservedFormValues(formData, { error: tErrors('validationFailed') });
    }
    return withPreservedFormValues(formData, await mapExpenseActionError(error));
  }
}

export async function finalizeExpenseAction(
  expenseId: string,
  confirmDistinctCosts = false,
  acknowledgeDuplicateVendorReference = false,
  changeAcknowledged = false,
): Promise<ExpenseActionState> {
  try {
    const finalized = await withOrgContext((context) =>
      finalizeExpense(context, expenseId, {
        confirmDistinctCosts,
        acknowledgeDuplicateVendorReference,
        changeAcknowledged,
      }),
    );
    const pending = readPendingDuplicateWarning(finalized);
    if (pending) return duplicateWarningState(pending);
    revalidatePath('/expenses');
    revalidatePath(`/expenses/${expenseId}`);
    revalidatePath(`/employee/expenses/${expenseId}`);
    return { ok: true, expenseId };
  } catch (error) {
    return mapExpenseActionError(error);
  }
}

export async function voidExpenseAction(
  expenseId: string,
  changeAcknowledged?: boolean,
): Promise<ExpenseActionState> {
  try {
    await withOrgContext((context) =>
      voidExpense(context, expenseId, {
        changeAcknowledged: changeAcknowledged === true ? true : undefined,
      }),
    );
    revalidatePath('/expenses');
    revalidatePath(`/expenses/${expenseId}`);
    return { ok: true, expenseId };
  } catch (error) {
    return mapExpenseActionError(error);
  }
}

export async function reverseExpenseAction(
  expenseId: string,
  changeAcknowledged?: boolean,
): Promise<ExpenseActionState> {
  const locale = await getLocale();

  try {
    const reversal = await withOrgContext((context) =>
      createExpenseReversal(context, expenseId, {
        changeAcknowledged: changeAcknowledged === true ? true : undefined,
      }),
    );
    revalidatePath('/expenses');
    revalidatePath(`/expenses/${expenseId}`);
    revalidatePath(`/expenses/${reversal.id}`);
    redirect({ href: `/expenses/${reversal.id}`, locale });
  } catch (error) {
    return mapExpenseActionError(error);
  }
}

/**
 * Owner correction workflow: original → reversal → corrected replacement draft.
 * Uses createExpenseAdjustment (which posts the reversing row by default).
 */
export async function correctExpenseAction(
  _prev: ExpenseActionState,
  formData: FormData,
): Promise<ExpenseActionState> {
  const tErrors = await getTranslations('errors');
  const locale = await getLocale();

  const parsed = createExpenseAdjustmentSchema.safeParse({
    ...buildExpensePayload(formData),
    adjustsExpenseId: formValue(formData, 'adjustsExpenseId'),
    reverseOriginal: formValue(formData, 'reverseOriginal') !== 'false',
    ...(formData.get('changeAcknowledged') === 'true' ? { changeAcknowledged: true as const } : {}),
  });

  if (!parsed.success) {
    return { error: tErrors('validationFailed') };
  }

  try {
    const { replacement, reversal } = await withOrgContext((context) =>
      createExpenseAdjustment(context, parsed.data),
    );
    revalidatePath('/expenses');
    revalidatePath(`/expenses/${parsed.data.adjustsExpenseId}`);
    if (reversal) revalidatePath(`/expenses/${reversal.id}`);
    revalidatePath(`/expenses/${replacement.id}`);
    redirect({ href: `/expenses/${replacement.id}`, locale });
  } catch (error) {
    return mapExpenseActionError(error);
  }
}

export async function previewSimilarExpensesAction(input: PreviewSimilarExpenseInput) {
  return withOrgContext((context) => listSimilarExpenses(context, input));
}

export async function promoteExpenseVendorAction(
  _prev: ExpenseActionState,
  formData: FormData,
): Promise<ExpenseActionState> {
  const expenseId = formValue(formData, 'expenseId') ?? '';
  const supplierName = formValue(formData, 'supplierName') ?? '';

  try {
    const result = await withOrgContext((context) =>
      promoteVendorFromTransaction(context, {
        expenseId,
        supplierName,
        linkToExisting: true,
      }),
    );
    revalidatePath('/expenses');
    revalidatePath(`/expenses/${expenseId}`);
    revalidatePath('/vendors');
    revalidatePath(`/vendors/${result.vendor.id}`);
    return { ok: true, expenseId };
  } catch (error) {
    return mapExpenseActionError(error);
  }
}
