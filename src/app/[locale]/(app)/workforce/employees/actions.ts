'use server';

import { revalidatePath } from 'next/cache';
import { getLocale, getTranslations } from 'next-intl/server';
import {
  applyMonthlyEmployerCostAllocation,
  archiveEmployee,
  correctMonthlyEmployerCostActual,
  updateAppliedEmployerMonthCostNotes,
  createEmployee,
  createEmployeeSchema,
  createRateVersion,
  createRateVersionSchema,
  loadMonthlyEmployerCostReview,
  restoreEmployee,
  returnMonthlyEmployerCostToEstimate,
  saveMonthlyEmployerCostDraft,
  updateEmployee,
  updateEmployeeSchema,
  type MonthlyEmployerCostReview,
} from '@/modules/workforce';
import { withOrgContext } from '@/shared/auth/session';
import { inferMessageKey, translateMessageKey } from '@/shared/errors';
import { redirect } from '@/shared/i18n/navigation';
import {
  isRedirectError,
  mapWorkforceActionError,
} from '@/modules/workforce/application/map-workforce-action-error';

export interface WorkforceFormState {
  error?: string;
  ok?: boolean;
  message?: string;
}

async function mapEmployeeActionError(error: unknown, fallback: string): Promise<WorkforceFormState> {
  if (isRedirectError(error)) throw error;
  return mapWorkforceActionError(error, fallback);
}

export async function createEmployeeAction(
  _prevState: WorkforceFormState,
  formData: FormData,
): Promise<WorkforceFormState> {
  const tErrors = await getTranslations('errors');
  const locale = await getLocale();

  const parsed = createEmployeeSchema.safeParse({
    name: formData.get('name'),
    rateUnit: formData.get('rateUnit') || 'monthly',
    baseRate: formData.get('baseRate'),
    currency: formData.get('currency') || undefined,
    burdenPercent: formData.get('burdenPercent') || null,
    hireDate: formData.get('hireDate') || null,
    endDate: formData.get('endDate') || null,
    validFrom: formData.get('validFrom') || undefined,
    jobTitle: formData.get('jobTitle') || null,
    email: formData.get('email') || null,
    phone: formData.get('phone') || null,
    notes: formData.get('notes') || null,
    employeeNumber: formData.get('employeeNumber') || null,
    userId: formData.get('userId') || null,
    standardHoursPerDay: formData.get('standardHoursPerDay') || null,
    workingDaysPerMonth: formData.get('workingDaysPerMonth') || null,
    compensationClass: formData.get('compensationClass') || undefined,
    defaultLaborAllocationIntent: formData.get('defaultLaborAllocationIntent') || undefined,
  });

  if (!parsed.success) {
    return { error: tErrors('validationFailed') };
  }

  try {
    const employee = await withOrgContext((context) => createEmployee(context, parsed.data));
    revalidatePath('/workforce', 'layout');
    redirect({ href: `/workforce/employees/${employee.id}`, locale });
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }

  return {};
}

async function zodValidationMessage(
  issue: { readonly path: readonly PropertyKey[]; readonly message: string } | undefined,
  fallback: string,
): Promise<string> {
  if (!issue) return fallback;
  const tErrors = await getTranslations('errors');
  const tValidation = await getTranslations('validation');
  const resolvedKey = inferMessageKey(issue.message);
  if (resolvedKey) {
    const translated = translateMessageKey(resolvedKey, {
      tErrors: (key) => tErrors(key as 'validationFailed'),
      tValidation: (key) => tValidation(key as 'invalidDate'),
    });
    if (translated) return translated;
  }
  return fallback;
}

export async function updateEmployeeAction(
  _prevState: WorkforceFormState,
  formData: FormData,
): Promise<WorkforceFormState> {
  const tErrors = await getTranslations('errors');
  const employeeId = String(formData.get('employeeId') ?? '');

  const parsed = updateEmployeeSchema.safeParse({
    name: formData.get('name') || undefined,
    status: formData.get('status') || undefined,
    jobTitle: formData.get('jobTitle') || null,
    email: formData.get('email') || null,
    phone: formData.get('phone') || null,
    notes: formData.get('notes') || null,
    employeeNumber: formData.get('employeeNumber') || null,
    hireDate: formData.has('hireDate')
      ? formData.get('hireDate') || null
      : undefined,
    endDate: formData.has('endDate') ? formData.get('endDate') || null : undefined,
    standardHoursPerDay: formData.get('standardHoursPerDay') || null,
    userId: formData.has('userId') ? formData.get('userId') || null : undefined,
    compensationClass: formData.get('compensationClass') || undefined,
    defaultLaborAllocationIntent: formData.get('defaultLaborAllocationIntent') || undefined,
  });

  if (!parsed.success) {
    return {
      error: await zodValidationMessage(parsed.error.issues[0], tErrors('validationFailed')),
    };
  }

  try {
    await withOrgContext((context) => updateEmployee(context, employeeId, parsed.data));
    revalidatePath(`/workforce/employees/${employeeId}`);
    revalidatePath('/workforce/employees');
    revalidatePath('/workforce', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export async function archiveEmployeeAction(employeeId: string): Promise<WorkforceFormState> {
  const tErrors = await getTranslations('errors');

  try {
    await withOrgContext((context) => archiveEmployee(context, employeeId));
    revalidatePath(`/workforce/employees/${employeeId}`);
    revalidatePath('/workforce', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export async function restoreEmployeeAction(employeeId: string): Promise<WorkforceFormState> {
  const tErrors = await getTranslations('errors');

  try {
    await withOrgContext((context) => restoreEmployee(context, employeeId));
    revalidatePath(`/workforce/employees/${employeeId}`);
    revalidatePath('/workforce', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export async function createRateVersionAction(
  _prevState: WorkforceFormState,
  formData: FormData,
): Promise<WorkforceFormState> {
  const tErrors = await getTranslations('errors');

  const parsed = createRateVersionSchema.safeParse({
    employeeId: formData.get('employeeId'),
    validFrom: formData.get('validFrom'),
    baseRate: formData.get('baseRate'),
    rateUnit: formData.get('rateUnit'),
    currency: formData.get('currency') || undefined,
    burdenPercent: formData.get('burdenPercent') || null,
    workingDaysPerMonth: formData.get('workingDaysPerMonth') || null,
    notes: formData.get('notes') || null,
  });

  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      error: issue
        ? await zodValidationMessage(issue, tErrors('validationFailed'))
        : tErrors('validationFailed'),
    };
  }

  try {
    await withOrgContext((context) => createRateVersion(context, parsed.data));
    revalidatePath(`/workforce/employees/${parsed.data.employeeId}`);
    revalidatePath('/workforce/employees');
    revalidatePath('/workforce', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export async function saveOrgWorkFrameworkAction(
  _prevState: WorkforceFormState,
  formData: FormData,
): Promise<WorkforceFormState> {
  const tErrors = await getTranslations('errors');
  const t = await getTranslations('workforce');

  const standardHoursPerDay = String(formData.get('standardHoursPerDay') ?? '').trim();
  const workingDaysPerMonth = String(formData.get('workingDaysPerMonth') ?? '').trim();
  const workWeekdaysRaw = formData
    .getAll('workWeekdays')
    .flatMap((value) => (typeof value === 'string' ? value.split(',') : []))
    .map((value) => Number(value.trim()))
    .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6);
  const workWeekdays =
    workWeekdaysRaw.length > 0 ? [...new Set(workWeekdaysRaw)].sort((a, b) => a - b) : null;
  const standardWorkStartTime = String(formData.get('standardWorkStartTime') ?? '').trim();
  const standardWorkEndTime = String(formData.get('standardWorkEndTime') ?? '').trim();
  const attendanceProjectTimeRaw = String(
    formData.get('attendanceProjectTimeApproval') ?? 'draft',
  ).trim();
  const attendanceProjectTimeApproval =
    attendanceProjectTimeRaw === 'auto_approve' ? 'auto_approve' : 'draft';

  if (!standardHoursPerDay) {
    return { error: t('workFramework.validationRequired') };
  }

  try {
    const { saveOrgWorkFrameworkHours } = await import('@/modules/tenancy');
    await withOrgContext((context) =>
      saveOrgWorkFrameworkHours(context, {
        standardHoursPerDay,
        workingDaysPerMonth: workingDaysPerMonth || null,
        workWeekdays,
        standardWorkStartTime,
        standardWorkEndTime,
        attendanceProjectTimeApproval,
      }),
    );
    revalidatePath('/workforce', 'layout');
    revalidatePath('/workforce/employees', 'layout');
    revalidatePath('/workforce/time', 'layout');
    revalidatePath('/projects', 'layout');
    revalidatePath('/', 'layout');
    revalidatePath('/settings/catalog');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

/**
 * Explicit Owner/admin bootstrap for EXISTING open-period workforce costing.
 * Not a GET. Not a fake salary edit. Idempotent. Skips closed months.
 */
export async function bootstrapWorkforceCostingAction(
  _prevState: WorkforceFormState,
  _formData: FormData,
): Promise<WorkforceFormState> {
  const tErrors = await getTranslations('errors');
  const t = await getTranslations('workforce');

  try {
    const { bootstrapOpenPeriodWorkforceCosting } = await import('@/modules/workforce');
    const result = await withOrgContext((context) =>
      bootstrapOpenPeriodWorkforceCosting(context),
    );
    revalidatePath('/workforce', 'layout');
    revalidatePath('/workforce/employees', 'layout');
    revalidatePath('/workforce/time', 'layout');
    revalidatePath('/projects', 'layout');
    revalidatePath('/', 'layout');
    return {
      ok: true,
      message: t('workFramework.bootstrapDone', {
        monthly: result.monthlyApplied,
        closed: result.monthlySkippedClosed,
        daily: result.dailyUpdated,
        snapshots: result.snapshotReconcile.updated,
      }),
    };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export interface MonthlyEmployerCostActionState {
  error?: string;
  ok?: boolean;
}

export async function loadMonthlyEmployerCostReviewAction(input: {
  employeeId: string;
  yearMonth: string;
}): Promise<{ error?: string; review?: MonthlyEmployerCostReview }> {
  const tErrors = await getTranslations('errors');

  try {
    const review = await withOrgContext((context) =>
      loadMonthlyEmployerCostReview(context, {
        employeeId: input.employeeId,
        yearMonth: input.yearMonth,
      }),
    );
    return { review };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

function parseAllocationLinesJson(raw: FormDataEntryValue | null) {
  if (!raw || typeof raw !== 'string' || raw.trim() === '') return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return undefined;
    return parsed.map((line) => {
      const row = line as Record<string, unknown>;
      return {
        projectId: String(row.projectId ?? ''),
        hours: row.hours != null ? String(row.hours) : null,
        days: row.days != null ? String(row.days) : null,
        percent: row.percent != null ? String(row.percent) : null,
        amount: row.amount != null ? String(row.amount) : null,
        notes: row.notes != null ? String(row.notes) : null,
      };
    });
  } catch {
    return undefined;
  }
}

export async function saveMonthlyEmployerCostDraftAction(input: {
  employeeId: string;
  yearMonth: string;
  estimatedAmount?: string;
  actualAmount?: string;
  method?: string;
  allocationLinesJson?: string;
  companyOnlyAmount?: string;
  remainderAllocationIntent?: 'auto_pool' | 'company_only';
}): Promise<MonthlyEmployerCostActionState> {
  const tErrors = await getTranslations('errors');

  try {
    await withOrgContext((context) =>
      saveMonthlyEmployerCostDraft(context, {
        employeeId: input.employeeId,
        yearMonth: input.yearMonth,
        estimatedAmount: input.estimatedAmount ?? null,
        actualAmount: input.actualAmount ?? null,
        method: input.method as
          | 'hours'
          | 'days'
          | 'percent'
          | 'fixed_amount'
          | undefined,
        allocationLines: parseAllocationLinesJson(input.allocationLinesJson ?? null),
        companyOnlyAmount: input.companyOnlyAmount ?? null,
        remainderAllocationIntent: input.remainderAllocationIntent,
      }),
    );
    revalidatePath(`/workforce/employees/${input.employeeId}`);
    revalidatePath('/workforce', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export async function applyMonthlyEmployerCostAllocationAction(input: {
  employeeId: string;
  yearMonth: string;
  runId?: string;
  changeAcknowledged?: true;
}): Promise<MonthlyEmployerCostActionState> {
  const tErrors = await getTranslations('errors');

  try {
    await withOrgContext((context) =>
      applyMonthlyEmployerCostAllocation(context, {
        employeeId: input.employeeId,
        yearMonth: input.yearMonth,
        runId: input.runId,
        ...(input.changeAcknowledged === true ? { changeAcknowledged: true as const } : {}),
      }),
    );
    revalidatePath(`/workforce/employees/${input.employeeId}`);
    revalidatePath('/workforce', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export async function updateAppliedEmployerMonthCostNotesAction(input: {
  employeeId: string;
  yearMonth: string;
  notes: string | null;
  changeAcknowledged: true;
}): Promise<MonthlyEmployerCostActionState> {
  const tErrors = await getTranslations('errors');
  if (input.changeAcknowledged !== true) {
    return { error: tErrors('confirmRequired') };
  }
  try {
    await withOrgContext((context) =>
      updateAppliedEmployerMonthCostNotes(context, {
        employeeId: input.employeeId,
        yearMonth: input.yearMonth,
        notes: input.notes,
        changeAcknowledged: true,
      }),
    );
    revalidatePath(`/workforce/employees/${input.employeeId}`);
    revalidatePath('/workforce', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export async function correctMonthlyEmployerCostActualAction(input: {
  employeeId: string;
  yearMonth: string;
  estimatedAmount?: string;
  actualAmount?: string | null;
  correctionNote?: string | null;
  syncPaidAmount?: boolean;
  changeAcknowledged?: true;
}): Promise<MonthlyEmployerCostActionState> {
  const tErrors = await getTranslations('errors');

  try {
    await withOrgContext((context) =>
      correctMonthlyEmployerCostActual(context, {
        employeeId: input.employeeId,
        yearMonth: input.yearMonth,
        estimatedAmount: input.estimatedAmount ?? null,
        actualAmount: input.actualAmount ?? null,
        correctionNote: input.correctionNote ?? null,
        syncPaidAmount: input.syncPaidAmount === true,
        changeAcknowledged: input.changeAcknowledged,
      }),
    );
    revalidatePath(`/workforce/employees/${input.employeeId}`);
    revalidatePath('/workforce', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export async function returnMonthlyEmployerCostToEstimateAction(input: {
  employeeId: string;
  yearMonth: string;
  note?: string | null;
}): Promise<MonthlyEmployerCostActionState> {
  const tErrors = await getTranslations('errors');

  try {
    await withOrgContext((context) =>
      returnMonthlyEmployerCostToEstimate(context, {
        employeeId: input.employeeId,
        yearMonth: input.yearMonth,
        note: input.note ?? null,
      }),
    );
    revalidatePath(`/workforce/employees/${input.employeeId}`);
    revalidatePath('/workforce', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export async function reviseConfirmedPayrollRetroactiveAction(input: {
  readonly employeeId: string;
  readonly yearMonth: string;
  readonly paidAt?: string;
  readonly paidAmount?: string;
  readonly evidenceNote: string;
  readonly changeAcknowledged: true;
}): Promise<WorkforceFormState> {
  const tErrors = await getTranslations('errors');

  if (input.changeAcknowledged !== true) {
    return { error: tErrors('validationFailed') };
  }
  if (!input.paidAt && !input.paidAmount) {
    return { error: tErrors('validationFailed') };
  }

  try {
    await withOrgContext(async (context) => {
      const { businessDate } = await import('@/shared/dates');
      const { reviseConfirmedPayrollAmount, reviseConfirmedPayrollPaidAt } = await import(
        '@/modules/workforce/application/payroll-payments'
      );

      if (input.paidAt) {
        await reviseConfirmedPayrollPaidAt(context, {
          employeeId: input.employeeId,
          yearMonth: input.yearMonth,
          paidAt: businessDate(input.paidAt),
          evidenceNote: input.evidenceNote,
          changeAcknowledged: true,
        });
      }
      if (input.paidAmount) {
        await reviseConfirmedPayrollAmount(context, {
          employeeId: input.employeeId,
          yearMonth: input.yearMonth,
          paidAmount: input.paidAmount,
          evidenceNote: input.evidenceNote,
          changeAcknowledged: true,
        });
      }
    });
    revalidatePath(`/workforce/employees/${input.employeeId}`);
    revalidatePath('/today');
    revalidatePath('/notifications');
    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}

export async function confirmPayrollPaymentAction(input: {
  readonly employeeId: string;
  readonly paymentId: string;
  readonly paidAt: string;
}): Promise<WorkforceFormState> {
  const tErrors = await getTranslations('errors');

  try {
    await withOrgContext(async (context) => {
      const { confirmPayrollPaid } = await import(
        '@/modules/workforce/application/payroll-payments'
      );
      const { businessDate } = await import('@/shared/dates');
      await confirmPayrollPaid(context, input.paymentId, {
        paidAt: businessDate(input.paidAt),
      });
    });
    revalidatePath(`/workforce/employees/${input.employeeId}`);
    revalidatePath('/today');
    revalidatePath('/notifications');
    revalidatePath('/', 'layout');
    return { ok: true };
  } catch (error) {
    return mapEmployeeActionError(error, tErrors('unexpected'));
  }
}
