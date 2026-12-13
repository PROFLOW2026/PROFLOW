'use server';

import { getLocale, getTranslations } from 'next-intl/server';
import { revalidatePath } from 'next/cache';
import { redirect } from '@/shared/i18n/navigation';
import { withOrgContext } from '@/shared/auth/session';
import { businessDate } from '@/shared/dates';
import { isNextRedirectError, mapServerActionError } from '@/shared/errors/map-server-action-error';
import {
  adjustPrivateWorkValue,
  billPrivateWork,
  collectPrivateWork,
  recordPrivateReceipt,
  createPrivateWork,
  creditPrivateWork,
  linkPrivateWorkCost,
  linkPrivateWorkLabor,
  unlinkPrivateWorkCost,
  unlinkPrivateWorkLabor,
  setPrivateWorkStatus,
  updatePrivateWorkDetails,
} from '../application/service';
import type { PrivateWorkStatus } from '../domain/money';

export interface PrivateWorkFormState {
  readonly error?: string;
}

function text(formData: FormData, key: string): string {
  return String(formData.get(key) ?? '').trim();
}

function postedVatMode(formData: FormData): 'exclusive' | 'inclusive' | 'zero' | undefined {
  const value = text(formData, 'vatMode');
  if (value === 'inclusive' || value === 'exclusive' || value === 'zero') return value;
  return undefined;
}

async function fail(error: unknown): Promise<PrivateWorkFormState> {
  if (isNextRedirectError(error)) throw error;
  const tErrors = await getTranslations('errors');
  const tPrivate = await getTranslations('projects.privateWorks');
  const mapped = mapServerActionError(error, {
    tErrors,
    namespaces: { privateWorks: tPrivate },
    rethrowUnknown: false,
  });
  return { error: mapped.error };
}

function refresh(projectId: string) {
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/employee/projects/${projectId}/financials`);
}

export async function createPrivateWorkAction(
  _prev: PrivateWorkFormState,
  formData: FormData,
): Promise<PrivateWorkFormState> {
  const projectId = text(formData, 'projectId');
  const vatModeRaw = text(formData, 'vatMode');
  const vatMode = vatModeRaw === 'inclusive' || vatModeRaw === 'zero' ? vatModeRaw : 'exclusive';
  try {
    const id = await withOrgContext((context) =>
      createPrivateWork(context, {
        projectId,
        label: text(formData, 'label'),
        amount: text(formData, 'amount'),
        vatMode,
        changeAcknowledged: formData.get('changeAcknowledged') === 'yes',
        operationKey: text(formData, 'operationKey'),
      }),
    );
    refresh(projectId);
    const locale = await getLocale();
    const returnTo = text(formData, 'returnTo') || `/projects/${projectId}?tab=privateWorks`;
    const joiner = returnTo.includes('?') ? '&' : '?';
    redirect({ href: `${returnTo}${joiner}privateWork=${id}`, locale });
  } catch (error) {
    return fail(error);
  }
}

export async function billPrivateWorkAction(
  _prev: PrivateWorkFormState,
  formData: FormData,
): Promise<PrivateWorkFormState> {
  const projectId = text(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      billPrivateWork(context, {
        workId: text(formData, 'workId'),
        amount: text(formData, 'amount'),
        issueDate: businessDate(text(formData, 'issueDate')),
        operationKey: text(formData, 'operationKey'),
        vatMode: postedVatMode(formData),
      }),
    );
    refresh(projectId);
    return {};
  } catch (error) {
    return fail(error);
  }
}

export async function collectPrivateWorkAction(
  _prev: PrivateWorkFormState,
  formData: FormData,
): Promise<PrivateWorkFormState> {
  const projectId = text(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      collectPrivateWork(context, {
        billingRecordId: text(formData, 'billingRecordId'),
        amount: text(formData, 'amount'),
        paymentDate: businessDate(text(formData, 'paymentDate')),
        operationKey: text(formData, 'operationKey'),
      }),
    );
    refresh(projectId);
    return {};
  } catch (error) {
    return fail(error);
  }
}

export async function recordPrivateReceiptAction(
  _prev: PrivateWorkFormState,
  formData: FormData,
): Promise<PrivateWorkFormState> {
  const projectId = text(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      recordPrivateReceipt(context, {
        workId: text(formData, 'workId'),
        amount: text(formData, 'amount'),
        paymentDate: businessDate(text(formData, 'paymentDate')),
        operationKey: text(formData, 'operationKey'),
        vatMode: postedVatMode(formData),
      }),
    );
    refresh(projectId);
    return {};
  } catch (error) {
    return fail(error);
  }
}

export async function creditPrivateWorkAction(
  _prev: PrivateWorkFormState,
  formData: FormData,
): Promise<PrivateWorkFormState> {
  const projectId = text(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      creditPrivateWork(context, {
        billingRecordId: text(formData, 'billingRecordId'),
        amount: text(formData, 'amount'),
        issueDate: businessDate(text(formData, 'issueDate')),
        notes: text(formData, 'notes') || null,
        operationKey: text(formData, 'operationKey'),
      }),
    );
    refresh(projectId);
    return {};
  } catch (error) {
    return fail(error);
  }
}

export async function adjustPrivateWorkAction(
  _prev: PrivateWorkFormState,
  formData: FormData,
): Promise<PrivateWorkFormState> {
  const projectId = text(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      adjustPrivateWorkValue(context, {
        workId: text(formData, 'workId'),
        amountNet: text(formData, 'amountNet'),
        reason: text(formData, 'reason'),
        effectiveDate: businessDate(text(formData, 'effectiveDate')),
        changeAcknowledged: formData.get('changeAcknowledged') === 'yes',
        operationKey: text(formData, 'operationKey'),
      }),
    );
    refresh(projectId);
    return {};
  } catch (error) {
    return fail(error);
  }
}

export async function statusPrivateWorkAction(
  _prev: PrivateWorkFormState,
  formData: FormData,
): Promise<PrivateWorkFormState> {
  const projectId = text(formData, 'projectId');
  const status = text(formData, 'status') as PrivateWorkStatus;
  try {
    await withOrgContext((context) =>
      setPrivateWorkStatus(context, {
        workId: text(formData, 'workId'),
        status,
        confirmFinancialImpact: formData.get('confirm') === 'yes',
      }),
    );
    refresh(projectId);
    return {};
  } catch (error) {
    return fail(error);
  }
}

export async function detailsPrivateWorkAction(
  _prev: PrivateWorkFormState,
  formData: FormData,
): Promise<PrivateWorkFormState> {
  const projectId = text(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      updatePrivateWorkDetails(context, {
        workId: text(formData, 'workId'),
        phone: text(formData, 'phone') || null,
        email: text(formData, 'email') || null,
        notes: text(formData, 'notes') || null,
      }),
    );
    refresh(projectId);
    return {};
  } catch (error) {
    return fail(error);
  }
}

export async function linkLaborAction(
  _prev: PrivateWorkFormState,
  formData: FormData,
): Promise<PrivateWorkFormState> {
  const projectId = text(formData, 'projectId');
  const links = formData
    .getAll('timeEntryId')
    .map(String)
    .filter(Boolean)
    .map((timeEntryId) => ({
      timeEntryId,
      hours: text(formData, `hours_${timeEntryId}`),
    }))
    .filter((link) => link.hours !== '');
  try {
    await withOrgContext((context) =>
      linkPrivateWorkLabor(context, { workId: text(formData, 'workId'), links }),
    );
    refresh(projectId);
    return {};
  } catch (error) {
    return fail(error);
  }
}

export async function unlinkLaborAction(formData: FormData): Promise<void> {
  const projectId = text(formData, 'projectId');
  await withOrgContext((context) => unlinkPrivateWorkLabor(context, text(formData, 'linkId')));
  refresh(projectId);
}

export async function unlinkCostAction(formData: FormData): Promise<void> {
  const projectId = text(formData, 'projectId');
  await withOrgContext((context) => unlinkPrivateWorkCost(context, text(formData, 'linkId')));
  refresh(projectId);
}

export async function linkCostAction(
  _prev: PrivateWorkFormState,
  formData: FormData,
): Promise<PrivateWorkFormState> {
  const projectId = text(formData, 'projectId');
  const raw = text(formData, 'source');
  const split = raw.indexOf(':');
  const sourceKind = raw.slice(0, split) === 'ap_bill' ? 'ap_bill' : 'expense';
  try {
    await withOrgContext((context) =>
      linkPrivateWorkCost(context, {
        workId: text(formData, 'workId'),
        sourceKind,
        sourceId: raw.slice(split + 1),
        amountNet: text(formData, 'amountNet'),
      }),
    );
    refresh(projectId);
    return {};
  } catch (error) {
    return fail(error);
  }
}
