/**
 * Automatic monthly employer-cost allocation for MONTHLY employees only.
 *
 * Open month: recognize accrued working-day cost
 * (P / calendarEligibleWorkdays × accruedDays), attribute day-by-day via approved hours.
 * Denominator = configured work weekdays in the calendar month (with rate coverage);
 * optional workingDaysPerMonth is fallback only when the calendar count is 0.
 * Never apply the full month early. Past / completed calendar months: full pool.
 * HOURLY / DAILY paths are untouched.
 */

import { DomainRuleError, NotFoundError } from '@/shared/errors';
import { fromNumericString, money, moneyEquals, toNumericString } from '@/shared/money';
import { withTransaction } from '@/shared/db';
import type { OrgContext } from '@/shared/auth/context';
import { isMonthClosed } from '@/modules/month-close';
import {
  LABOR_COST_DEFAULTS_SETTING_KEY,
  parseLaborCostDefaults,
  resolveOrgWorkWeekdays,
  getOrganizationSettingValue,
} from '@/modules/tenancy';
import { todayInTimeZone, businessDate } from '@/shared/dates';
import { findEmployeeById } from '../data/employees.repository';
import {
  findEmployeeMonthCostByEmployeeMonth,
  insertEmployeeMonthCostDraft,
  supersedeEmployeeMonthCost,
  updateEmployeeMonthCostDraft,
} from '../data/employee-month-costs.repository';
import {
  applyLaborAllocationRun,
  deleteDraftLaborAllocationRun,
  findActiveLaborAllocationRun,
  insertDraftLaborAllocationRun,
  listLaborAllocationRunLines,
  supersedeActiveLaborRunsForMonth,
} from '../data/labor-allocation.repository';
import {
  listComponentsByRateVersions,
  listRateVersionsByEmployee,
} from '../data/rate-versions.repository';
import { listTimeEntries } from '../data/time-entries.repository';
import { NON_PROJECT_COST_BUCKET } from '../domain/conserved-hour-allocation';
import { calculateMonthlyEmployerCostPoolForMonth } from '../domain/employer-cost-pool';
import { adjustMonthlyCompensationForUnpaidAbsence } from '../domain/employment-active-range';
import {
  listAttendanceOutcomesForEmployeeMonth,
  resolveYearMonthsForAttendanceSaveRange,
  type AttendanceOutcomeChangeScope,
} from './attendance-outcomes';
import {
  ensurePayrollObligationFromAccrual,
  syncPayrollExpectedFromLaborRecompute,
  type PayrollSyncFromLabor,
} from './payroll-payments';
import { areEmployeeMonthCostsAvailable } from '../domain/monthly-cost-gates';
import {
  allocateMonthlyRecognizedPoolByWorkDays,
  describeMonthlyEmployerCostRecognition,
  listConfiguredWorkDatesInRange,
  monthDateBounds,
  pickWorkingDaysPerMonthForMonth,
  recognizeMonthlyEmployerPoolByCalendar,
  shouldRecognizeFullEmployerMonth,
} from '../domain/monthly-accrual';
import type { EmployeeRecord, LaborCostComponentRecord, RateVersionRecord, TimeEntryRecord } from '../domain/types';

function listYearMonthsInclusive(fromYearMonth: string, toYearMonth: string): string[] {
  if (fromYearMonth > toYearMonth) return [];
  const months: string[] = [];
  let year = Number(fromYearMonth.slice(0, 4));
  let month = Number(fromYearMonth.slice(5, 7));
  const endYear = Number(toYearMonth.slice(0, 4));
  const endMonth = Number(toYearMonth.slice(5, 7));
  while (year < endYear || (year === endYear && month <= endMonth)) {
    months.push(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return months;
}

export interface MonthlyCostRecomputeResult {
  readonly skipped: boolean;
  readonly reason:
    | null
    | 'month_costs_unavailable'
    | 'not_monthly'
    | 'no_monthly_pool'
    | 'working_days_unavailable'
    | 'month_closed'
    | 'future_month'
    | 'employee_missing'
    | 'actual_preserved';
  readonly yearMonth: string;
  readonly employeeId: string;
  readonly knownAmount: string | null;
  readonly allocatedToProjects: string | null;
  readonly unallocated: string | null;
  readonly workingDaysPerMonth: string | null;
  readonly recognizedWorkDayCount: number | null;
  readonly recognizeFullMonth: boolean | null;
}

export type MonthlyLaborAllocationDraft = {
  readonly skipped: true;
  readonly reason: NonNullable<MonthlyCostRecomputeResult['reason']>;
} | {
  readonly skipped: false;
  readonly reason: null;
  readonly yearMonth: string;
  readonly employeeId: string;
  readonly currency: string;
  readonly knownAmount: string;
  /** Full configured month, before open-month accrual. */
  readonly definedMonthlyAmount: string;
  readonly allocation: ReturnType<typeof allocateMonthlyRecognizedPoolByWorkDays>;
  readonly workingDaysPerMonth: string;
  readonly recognizedWorkDayCount: number;
  readonly recognizeFullMonth: boolean;
};

export type MonthlyLaborAllocationPreload = {
  readonly employee: EmployeeRecord;
  readonly versions: readonly RateVersionRecord[];
  readonly components: readonly LaborCostComponentRecord[];
  readonly entries: readonly Pick<TimeEntryRecord, 'workDate' | 'hours' | 'kind' | 'projectId'>[];
  readonly monthClosed: boolean;
  readonly laborDefaults: ReturnType<typeof parseLaborCostDefaults>;
};

/**
 * Read-only monthly allocation math — same path as recompute, no DB writes.
 */
export async function computeMonthlyEmployeeLaborAllocationDraft(
  context: OrgContext,
  input: {
    readonly employeeId: string;
    readonly yearMonth: string;
    readonly laborDefaults?: ReturnType<typeof parseLaborCostDefaults>;
    readonly preload?: MonthlyLaborAllocationPreload;
  },
): Promise<MonthlyLaborAllocationDraft> {
  const { employeeId, yearMonth } = input;
  const skip = (reason: NonNullable<MonthlyCostRecomputeResult['reason']>): MonthlyLaborAllocationDraft =>
    ({ skipped: true, reason });

  if (!areEmployeeMonthCostsAvailable()) {
    return skip('month_costs_unavailable');
  }

  if (input.preload?.monthClosed) {
    return skip('month_closed');
  }

  const employee =
    input.preload?.employee ??
    (await findEmployeeById(context.db, context.organizationId, employeeId));
  if (!employee) {
    return skip('employee_missing');
  }

  if (input.preload == null && (await isMonthClosed(context, yearMonth))) {
    return skip('month_closed');
  }

  const versions =
    input.preload?.versions ??
    (await listRateVersionsByEmployee(context.db, context.organizationId, employeeId));
  const currency = context.organization.baseCurrency.toUpperCase();

  const components = input.preload?.components ?? (
    await (async () => {
      const rateIds = versions.map((v) => v.id);
      return rateIds.length > 0
        ? await listComponentsByRateVersions(context.db, context.organizationId, rateIds)
        : [];
    })()
  );
  const componentsByRateId = new Map<string, LaborCostComponentRecord[]>();
  for (const component of components) {
    const list = componentsByRateId.get(component.rateVersionId) ?? [];
    list.push(component);
    componentsByRateId.set(component.rateVersionId, list);
  }

  const poolResult = calculateMonthlyEmployerCostPoolForMonth({
    yearMonth,
    currency,
    versions: versions.map((v) => ({
      id: v.id,
      validFrom: v.validFrom,
      validTo: v.validTo,
      baseRate: v.baseRate,
      currency: v.currency,
      rateUnit: v.rateUnit,
      burdenPercent: v.burdenPercent,
      components: componentsByRateId.get(v.id) ?? [],
    })),
  });

  if (!poolResult) {
    return skip('not_monthly');
  }

  const laborDefaults =
    input.preload?.laborDefaults ??
    input.laborDefaults ??
    parseLaborCostDefaults(
      await getOrganizationSettingValue<unknown>(
        context.db,
        context.organizationId,
        LABOR_COST_DEFAULTS_SETTING_KEY,
      ),
    );
  const fallbackWorkingDaysPerMonth = pickWorkingDaysPerMonthForMonth({
    yearMonth,
    versions,
    orgWorkingDaysPerMonth: laborDefaults.workingDaysPerMonth,
  });

  const workWeekdays = resolveOrgWorkWeekdays(laborDefaults);
  const { fromDate, toDate: monthEnd } = monthDateBounds(yearMonth);
  const today = todayInTimeZone(context.organization.timezone);
  const currentYearMonth = today.slice(0, 7);
  if (yearMonth > currentYearMonth) {
    return skip('future_month');
  }
  const recognizeFullMonth = shouldRecognizeFullEmployerMonth({
    yearMonth,
    currentYearMonth,
    today,
    monthEnd,
  });
  const asOfDate = recognizeFullMonth ? monthEnd : today;

  const coverageStart =
    employee.hireDate && employee.hireDate > fromDate ? employee.hireDate : fromDate;
  const coverageEnd =
    employee.endDate && employee.endDate < asOfDate ? employee.endDate : asOfDate;
  const rangeStart = coverageStart;
  const rangeEnd = coverageEnd < rangeStart ? rangeStart : coverageEnd;

  const hasCoverage = (date: string): boolean => {
    if (employee.hireDate && date < employee.hireDate) return false;
    if (employee.endDate && date > employee.endDate) return false;
    return versions.some(
      (v) =>
        v.rateUnit === 'monthly' &&
        v.validFrom <= date &&
        (v.validTo == null || v.validTo >= date),
    );
  };

  const totalEligibleWorkDates = listConfiguredWorkDatesInRange({
    fromDate,
    toDate: monthEnd,
    workWeekdays,
    hasCoverage,
  });
  const workDates = listConfiguredWorkDatesInRange({
    fromDate: rangeStart,
    toDate: rangeEnd,
    workWeekdays,
    hasCoverage,
  });

  const recognition = recognizeMonthlyEmployerPoolByCalendar({
    fullMonthlyEmployerCost: poolResult.pool,
    totalEligibleWorkdaysInMonth: totalEligibleWorkDates.length,
    accruedWorkDayCount: workDates.length,
    recognizeFullMonth,
    fallbackWorkingDaysPerMonth,
  });
  if (!recognition) {
    return skip('working_days_unavailable');
  }
  const workingDaysPerMonth = recognition.workingDaysPerMonth;

  const entries =
    input.preload?.entries ??
    (await listTimeEntries(context.db, context.organizationId, {
      employeeId,
      fromDate,
      toDate: monthEnd,
      forCosting: true,
      limit: 10_000,
    }));

  const hoursByDate = new Map<string, { key: string; hours: string }[]>();
  for (const entry of entries) {
    if (!recognizeFullMonth && entry.workDate > asOfDate) {
      continue;
    }
    const hours = Number(entry.hours);
    if (!Number.isFinite(hours) || hours <= 0) continue;
    const key =
      entry.kind === 'project' && entry.projectId ? entry.projectId : NON_PROJECT_COST_BUCKET;
    const list = hoursByDate.get(entry.workDate) ?? [];
    const existing = list.find((b) => b.key === key);
    if (existing) {
      existing.hours = String(Number(existing.hours) + hours);
    } else {
      list.push({ key, hours: String(hours) });
    }
    hoursByDate.set(entry.workDate, list);
  }

  const outcomeRows = await listAttendanceOutcomesForEmployeeMonth(context, employeeId, yearMonth);
  const eligibleWorkDateSet = new Set(totalEligibleWorkDates.map((date) => businessDate(date)));
  const unpaidAbsenceDays = outcomeRows.filter(
    (row) =>
      row.outcome === 'not_worked' &&
      row.absenceCompensation === 'unpaid' &&
      eligibleWorkDateSet.has(row.workDate),
  ).length;
  const unpaidAbsenceDates = new Set(
    outcomeRows
      .filter(
        (row) =>
          row.outcome === 'not_worked' &&
          row.absenceCompensation === 'unpaid' &&
          eligibleWorkDateSet.has(row.workDate),
      )
      .map((row) => row.workDate),
  );
  const billableWorkDates = workDates.filter((date) => !unpaidAbsenceDates.has(businessDate(date)));

  const adjustedRecognizedPool = money(
    adjustMonthlyCompensationForUnpaidAbsence({
      baseAmount: toNumericString(recognition.recognizedPool),
      relevantWorkDays: totalEligibleWorkDates.length,
      unpaidAbsenceDays,
    }),
    currency,
  );

  const allocation = allocateMonthlyRecognizedPoolByWorkDays({
    recognizedPool: adjustedRecognizedPool,
    fullMonthlyEmployerCost: poolResult.pool,
    workingDaysPerMonth,
    workDates: billableWorkDates,
    hoursByDate,
  });

  return {
    skipped: false,
    reason: null,
    yearMonth,
    employeeId,
    currency,
    knownAmount: toNumericString(adjustedRecognizedPool),
    definedMonthlyAmount: toNumericString(poolResult.pool),
    allocation,
    workingDaysPerMonth,
    recognizedWorkDayCount: recognition.recognizedWorkDayCount,
    recognizeFullMonth,
  };
}

/**
 * Recorded actual employer cost is owner-entered. Automatic recompute must not
 * replace it; `correctMonthlyEmployerCostActual` is the correction path.
 */
export function shouldPreserveRecordedActualEmployerCost(
  month: { readonly knownQuality: string; readonly actualAmount: string | null } | null | undefined,
): boolean {
  if (!month || month.knownQuality !== 'actual') return false;
  const actual = month.actualAmount;
  return actual != null && actual.trim() !== '';
}

function sameMoneyAmount(left: string | null | undefined, right: string, currency: string): boolean {
  const a = left ? fromNumericString(left, currency) : null;
  const b = fromNumericString(right, currency);
  return Boolean(a && b && moneyEquals(a, b));
}

async function appliedMonthAlreadyMatches(
  context: OrgContext,
  input: {
    readonly employeeId: string;
    readonly yearMonth: string;
    readonly currency: string;
    readonly knownAmount: string;
    readonly notes: string;
    readonly allocation: ReturnType<typeof allocateMonthlyRecognizedPoolByWorkDays>;
  },
): Promise<boolean> {
  const month = await findEmployeeMonthCostByEmployeeMonth(
    context.db,
    context.organizationId,
    input.employeeId,
    input.yearMonth,
  );
  if (!month || month.status !== 'applied') return false;
  if (shouldPreserveRecordedActualEmployerCost(month)) return false;
  if (!sameMoneyAmount(month.knownAmount, input.knownAmount, input.currency)) return false;
  if ((month.currency ?? input.currency).toUpperCase() !== input.currency.toUpperCase()) return false;
  if ((month.notes ?? '') !== input.notes) return false;

  const active = await findActiveLaborAllocationRun(context.db, context.organizationId, month.id);
  if (!active || active.status !== 'applied') return false;

  const employee = await findEmployeeById(context.db, context.organizationId, input.employeeId);
  const ownerCompanyOnly =
    employee?.compensationClass === 'owner_manager' &&
    employee.defaultLaborAllocationIntent === 'company_only';
  const allocatedAmount = ownerCompanyOnly ? '0' : toNumericString(input.allocation.allocatedToProjects);
  const companyOnlyAmount = ownerCompanyOnly ? input.knownAmount : '0';
  const unallocatedAmount = ownerCompanyOnly
    ? '0'
    : toNumericString(input.allocation.nonProjectOrUnallocated);
  if (!sameMoneyAmount(active.allocatedAmount, allocatedAmount, input.currency)) return false;
  if (!sameMoneyAmount(active.companyOnlyAmount, companyOnlyAmount, input.currency)) return false;
  if (!sameMoneyAmount(active.unallocatedAmount, unallocatedAmount, input.currency)) return false;

  const lines = await listLaborAllocationRunLines(context.db, context.organizationId, active.id);
  const expectedLines = ownerCompanyOnly
    ? []
    : input.allocation.projectLines.map((line) => ({
        projectId: line.key,
        amount: toNumericString(line.amount),
      }));
  if (lines.length !== expectedLines.length) return false;
  const stored = [...lines].sort((a, b) => (a.projectId ?? '').localeCompare(b.projectId ?? ''));
  const expected = [...expectedLines].sort((a, b) => a.projectId.localeCompare(b.projectId));
  return stored.every((line, index) => {
    const want = expected[index];
    return (
      want != null &&
      line.projectId === want.projectId &&
      sameMoneyAmount(line.amount, want.amount, input.currency)
    );
  });
}

/**
 * Idempotent open-month recompute for one monthly employee.
 * Closed org months are skipped. A row with knownQuality actual is left unchanged.
 */
export async function recomputeMonthlyEmployeeCostForOpenMonth(
  context: OrgContext,
  input: {
    readonly employeeId: string;
    readonly yearMonth: string;
    /** @deprecated Ignored — recompute never INSERTs payroll rows. */
    readonly payrollSync?: PayrollSyncFromLabor;
  },
): Promise<MonthlyCostRecomputeResult> {
  const { employeeId, yearMonth } = input;
  const base = {
    skipped: true as const,
    yearMonth,
    employeeId,
    knownAmount: null,
    allocatedToProjects: null,
    unallocated: null,
    workingDaysPerMonth: null,
    recognizedWorkDayCount: null,
    recognizeFullMonth: null,
  };

  const draft = await computeMonthlyEmployeeLaborAllocationDraft(context, input);
  if (draft.skipped) {
    return { ...base, reason: draft.reason };
  }

  const {
    allocation,
    knownAmount: knownAmountStr,
    definedMonthlyAmount,
    workingDaysPerMonth,
    recognizedWorkDayCount,
    recognizeFullMonth,
    currency,
  } = draft;
  const accrualNotes = describeMonthlyEmployerCostRecognition({
    definedMonthlyAmount,
    recognizedAmount: knownAmountStr,
    workingDaysPerMonth,
    recognizedWorkDayCount,
    recognizeFullMonth,
  });

  const unchanged = await appliedMonthAlreadyMatches(context, {
    employeeId,
    yearMonth,
    currency,
    knownAmount: knownAmountStr,
    notes: accrualNotes,
    allocation,
  });
  if (unchanged) {
    await syncPayrollExpectedFromLaborRecompute(context, {
      employeeId,
      yearMonth,
      expectedAmount: knownAmountStr,
      currency,
    });
    await ensurePayrollObligationFromAccrual(context, {
      employeeId,
      yearMonth,
      expectedAmount: knownAmountStr,
      currency,
    });
    return {
      skipped: false,
      reason: null,
      yearMonth,
      employeeId,
      knownAmount: knownAmountStr,
      allocatedToProjects: toNumericString(allocation.allocatedToProjects),
      unallocated: toNumericString(allocation.nonProjectOrUnallocated),
      workingDaysPerMonth,
      recognizedWorkDayCount,
      recognizeFullMonth,
    };
  }

  let preservedKnownAmount: string | null = null;
  let skippedClosedEmployeeMonth = false;

  await withTransaction(context.db, async (tx) => {
    let month = await findEmployeeMonthCostByEmployeeMonth(
      tx,
      context.organizationId,
      employeeId,
      yearMonth,
    );

    if (shouldPreserveRecordedActualEmployerCost(month)) {
      preservedKnownAmount = month!.knownAmount;
      return;
    }

    if (month?.status === 'closed') {
      // Do not throw — attendance / time callers must keep their saved facts.
      skippedClosedEmployeeMonth = true;
      return;
    }

    // Reopen applied months for rewrite. Superseding an applied run demotes the
    // month to draft via SQL displacement. If the month stays applied (orphan /
    // draft-only inconsistency), supersede the month row and insert a fresh draft.
    if (month?.status === 'applied') {
      const active = await findActiveLaborAllocationRun(tx, context.organizationId, month.id);
      if (active) {
        // Applied run → displacement demotes month to draft.
        // Draft run alone does not demote an applied month — delete it, then
        // fall through to month-row supersede if still applied.
        if (active.status === 'applied') {
          await supersedeActiveLaborRunsForMonth(tx, context.organizationId, month.id);
        } else if (active.status === 'draft') {
          await deleteDraftLaborAllocationRun(tx, context.organizationId, active.id);
        }
      }

      month = await findEmployeeMonthCostByEmployeeMonth(
        tx,
        context.organizationId,
        employeeId,
        yearMonth,
      );

      if (month?.status === 'applied') {
        // Orphan applied month (no applied run left to demote via trigger).
        await supersedeActiveLaborRunsForMonth(tx, context.organizationId, month.id);
        await supersedeEmployeeMonthCost(tx, context.organizationId, month.id);
        month = null;
      }
    }

    if (!month) {
      month = await insertEmployeeMonthCostDraft(tx, {
        organizationId: context.organizationId,
        employeeId,
        yearMonth,
        currency,
        estimatedAmount: knownAmountStr,
        actualAmount: null,
        knownAmount: knownAmountStr,
        knownQuality: 'estimated',
        source: 'compensation_derived',
        notes: accrualNotes,
      });
    } else if (month.status === 'draft') {
      const updated = await updateEmployeeMonthCostDraft(tx, context.organizationId, month.id, {
        estimatedAmount: knownAmountStr,
        actualAmount: null,
        knownAmount: knownAmountStr,
        knownQuality: 'estimated',
        notes: accrualNotes,
      });
      if (!updated) throw new NotFoundError('Employee month cost');
      month = updated;
    } else {
      throw new DomainRuleError(
        `Unexpected month cost status during recompute: ${month.status}`,
        'workforce.errors.monthCostImmutable',
      );
    }

    const prior = await findActiveLaborAllocationRun(tx, context.organizationId, month.id);
    if (prior?.status === 'applied') {
      await supersedeActiveLaborRunsForMonth(tx, context.organizationId, month.id);
      // Displacement may have flipped month; ensure we still have a draft row.
      const afterSupersede = await findEmployeeMonthCostByEmployeeMonth(
        tx,
        context.organizationId,
        employeeId,
        yearMonth,
      );
      if (afterSupersede?.status === 'applied') {
        await supersedeEmployeeMonthCost(tx, context.organizationId, afterSupersede.id);
        month = await insertEmployeeMonthCostDraft(tx, {
          organizationId: context.organizationId,
          employeeId,
          yearMonth,
          currency,
          estimatedAmount: knownAmountStr,
          actualAmount: null,
          knownAmount: knownAmountStr,
          knownQuality: 'estimated',
          source: 'compensation_derived',
          notes: accrualNotes,
        });
      } else if (afterSupersede) {
        month = afterSupersede;
      }
    } else if (prior?.status === 'draft') {
      await deleteDraftLaborAllocationRun(tx, context.organizationId, prior.id);
    }

    const employee = await findEmployeeById(tx, context.organizationId, employeeId);
    const ownerCompanyOnly =
      employee?.compensationClass === 'owner_manager' &&
      employee.defaultLaborAllocationIntent === 'company_only';
    const allocatedAmount = ownerCompanyOnly
      ? money('0', currency)
      : allocation.allocatedToProjects;
    const companyOnlyAmount = ownerCompanyOnly
      ? money(knownAmountStr, currency)
      : money('0', currency);
    const unallocatedAmount = ownerCompanyOnly
      ? money('0', currency)
      : allocation.nonProjectOrUnallocated;

    const run = await insertDraftLaborAllocationRun(tx, {
      organizationId: context.organizationId,
      employeeMonthCostId: month.id,
      method: 'hours',
      currency,
      allocatedAmount: toNumericString(allocatedAmount),
      unallocatedAmount: toNumericString(unallocatedAmount),
      companyOnlyAmount: toNumericString(companyOnlyAmount),
      explanation: ownerCompanyOnly
        ? 'Owner/manager company-only employer cost (no project attribution)'
        : `Monthly accrued allocation (${recognizedWorkDayCount} work day(s) × derived daily)`,
      supersedesRunId: prior?.status === 'applied' ? prior.id : null,
      lines: ownerCompanyOnly
        ? []
        : allocation.projectLines.map((line, index) => ({
            projectId: line.key,
            amount: toNumericString(line.amount),
            currency,
            percent: line.percent,
            basisHours: line.hours,
            basisDays: null,
            sortOrder: index,
            notes: null,
          })),
    });

    const applied = await applyLaborAllocationRun(tx, context.organizationId, run.id);
    if (!applied) throw new NotFoundError('Labor allocation run');
  });

  if (skippedClosedEmployeeMonth) {
    return { ...base, reason: 'month_closed' };
  }

  if (preservedKnownAmount != null) {
    await syncPayrollExpectedFromLaborRecompute(context, {
      employeeId,
      yearMonth,
      expectedAmount: preservedKnownAmount,
      currency,
    });
    return {
      ...base,
      reason: 'actual_preserved',
      knownAmount: preservedKnownAmount,
    };
  }

  await syncPayrollExpectedFromLaborRecompute(context, {
    employeeId,
    yearMonth,
    expectedAmount: knownAmountStr,
    currency,
  });

  await ensurePayrollObligationFromAccrual(context, {
    employeeId,
    yearMonth,
    expectedAmount: knownAmountStr,
    currency,
  });

  const { tryRecomputeOpenGeneralCostMonth } = await import(
    '@/modules/financials/application/recompute-general-cost-month'
  );
  await tryRecomputeOpenGeneralCostMonth(context, { yearMonth });

  return {
    skipped: false,
    reason: null,
    yearMonth,
    employeeId,
    knownAmount: knownAmountStr,
    allocatedToProjects: toNumericString(allocation.allocatedToProjects),
    unallocated: toNumericString(allocation.nonProjectOrUnallocated),
    workingDaysPerMonth,
    recognizedWorkDayCount,
    recognizeFullMonth,
  };
}

/**
 * Recompute labor/allocation for months in the attendance save range only.
 * Payroll: update existing lifecycle rows only — never INSERT from this path.
 */
export async function recomputeDerivedLaborAfterAttendanceOutcomeChange(
  context: OrgContext,
  input: AttendanceOutcomeChangeScope,
): Promise<readonly MonthlyCostRecomputeResult[]> {
  const yearMonths = resolveYearMonthsForAttendanceSaveRange(input);
  const results: MonthlyCostRecomputeResult[] = [];
  for (const yearMonth of yearMonths) {
    results.push(
      await recomputeMonthlyEmployeeCostForOpenMonth(context, {
        employeeId: input.employeeId,
        yearMonth,
        payrollSync: 'updateExistingOnly',
      }),
    );
  }
  return results;
}

/** @deprecated Use recomputeDerivedLaborAfterAttendanceOutcomeChange */
export async function recomputeMonthlyEmployeeCostsForAttendanceOutcomes(
  context: OrgContext,
  employeeId: string,
): Promise<readonly MonthlyCostRecomputeResult[]> {
  return recomputeDerivedLaborAfterAttendanceOutcomeChange(context, { employeeId });
}

/** Recompute open months touched by the given work dates (plus optional extras). */
export async function recomputeMonthlyEmployeeCostsForDates(
  context: OrgContext,
  input: { readonly employeeId: string; readonly workDates: readonly string[] },
): Promise<readonly MonthlyCostRecomputeResult[]> {
  const months = [...new Set(input.workDates.map((d) => d.slice(0, 7)))].sort();
  const results: MonthlyCostRecomputeResult[] = [];
  for (const yearMonth of months) {
    results.push(
      await recomputeMonthlyEmployeeCostForOpenMonth(context, {
        employeeId: input.employeeId,
        yearMonth,
      }),
    );
  }
  return results;
}

/**
 * After compensation change: recompute open months that have approved time,
 * plus the current calendar month (so admin/no-time months still accrue).
 *
 * Owner/manager + company_only: every calendar month from hire (or earliest
 * monthly rate) through the current month — no timesheet required.
 */
export async function recomputeOpenMonthsAfterCompensationChange(
  context: OrgContext,
  employeeId: string,
): Promise<readonly MonthlyCostRecomputeResult[]> {
  const [employee, versions] = await Promise.all([
    findEmployeeById(context.db, context.organizationId, employeeId),
    listRateVersionsByEmployee(context.db, context.organizationId, employeeId),
  ]);
  if (!versions.some((v) => v.rateUnit === 'monthly')) {
    return [];
  }

  const entries = await listTimeEntries(context.db, context.organizationId, {
    employeeId,
    forCosting: true,
    limit: 10_000,
  });
  const months = new Set(entries.map((e) => e.workDate.slice(0, 7)));
  const today = todayInTimeZone(context.organization.timezone);
  const currentYearMonth = today.slice(0, 7);
  months.add(currentYearMonth);

  if (
    employee?.compensationClass === 'owner_manager' &&
    employee.defaultLaborAllocationIntent === 'company_only'
  ) {
    const monthlyVersions = versions.filter((v) => v.rateUnit === 'monthly');
    const earliestRateMonth = monthlyVersions.reduce(
      (min, version) => (version.validFrom.slice(0, 7) < min ? version.validFrom.slice(0, 7) : min),
      monthlyVersions[0]!.validFrom.slice(0, 7),
    );
    const hireMonth = employee.hireDate?.slice(0, 7) ?? earliestRateMonth;
    const fromYearMonth = hireMonth > earliestRateMonth ? hireMonth : earliestRateMonth;
    for (const yearMonth of listYearMonthsInclusive(fromYearMonth, currentYearMonth)) {
      months.add(yearMonth);
    }
  }

  const results: MonthlyCostRecomputeResult[] = [];
  for (const yearMonth of [...months].sort()) {
    results.push(
      await recomputeMonthlyEmployeeCostForOpenMonth(context, { employeeId, yearMonth }),
    );
  }
  return results;
}

export function isMonthlyRateEmployee(
  versions: readonly Pick<RateVersionRecord, 'rateUnit'>[],
): boolean {
  return versions.some((v) => v.rateUnit === 'monthly');
}
