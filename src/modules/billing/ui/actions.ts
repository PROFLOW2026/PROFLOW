'use server';

import {
  createBillingRecord,
  createBillingAdjustment,
  correctRecordedCustomerPayment,
  editFinalizedBillingRecord,
  finalizeBillingRecord,
  allocateCustomerPayment,
  listSimilarBillingRecords,
  recordCustomerPayment,
  recordPayment,
  updateBillingCollectionFollowUp,
  updateBillingRecord,
  voidBillingRecord,
  restorePayment,
  voidPayment,
} from '@/modules/billing';
import type {
  CorrectRecordedCustomerPaymentInput,
  PreviewSimilarBillingInput,
} from '@/modules/billing/validation/schemas';
import { releaseBillingRecordRetention, voidRetentionRelease } from '@/modules/retention';
import { withOrgContext } from '@/shared/auth/session';
import { AppError, ValidationError, serializeError } from '@/shared/errors';
import { billingValidationFormState } from '@/modules/billing/domain/draft-rules';
import { redirect } from '@/shared/i18n/navigation';
import type { CreateBillingRecordInput, CreatePaymentInput } from '@/modules/billing';
import { revalidatePath } from 'next/cache';
import { getLocale, getTranslations } from 'next-intl/server';

export interface BillingFormState {
  error?: string;
  fieldErrors?: Record<string, string>;
  saved?: boolean;
}

function mapError(error: unknown, fallback: string): BillingFormState {
  if (error instanceof AppError) {
    const serialized = serializeError(error);
    return { error: serialized.messageKey };
  }
  return { error: fallback };
}

export async function createBillingRecordAction(
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  const locale = await getLocale();

  const changeOrderIds = formData.getAll('changeOrderIds').map(String).filter(Boolean);
  const vatModeRaw = formData.get('vatMode');
  const vatMode =
    vatModeRaw === 'inclusive' || vatModeRaw === 'exclusive' || vatModeRaw === 'zero'
      ? vatModeRaw
      : undefined;
  const input: CreateBillingRecordInput = {
    projectId: String(formData.get('projectId') ?? ''),
    amount: String(formData.get('amount') ?? ''),
    currency: formData.get('currency') ? String(formData.get('currency')) : undefined,
    issueDate: String(formData.get('issueDate') ?? ''),
    dueDate: formData.get('dueDate') ? String(formData.get('dueDate')) : null,
    paymentTermId: formData.get('paymentTermId') ? String(formData.get('paymentTermId')) : null,
    reference: formData.get('reference') ? String(formData.get('reference')) : null,
    notes: formData.get('notes') ? String(formData.get('notes')) : null,
    retentionAmount: formData.get('retentionAmount')
      ? String(formData.get('retentionAmount'))
      : null,
    retentionPercent: formData.get('retentionPercent')
      ? String(formData.get('retentionPercent'))
      : null,
    changeOrderIds: changeOrderIds.length > 0 ? changeOrderIds : undefined,
    contractId: formData.get('contractId') ? String(formData.get('contractId')) : undefined,
    vatMode,
    finalize: formData.get('finalize') === 'true',
    changeAcknowledged:
      formData.get('changeAcknowledged') === 'true' ? (true as const) : undefined,
  };

  try {
    const created = await withOrgContext((context) => createBillingRecord(context, input));
    revalidatePath('/billing');
    if (created.projectId) revalidatePath(`/projects/${created.projectId}`);
    redirect({ href: `/billing/${created.id}`, locale });
  } catch (error) {
    if (error instanceof ValidationError) return billingValidationFormState(error);
    if (error instanceof AppError && error.messageKey === 'errors.notFound') {
      return mapError(error, tErrors('unexpected'));
    }
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }

  return {};
}

export async function updateBillingRecordAction(
  billingRecordId: string,
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  const locale = await getLocale();

  try {
    await withOrgContext((context) =>
      updateBillingRecord(context, {
        billingRecordId,
        projectId: formData.get('projectId') ? String(formData.get('projectId')) : undefined,
        amount: formData.get('amount') ? String(formData.get('amount')) : undefined,
        issueDate: formData.get('issueDate') ? String(formData.get('issueDate')) : undefined,
        dueDate: formData.get('dueDate') ? String(formData.get('dueDate')) : null,
        reference: formData.get('reference') ? String(formData.get('reference')) : null,
        notes: formData.get('notes') ? String(formData.get('notes')) : null,
        retentionAmount: formData.get('retentionAmount')
          ? String(formData.get('retentionAmount'))
          : undefined,
        retentionPercent: formData.get('retentionPercent')
          ? String(formData.get('retentionPercent'))
          : undefined,
        changeAcknowledged:
          formData.get('changeAcknowledged') === 'true' ? (true as const) : undefined,
      }),
    );
    revalidatePath(`/billing/${billingRecordId}`);
    revalidatePath('/billing');
    redirect({ href: `/billing/${billingRecordId}`, locale });
  } catch (error) {
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }

  return {};
}

export async function previewSimilarBillingRecordsAction(input: PreviewSimilarBillingInput) {
  return withOrgContext((context) => listSimilarBillingRecords(context, input));
}

export async function correctRecordedCustomerPaymentAction(
  input: CorrectRecordedCustomerPaymentInput,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  try {
    await withOrgContext((context) => correctRecordedCustomerPayment(context, input));
    revalidatePath('/billing');
    revalidatePath('/financials');
    return { saved: true };
  } catch (error) {
    if (error instanceof ValidationError) return billingValidationFormState(error);
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }
}

export async function editFinalizedBillingRecordAction(
  billingRecordId: string,
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  const tBilling = await getTranslations('billing');
  const locale = await getLocale();

  if (formData.get('changeAcknowledged') !== 'true') {
    return { error: tBilling('errors.confirmRequired') };
  }

  try {
    await withOrgContext((context) =>
      editFinalizedBillingRecord(context, {
        billingRecordId,
        issueDate: formData.get('issueDate') ? String(formData.get('issueDate')) : undefined,
        dueDate: formData.has('dueDate')
          ? formData.get('dueDate')
            ? String(formData.get('dueDate'))
            : null
          : undefined,
        reference: formData.has('reference')
          ? String(formData.get('reference') ?? '')
          : undefined,
        notes: formData.has('notes') ? String(formData.get('notes') ?? '') : undefined,
        amount: formData.get('amount') ? String(formData.get('amount')) : undefined,
        changeAcknowledged: true,
      }),
    );
    revalidatePath(`/billing/${billingRecordId}`);
    revalidatePath('/billing');
    revalidatePath('/financials');
    redirect({ href: `/billing/${billingRecordId}`, locale });
  } catch (error) {
    if (error instanceof ValidationError) return billingValidationFormState(error);
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }

  return {};
}

export async function finalizeBillingRecordAction(
  billingRecordId: string,
  changeAcknowledged?: boolean,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');

  try {
    await withOrgContext((context) =>
      finalizeBillingRecord(context, billingRecordId, changeAcknowledged),
    );
    revalidatePath(`/billing/${billingRecordId}`);
    revalidatePath('/billing');
  } catch (error) {
    if (error instanceof ValidationError) return billingValidationFormState(error);
    if (error instanceof AppError) return mapError(error, tErrors('unexpected'));
    throw error;
  }

  return {};
}

export async function voidBillingRecordAction(
  billingRecordId: string,
  options?: { readonly changeAcknowledged?: true },
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');

  try {
    await withOrgContext((context) =>
      voidBillingRecord(context, billingRecordId, {
        changeAcknowledged: options?.changeAcknowledged,
      }),
    );
    revalidatePath(`/billing/${billingRecordId}`);
    revalidatePath('/billing');
  } catch (error) {
    if (error instanceof AppError) return mapError(error, tErrors('unexpected'));
    throw error;
  }

  return {};
}

export async function createPaymentAction(
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  const locale = await getLocale();

  const mode = String(formData.get('mode') ?? 'single');

  try {
    if (mode === 'unallocated') {
      const result = await withOrgContext((context) =>
        recordCustomerPayment(context, {
          clientId: String(formData.get('clientId') ?? ''),
          amount: String(formData.get('amount') ?? ''),
          currency: String(formData.get('currency') ?? ''),
          paymentDate: String(formData.get('paymentDate') ?? ''),
          method: formData.get('method') ? String(formData.get('method')) : null,
          reference: formData.get('reference') ? String(formData.get('reference')) : null,
          notes: formData.get('notes') ? String(formData.get('notes')) : null,
          changeAcknowledged:
            formData.get('changeAcknowledged') === 'true' ? (true as const) : undefined,
          applications: [],
        }),
      );
      revalidatePath('/billing');
      revalidatePath('/', 'layout');
      redirect({
        href: `/billing/payments/${result.paymentId}/allocate`,
        locale,
      });
    }

    if (mode === 'split') {
      const billingRecordIds = formData.getAll('applicationBillingRecordId').map(String);
      const amounts = formData.getAll('applicationAmount').map(String);
      const applications = billingRecordIds
        .map((billingRecordId, index) => ({
          billingRecordId,
          amount: amounts[index]?.trim() ?? '',
        }))
        .filter((app) => app.billingRecordId && app.amount);

      const result = await withOrgContext((context) =>
        recordCustomerPayment(context, {
          clientId: String(formData.get('clientId') ?? ''),
          amount: String(formData.get('amount') ?? ''),
          currency: String(formData.get('currency') ?? ''),
          paymentDate: String(formData.get('paymentDate') ?? ''),
          method: formData.get('method') ? String(formData.get('method')) : null,
          reference: formData.get('reference') ? String(formData.get('reference')) : null,
          notes: formData.get('notes') ? String(formData.get('notes')) : null,
          changeAcknowledged:
            formData.get('changeAcknowledged') === 'true' ? (true as const) : undefined,
          applications,
        }),
      );

      revalidatePath('/billing');
      revalidatePath('/', 'layout');
      for (const record of result.billingRecords) {
        revalidatePath(`/billing/${record.id}`);
        if (record.projectId) revalidatePath(`/projects/${record.projectId}`);
      }
      const redirectId = result.billingRecords[0]?.id;
      if (redirectId) {
        redirect({ href: `/billing/${redirectId}`, locale });
      }
      redirect({ href: '/billing', locale });
    }

    const input: CreatePaymentInput = {
      billingRecordId: String(formData.get('billingRecordId') ?? ''),
      amount: String(formData.get('amount') ?? ''),
      paymentDate: String(formData.get('paymentDate') ?? ''),
      method: formData.get('method') ? String(formData.get('method')) : null,
      reference: formData.get('reference') ? String(formData.get('reference')) : null,
      notes: formData.get('notes') ? String(formData.get('notes')) : null,
      changeAcknowledged:
        formData.get('changeAcknowledged') === 'true' ? (true as const) : undefined,
    };

    const result = await withOrgContext((context) => recordPayment(context, input));
    revalidatePath(`/billing/${result.billingRecord.id}`);
    revalidatePath('/billing');
    revalidatePath('/', 'layout');
    if (result.billingRecord.projectId) {
      revalidatePath(`/projects/${result.billingRecord.projectId}`);
    }
    redirect({
      href: `/billing/${result.billingRecord.id}?paymentRecorded=1&paymentId=${result.paymentId}`,
      locale,
    });
  } catch (error) {
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }

  return {};
}

export async function allocatePaymentAction(
  paymentId: string,
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  return runAllocatePaymentAction(paymentId, '/billing', _prev, formData);
}

export async function allocateEmployeePaymentAction(
  paymentId: string,
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  return runAllocatePaymentAction(paymentId, '/employee/billing', _prev, formData);
}

async function runAllocatePaymentAction(
  paymentId: string,
  routeBase: string,
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  const locale = await getLocale();

  try {
    const billingRecordIds = formData.getAll('applicationBillingRecordId').map(String);
    const amounts = formData.getAll('applicationAmount').map(String);
    const applications = billingRecordIds
      .map((billingRecordId, index) => ({
        billingRecordId,
        amount: amounts[index]?.trim() ?? '',
      }))
      .filter((app) => app.billingRecordId && app.amount);

    const result = await withOrgContext((context) =>
      allocateCustomerPayment(context, { paymentId, applications }),
    );

    revalidatePath(routeBase);
    revalidatePath('/', 'layout');
    revalidatePath(`${routeBase}/payments/${paymentId}/allocate`);
    for (const record of result.billingRecords) {
      revalidatePath(`${routeBase}/${record.id}`);
      if (record.projectId) revalidatePath(`/projects/${record.projectId}`);
      if (routeBase.startsWith('/employee')) {
        revalidatePath(`/employee/projects/${record.projectId}`);
      }
    }

    const redirectId = result.billingRecords[0]?.id;
    if (redirectId) {
      redirect({ href: `${routeBase}/${redirectId}`, locale });
    }
    redirect({ href: routeBase, locale });
  } catch (error) {
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }

  return {};
}

export async function restorePaymentAction(
  paymentId: string,
  billingRecordId: string,
  changeAcknowledged?: boolean,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');

  try {
    const result = await withOrgContext((context) =>
      restorePayment(context, paymentId, {
        changeAcknowledged: changeAcknowledged === true ? true : undefined,
      }),
    );
    revalidatePath('/billing');
    revalidatePath('/', 'layout');
    const ids = new Set<string>([
      billingRecordId,
      ...result.billingRecords.map((record) => record.id),
    ]);
    for (const id of ids) {
      revalidatePath(`/billing/${id}`);
    }
    for (const record of result.billingRecords) {
      if (record.projectId) revalidatePath(`/projects/${record.projectId}`);
    }
  } catch (error) {
    if (error instanceof AppError) return mapError(error, tErrors('unexpected'));
    throw error;
  }

  return {};
}

export async function voidPaymentAction(
  paymentId: string,
  billingRecordId: string,
  changeAcknowledged?: boolean,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');

  try {
    const result = await withOrgContext((context) =>
      voidPayment(context, paymentId, {
        changeAcknowledged: changeAcknowledged === true ? true : undefined,
      }),
    );
    revalidatePath('/billing');
    const ids = new Set<string>([
      billingRecordId,
      ...result.billingRecords.map((record) => record.id),
    ]);
    for (const id of ids) {
      revalidatePath(`/billing/${id}`);
    }
    for (const record of result.billingRecords) {
      if (record.projectId) revalidatePath(`/projects/${record.projectId}`);
    }
  } catch (error) {
    if (error instanceof AppError) return mapError(error, tErrors('unexpected'));
    throw error;
  }

  return {};
}

export async function createAdjustmentAction(
  billingRecordId: string,
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  const locale = await getLocale();

  try {
    const created = await withOrgContext((context) =>
      createBillingAdjustment(context, {
        billingRecordId,
        amount: String(formData.get('amount') ?? ''),
        issueDate: String(formData.get('issueDate') ?? ''),
        notes: formData.get('notes') ? String(formData.get('notes')) : null,
        changeAcknowledged:
          formData.get('changeAcknowledged') === 'true' ? (true as const) : undefined,
      }),
    );
    revalidatePath('/billing');
    redirect({ href: `/billing/${created.id}`, locale });
  } catch (error) {
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }

  return {};
}

export async function updateBillingRetentionAction(
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  const billingRecordId = String(formData.get('sourceId') ?? '');

  try {
    await withOrgContext((context) =>
      updateBillingRecord(context, {
        billingRecordId,
        retentionAmount: formData.get('retentionAmount')
          ? String(formData.get('retentionAmount'))
          : null,
        retentionPercent: formData.get('retentionPercent')
          ? String(formData.get('retentionPercent'))
          : null,
      }),
    );
    revalidatePath(`/billing/${billingRecordId}`);
    revalidatePath('/billing');
    return {};
  } catch (error) {
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }
}

export async function releaseBillingRetentionAction(
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  const billingRecordId = String(formData.get('sourceId') ?? '');

  try {
    await withOrgContext((context) =>
      releaseBillingRecordRetention(context, {
        sourceId: billingRecordId,
        amount: String(formData.get('amount') ?? ''),
        releasedOn: String(formData.get('releasedOn') ?? ''),
        notes: formData.get('notes') ? String(formData.get('notes')) : null,
      }),
    );
    revalidatePath(`/billing/${billingRecordId}`);
    revalidatePath('/billing');
    return {};
  } catch (error) {
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }
}

export async function voidBillingRetentionReleaseAction(
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  const billingRecordId = String(formData.get('sourceId') ?? '');

  try {
    await withOrgContext((context) =>
      voidRetentionRelease(context, {
        releaseId: String(formData.get('releaseId') ?? ''),
        sourceId: billingRecordId,
        voidReason: formData.get('voidReason') ? String(formData.get('voidReason')) : null,
        changeAcknowledged: formData.get('changeAcknowledged') === 'true' ? true : undefined,
      }),
    );
    revalidatePath(`/billing/${billingRecordId}`);
    revalidatePath('/billing');
    return {};
  } catch (error) {
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }
}

export async function updateCollectionFollowUpAction(
  billingRecordId: string,
  _prev: BillingFormState,
  formData: FormData,
): Promise<BillingFormState> {
  const tErrors = await getTranslations('errors');
  const blank = (key: string) => {
    const value = formData.get(key);
    if (value == null) return null;
    const text = String(value).trim();
    return text.length === 0 ? null : text;
  };

  try {
    await withOrgContext((context) =>
      updateBillingCollectionFollowUp(context, {
        billingRecordId,
        collectionContactedAt: blank('collectionContactedAt'),
        collectionNextFollowUpAt: blank('collectionNextFollowUpAt'),
        collectionPromiseToPayDate: blank('collectionPromiseToPayDate'),
        collectionNote: blank('collectionNote'),
      }),
    );
    revalidatePath(`/billing/${billingRecordId}`);
    revalidatePath(`/employee/billing/${billingRecordId}`);
    revalidatePath('/billing');
    revalidatePath('/employee/billing');
    return { saved: true };
  } catch (error) {
    if (error instanceof ValidationError) {
      const fieldErrors: Record<string, string> = {};
      for (const issue of error.issues) {
        if (issue.path) fieldErrors[issue.path] = issue.message;
      }
      return {
        error: error.messageKey,
        fieldErrors: Object.keys(fieldErrors).length > 0 ? fieldErrors : undefined,
      };
    }
    if (error instanceof AppError) return mapError(error, tErrors('validationFailed'));
    throw error;
  }
}
