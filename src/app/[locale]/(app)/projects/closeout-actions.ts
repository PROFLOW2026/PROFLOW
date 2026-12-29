'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import {
  closeProject,
  correctCloseoutDates,
  financiallyCloseProject,
  markCloseoutReady,
  recordProjectHandover,
  reopenProject,
  startCloseout,
} from '@/modules/closeout';
import { withOrgContext } from '@/shared/auth/session';
import { mapServerActionError } from '@/shared/errors';

export interface CloseoutFormState {
  error?: string;
  fieldErrors?: Record<string, string>;
  success?: boolean;
}

function formValue(formData: FormData, key: string): string | undefined {
  const value = formData.get(key);
  if (value == null) return undefined;
  const text = String(value).trim();
  return text === '' ? undefined : text;
}

function requiredFormValue(formData: FormData, key: string): string {
  return formValue(formData, key) ?? '';
}

async function mapError(error: unknown): Promise<CloseoutFormState> {
  const tErrors = await getTranslations('errors');
  const tValidation = await getTranslations('validation');
  const t = await getTranslations('closeout');
  return mapServerActionError(error, {
    tErrors: (key) => tErrors(key as 'unexpected'),
    tValidation: (key) => tValidation(key as 'invalidDate'),
    namespaces: {
      closeout: (key) => t(key as 'errors.notCloseable'),
    },
  });
}

function revalidateCloseout(projectId: string) {
  revalidatePath(`/projects/${projectId}`);
  revalidatePath(`/employee/projects/${projectId}`);
  revalidatePath(`/employee/projects/${projectId}/closeout`);
  revalidatePath('/projects');
}

export async function startCloseoutAction(
  _prev: CloseoutFormState,
  formData: FormData,
): Promise<CloseoutFormState> {
  const projectId = requiredFormValue(formData, 'projectId');
  try {
    await withOrgContext((context) => startCloseout(context, { projectId }));
    revalidateCloseout(projectId);
    return { success: true };
  } catch (error) {
    return mapError(error);
  }
}

export async function markCloseoutReadyAction(
  _prev: CloseoutFormState,
  formData: FormData,
): Promise<CloseoutFormState> {
  const projectId = requiredFormValue(formData, 'projectId');
  try {
    await withOrgContext((context) => markCloseoutReady(context, { projectId }));
    revalidateCloseout(projectId);
    return { success: true };
  } catch (error) {
    return mapError(error);
  }
}

export async function closeProjectAction(
  _prev: CloseoutFormState,
  formData: FormData,
): Promise<CloseoutFormState> {
  const projectId = requiredFormValue(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      closeProject(context, {
        projectId,
        reason: requiredFormValue(formData, 'reason'),
        executionEndDate: requiredFormValue(formData, 'executionEndDate'),
        handoverDate: formValue(formData, 'handoverDate'),
        notes: formValue(formData, 'notes'),
      }),
    );
    revalidateCloseout(projectId);
    return { success: true };
  } catch (error) {
    return mapError(error);
  }
}

export async function reopenProjectAction(
  _prev: CloseoutFormState,
  formData: FormData,
): Promise<CloseoutFormState> {
  const projectId = requiredFormValue(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      reopenProject(context, {
        projectId,
        reason: requiredFormValue(formData, 'reason'),
        reopenDate: requiredFormValue(formData, 'reopenDate'),
      }),
    );
    revalidateCloseout(projectId);
    return { success: true };
  } catch (error) {
    return mapError(error);
  }
}

export async function recordHandoverAction(
  _prev: CloseoutFormState,
  formData: FormData,
): Promise<CloseoutFormState> {
  const projectId = requiredFormValue(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      recordProjectHandover(context, {
        projectId,
        handoverDate: requiredFormValue(formData, 'handoverDate'),
      }),
    );
    revalidateCloseout(projectId);
    return { success: true };
  } catch (error) {
    return mapError(error);
  }
}

export async function financialCloseAction(
  _prev: CloseoutFormState,
  formData: FormData,
): Promise<CloseoutFormState> {
  const projectId = requiredFormValue(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      financiallyCloseProject(context, {
        projectId,
        closedOn: requiredFormValue(formData, 'closedOn'),
        notes: formValue(formData, 'notes'),
        confirmReplace: formValue(formData, 'confirmReplace') === 'on',
      }),
    );
    revalidateCloseout(projectId);
    return { success: true };
  } catch (error) {
    return mapError(error);
  }
}

export async function correctCloseoutDatesAction(
  _prev: CloseoutFormState,
  formData: FormData,
): Promise<CloseoutFormState> {
  const projectId = requiredFormValue(formData, 'projectId');
  try {
    await withOrgContext((context) =>
      correctCloseoutDates(context, {
        projectId,
        executionEndDate: formValue(formData, 'executionEndDate'),
        handoverDate: formValue(formData, 'handoverDate'),
        notes: formValue(formData, 'notes'),
      }),
    );
    revalidateCloseout(projectId);
    return { success: true };
  } catch (error) {
    return mapError(error);
  }
}