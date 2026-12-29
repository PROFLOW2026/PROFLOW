import { isOrganizationOwner } from '@/shared/business-change/org-owner';
import { assertOwnerRetroactiveBusinessChange } from '@/shared/business-change/assert-owner-retroactive';
import { assertMonthOpenForRewrite } from '@/modules/month-close/application/manage-periods';
import { DomainRuleError, NotFoundError, ValidationError } from '@/shared/errors';
import { money } from '@/shared/money';
import { withTransaction } from '@/shared/db';
import { recordAuditEvent } from '@/shared/audit';
import { AUDIT_ACTIONS } from '@/shared/audit/actions';
import type { OrgContext } from '@/shared/auth/context';
import { findEmployeeById } from '../data/employees.repository';
import {
  findEmployeeMonthCostByEmployeeMonth,
  insertEmployeeMonthCostAdjustment,
  insertEmployeeMonthCostDraft,
  listEmployeeMonthCostsForEmployee,
  supersedeActiveEmployeeMonthCostForCorrection,
  supersedeEmployeeMonthCost,
  updateEmployeeMonthCostDraft,
  updateEmployeeMonthCostNotes,
  type EmployeeMonthCostRow,
} from '../data/employee-month-costs.repository';
import {
  applyLaborAllocationRun,
  deleteDraftLaborAllocationRun,
  findActiveLaborAllocationRun,
  findLaborAllocationRunById,
  insertDraftLaborAllocationRun,
  listLaborAllocationRunLines,
  supersedeActiveLaborRunsForMonth,
  type LaborAllocationRunLineRow,
  type LaborAllocationRunRow,
} from '../data/labor-allocation.repository';
import { findProjectById } from '../data/project-refs.repository';
import {
  deriveKnownEmployerCost,
  mapPriorLinesForCorrection,
  resolveMonthlyAllocationAmounts,
  resolvePriorCorrectionAllocationMethod,
} from '../domain/monthly-allocation';
import { monthDateBounds } from '../domain/monthly-accrual';
import { listTimeEntries } from '../data/time-entries.repository';
import {
  areEmployeeMonthCostsAvailable,
  previewMonthlyCostStrip,
  type MonthlyAllocationMethod,
} from '../domain/monthly-cost-gates';
import {
  applyMonthlyEmployerCostAllocationSchema,
  loadMonthlyEmployerCostReviewSchema,
  saveMonthlyEmployerCostDraftSchema,
  type ApplyMonthlyEmployerCostAllocationInput,
  type LoadMonthlyEmployerCostReviewInput,
  type SaveMonthlyEmployerCostDraftInput,
} from '../validation/schemas';
import {
  assertCanManageWorkforceCost,
  assertCanReadWorkforceCost,
} from './workforce-cost-authz';

/**
 * Application gates for `employee_month_costs` + labor allocation runs.
 * Persistence repositories land with 0021 apply; asserts are mandatory either way
 * (service-role DB sessions still require app-layer authz).
 */

function assertMonthCostsGate(): void {
  if (!areEmployeeMonthCostsAvailable()) {
    throw new ValidationError(
      [{ path: 'employeeMonthCosts', message: 'Monthly employer costs are not available yet' }],
      'Monthly employer costs are not available yet',
    );
  }
}

export async function assertEmployeeMonthCostReadable(
  context: OrgContext,
  employeeId: string,
): Promise<void> {
  assertCanReadWorkforceCost(context);
  const employee = await findEmployeeById(context.db, context.organizationId, employeeId);
  if (!employee) throw new NotFoundError('Employee');
}

export async function assertEmployeeMonthCostWritable(
  context: OrgContext,
  employeeId: string,
): Promise<void> {
  assertCanManageWorkforceCost(context);
  const employee = await findEmployeeById(context.db, context.organizationId, employeeId);
  if (!employee) throw new NotFoundError('Employee');
}

export async function assertLaborAllocationReadable(context: OrgContext): Promise<void> {
  assertCanReadWorkforceCost(context);
}

export async function assertLaborAllocationWritable(
  context: OrgContext,
  input: { employeeMonthCostId?: string | null } = {},
): Promise<void> {
  assertCanManageWorkforceCost(context);
  if (input.employeeMonthCostId !== undefined && input.employeeMonthCostId !== null) {
    const id = input.employeeMonthCostId.trim();
    if (!id) {
      throw new ValidationError([{ path: 'employeeMonthCostId', message: 'Required' }]);
    }
  }
}

export interface MonthlyEmployerCostReview {
  readonly available: boolean;
  readonly employeeId: string;
  readonly yearMonth: string | null;
  readonly month: EmployeeMonthCostRow | null;
  readonly run: LaborAllocationRunRow | null;
  readonly lines: readonly LaborAllocationRunLineRow[];
  readonly preview: ReturnType<typeof previewMonthlyCostStrip> | null;
  readonly months: readonly EmployeeMonthCostRow[];
  /** Submitted project/general time not yet in labor Actual (WF-009). */
  readonly pendingSubmittedHours: string;
}

async function sumPendingSubmittedHoursForMonth(
  context: OrgContext,
  employeeId: string,
  yearMonth: string,
): Promise<string> {
  const { fromDate, toDate } = monthDateBounds(yearMonth);
  const entries = await listTimeEntries(context.db, context.organizationId, {
    employeeId,
    fromDate,
    toDate,
    status: 'recorded',
    approvalStatus: 'submitted',
    limit: 5000,
  });
  const total = entries
    .filter((row) => !row.voidedAt && !row.archivedAt)
    .reduce((sum, row) => sum + Number(row.hours), 0);
  if (!Number.isFinite(total) || total <= 0) return '0';
  return total.toFixed(6);
}

export async function loadMonthlyEmployerCostReview(
  context: OrgContext,
  rawInput: LoadMonthlyEmployerCostReviewInput,
): Promise<MonthlyEmployerCostReview> {
  const parsed = loadMonthlyEmployerCostReviewSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  await assertEmployeeMonthCostReadable(context, parsed.data.employeeId);

  if (!areEmployeeMonthCostsAvailable()) {
    return {
      available: false,
      employeeId: parsed.data.employeeId,
      yearMonth: parsed.data.yearMonth ?? null,
      month: null,
      run: null,
      lines: [],
      preview: null,
      months: [],
      pendingSubmittedHours: '0',
    };
  }

  const months = await listEmployeeMonthCostsForEmployee(
    context.db,
    context.organizationId,
    parsed.data.employeeId,
  );

  const yearMonth = parsed.data.yearMonth ?? months[0]?.yearMonth ?? null;
  if (!yearMonth) {
    return {
      available: true,
      employeeId: parsed.data.employeeId,
      yearMonth: null,
      month: null,
      run: null,
      lines: [],
      preview: null,
      months,
      pendingSubmittedHours: '0',
    };
  }

  const month =
    months.find((row) => row.yearMonth === yearMonth) ??
    (await findEmployeeMonthCostByEmployeeMonth(
      context.db,
      context.organizationId,
      parsed.data.employeeId,
      yearMonth,
    ));

  if (!month) {
    return {
      available: true,
      employeeId: parsed.data.employeeId,
      yearMonth,
      month: null,
      run: null,
      lines: [],
      preview: null,
      months,
      pendingSubmittedHours: await sumPendingSubmittedHoursForMonth(
        context,
        parsed.data.employeeId,
        yearMonth,
      ),
    };
  }

  const run = await findActiveLaborAllocationRun(
    context.db,
    context.organizationId,
    month.id,
  );
  const lines = run
    ? await listLaborAllocationRunLines(context.db, context.organizationId, run.id)
    : [];

  const preview = previewMonthlyCostStrip({
    estimatedAmount: month.estimatedAmount ?? '',
    actualAmount: month.actualAmount ?? '',
    allocatedAmount: run?.allocatedAmount ?? '0',
  });

  const pendingSubmittedHours = await sumPendingSubmittedHoursForMonth(
    context,
    parsed.data.employeeId,
    yearMonth,
  );

  return {
    available: true,
    employeeId: parsed.data.employeeId,
    yearMonth,
    month,
    run,
    lines,
    preview,
    months,
    pendingSubmittedHours,
  };
}

export async function saveMonthlyEmployerCostDraft(
  context: OrgContext,
  rawInput: SaveMonthlyEmployerCostDraftInput,
): Promise<{
  readonly month: EmployeeMonthCostRow;
  readonly run: LaborAllocationRunRow | null;
}> {
  assertMonthCostsGate();

  const parsed = saveMonthlyEmployerCostDraftSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  await assertEmployeeMonthCostWritable(context, parsed.data.employeeId);

  const currency = context.organization.baseCurrency.toUpperCase();
  const derived = deriveKnownEmployerCost({
    estimatedAmount: emptyToNull(parsed.data.estimatedAmount),
    actualAmount: emptyToNull(parsed.data.actualAmount),
    currency,
  });

  const allocationLines = parsed.data.allocationLines ?? [];
  const method: MonthlyAllocationMethod = parsed.data.method ?? 'fixed_amount';

  if (allocationLines.length > 0) {
    for (const line of allocationLines) {
      const project = await findProjectById(context.db, context.organizationId, line.projectId);
      if (!project) throw new NotFoundError('Project');
    }
  }

  const saved = await withTransaction(context.db, async (tx) => {
    const existing = await findEmployeeMonthCostByEmployeeMonth(
      tx,
      context.organizationId,
      parsed.data.employeeId,
      parsed.data.yearMonth,
    );

    let month: EmployeeMonthCostRow;
    if (!existing) {
      month = await insertEmployeeMonthCostDraft(tx, {
        organizationId: context.organizationId,
        employeeId: parsed.data.employeeId,
        yearMonth: parsed.data.yearMonth,
        currency,
        estimatedAmount:
          derived.knownQuality === 'estimated'
            ? derived.knownAmount.amount
            : derived.estimatedAmount,
        actualAmount: derived.actualAmount,
        knownAmount: derived.knownAmount.amount,
        knownQuality: derived.knownQuality,
        notes: parsed.data.notes ?? null,
      });
    } else if (existing.status !== 'draft') {
      throw new DomainRuleError(
        'Applied or closed month costs cannot be edited in place',
        'workforce.errors.monthCostImmutable',
      );
    } else {
      const updated = await updateEmployeeMonthCostDraft(tx, context.organizationId, existing.id, {
        estimatedAmount:
          derived.knownQuality === 'estimated'
            ? derived.knownAmount.amount
            : derived.estimatedAmount,
        actualAmount: derived.actualAmount,
        knownAmount: derived.knownAmount.amount,
        knownQuality: derived.knownQuality,
        notes: parsed.data.notes ?? null,
      });
      if (!updated) throw new NotFoundError('Employee month cost');
      month = updated;
    }

    if (allocationLines.length === 0 && parsed.data.method === undefined) {
      return { month, run: await findActiveLaborAllocationRun(tx, context.organizationId, month.id) };
    }

    const resolution = resolveMonthlyAllocationAmounts({
      knownAmount: money(month.knownAmount, month.currency),
      method,
      companyOnlyAmount: parsed.data.companyOnlyAmount ?? null,
      remainderAllocationIntent: parsed.data.remainderAllocationIntent ?? 'auto_pool',
      lines: allocationLines.map((line) => ({
        projectId: line.projectId,
        hours: emptyToNull(line.hours),
        days: emptyToNull(line.days),
        percent: emptyToNull(line.percent),
        amount: emptyToNull(line.amount),
        notes: line.notes ?? null,
      })),
    });

    const prior = await findActiveLaborAllocationRun(tx, context.organizationId, month.id);
    if (prior?.status === 'applied') {
      await supersedeActiveLaborRunsForMonth(tx, context.organizationId, month.id);
    } else if (prior?.status === 'draft') {
      await deleteDraftLaborAllocationRun(tx, context.organizationId, prior.id);
    }

    const run = await insertDraftLaborAllocationRun(tx, {
      organizationId: context.organizationId,
      employeeMonthCostId: month.id,
      method,
      currency: month.currency,
      allocatedAmount: resolution.allocatedAmount.amount,
      unallocatedAmount: resolution.unallocatedAmount.amount,
      companyOnlyAmount: resolution.companyOnlyAmount.amount,
      supersedesRunId: prior?.status === 'applied' ? prior.id : null,
      lines: resolution.lines.map((line) => ({
        projectId: line.projectId,
        amount: line.amount.amount,
        currency: month.currency,
        percent: line.percent,
        basisHours: line.basisHours,
        basisDays: line.basisDays,
        sortOrder: line.sortOrder,
        notes: line.notes,
      })),
    });

    return { month, run };
  });

  if (derived.actualAmount) {
    const applied = await applyMonthlyEmployerCostAllocation(context, {
      employeeId: parsed.data.employeeId,
      yearMonth: parsed.data.yearMonth,
      changeAcknowledged: true,
    });
    return { month: applied.month, run: applied.run };
  }

  return saved;
}

export async function applyMonthlyEmployerCostAllocation(
  context: OrgContext,
  rawInput: ApplyMonthlyEmployerCostAllocationInput,
): Promise<{
  readonly month: EmployeeMonthCostRow;
  readonly run: LaborAllocationRunRow;
}> {
  assertMonthCostsGate();

  const parsed = applyMonthlyEmployerCostAllocationSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  await assertEmployeeMonthCostWritable(context, parsed.data.employeeId);

  const { assertMonthOpenForRewrite } = await import('@/modules/month-close');
  const { assertClosedMonthSourceEdit } = await import(
    '@/shared/business-change/assert-owner-retroactive'
  );
  await assertClosedMonthSourceEdit(
    context,
    parsed.data.yearMonth,
    parsed.data.changeAcknowledged,
  );
  await assertMonthOpenForRewrite(
    context,
    parsed.data.yearMonth,
    parsed.data.changeAcknowledged,
  );

  const result = await withTransaction(context.db, async (tx) => {
    const month = await findEmployeeMonthCostByEmployeeMonth(
      tx,
      context.organizationId,
      parsed.data.employeeId,
      parsed.data.yearMonth,
    );
    if (!month) throw new NotFoundError('Employee month cost');
    if (month.status === 'closed') {
      throw new DomainRuleError(
        'Closed month costs cannot be re-applied',
        'workforce.errors.monthCostClosed',
      );
    }

    let run =
      parsed.data.runId != null
        ? await findLaborAllocationRunById(tx, context.organizationId, parsed.data.runId)
        : await findActiveLaborAllocationRun(tx, context.organizationId, month.id);

    if (!run) {
      const employee = await findEmployeeById(tx, context.organizationId, parsed.data.employeeId);
      const ownerCompanyOnly =
        employee?.compensationClass === 'owner_manager' &&
        employee.defaultLaborAllocationIntent === 'company_only';
      // Apply with no project lines → 100% visible unallocated (still displaces time snapshots).
      // Owner/manager company_only stays on the business, not on projects.
      run = await insertDraftLaborAllocationRun(tx, {
        organizationId: context.organizationId,
        employeeMonthCostId: month.id,
        method: 'fixed_amount',
        currency: month.currency,
        allocatedAmount: '0',
        unallocatedAmount: ownerCompanyOnly ? '0' : month.knownAmount,
        companyOnlyAmount: ownerCompanyOnly ? month.knownAmount : '0',
        lines: [],
      });
    }

    if (run.employeeMonthCostId !== month.id) {
      throw new NotFoundError('Labor allocation run');
    }
    if (run.status === 'applied') {
      return { month, run };
    }
    if (run.status !== 'draft') {
      throw new DomainRuleError(
        'Only draft allocation runs can be applied',
        'workforce.errors.allocationRunNotDraft',
      );
    }

    const applied = await applyLaborAllocationRun(tx, context.organizationId, run.id);
    if (!applied) throw new NotFoundError('Labor allocation run');

    const refreshed = await findEmployeeMonthCostByEmployeeMonth(
      tx,
      context.organizationId,
      parsed.data.employeeId,
      parsed.data.yearMonth,
    );
    if (!refreshed) throw new NotFoundError('Employee month cost');

    return { month: refreshed, run: applied };
  });

  const { tryRecomputeOpenGeneralCostMonth } = await import(
    '@/modules/financials/application/recompute-general-cost-month'
  );
  await tryRecomputeOpenGeneralCostMonth(context, { yearMonth: parsed.data.yearMonth });

  const { syncPayrollExpectedFromLaborRecompute } = await import('./payroll-payments');
  await syncPayrollExpectedFromLaborRecompute(context, {
    employeeId: parsed.data.employeeId,
    yearMonth: parsed.data.yearMonth,
    expectedAmount: result.month.knownAmount,
    currency: result.month.currency,
  });

  return result;
}

function emptyToNull(value: string | null | undefined): string | null {
  if (value == null) return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

async function syncPaidAmountIfRequested(
  context: OrgContext,
  rawInput: { readonly syncPaidAmount?: boolean },
  parsed: { readonly employeeId: string; readonly yearMonth: string },
  actualAmount: string | null,
): Promise<void> {
  if (!rawInput.syncPaidAmount || !actualAmount) return;
  const { reviseConfirmedPayrollAmount } = await import('./payroll-payments');
  await reviseConfirmedPayrollAmount(context, {
    employeeId: parsed.employeeId,
    yearMonth: parsed.yearMonth,
    paidAmount: actualAmount,
    evidenceNote:
      'Owner chose to align the recorded payment with the corrected monthly employer cost.',
    changeAcknowledged: true,
    alignExpectedAmount: true,
  });
}

/**
 * Retro correction: never UPDATE amounts on applied/closed (immutability guard).
 * Path: supersede prior month → insert adjustment draft → apply allocation run.
 */
export async function correctMonthlyEmployerCostActual(
  context: OrgContext,
  rawInput: SaveMonthlyEmployerCostDraftInput & {
    readonly correctionNote?: string | null;
    /** Opt-in only. A cost correction does not change a recorded payment unless this is set. */
    readonly syncPaidAmount?: boolean;
    readonly changeAcknowledged?: true;
  },
): Promise<{ readonly month: EmployeeMonthCostRow; readonly run: LaborAllocationRunRow | null }> {
  assertMonthCostsGate();
  const parsed = saveMonthlyEmployerCostDraftSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }
  await assertEmployeeMonthCostWritable(context, parsed.data.employeeId);

  const existing = await findEmployeeMonthCostByEmployeeMonth(
    context.db,
    context.organizationId,
    parsed.data.employeeId,
    parsed.data.yearMonth,
  );
  if (!existing) {
    const saved = await saveMonthlyEmployerCostDraft(context, parsed.data);
    await syncPaidAmountIfRequested(context, rawInput, parsed.data, saved.month.actualAmount);
    return saved;
  }
  if (existing.status === 'draft') {
    const saved = await saveMonthlyEmployerCostDraft(context, parsed.data);
    await syncPaidAmountIfRequested(context, rawInput, parsed.data, saved.month.actualAmount);
    return saved;
  }

  await assertMonthOpenForRewrite(context, parsed.data.yearMonth, rawInput.changeAcknowledged);
  if (existing.status === 'applied' || existing.status === 'closed') {
    assertOwnerRetroactiveBusinessChange(
      context,
      rawInput.changeAcknowledged,
      'workforce.errors.ownerOnlyRetroactiveEdit',
    );
  }

  const currency = context.organization.baseCurrency.toUpperCase();
  const derived = deriveKnownEmployerCost({
    estimatedAmount: emptyToNull(parsed.data.estimatedAmount) ?? existing.estimatedAmount,
    actualAmount: emptyToNull(parsed.data.actualAmount),
    currency,
  });

  const priorRun = await findActiveLaborAllocationRun(
    context.db,
    context.organizationId,
    existing.id,
  );
  const priorLines = priorRun
    ? await listLaborAllocationRunLines(context.db, context.organizationId, priorRun.id)
    : [];
  const employee = await findEmployeeById(context.db, context.organizationId, parsed.data.employeeId);
  if (!employee) throw new NotFoundError('Employee');

  const correctionNotes = rawInput.correctionNote ?? parsed.data.notes ?? null;
  const useCompanyOnly =
    (priorRun != null && Number(priorRun.companyOnlyAmount) > 0) ||
    (employee.compensationClass === 'owner_manager' &&
      employee.defaultLaborAllocationIntent === 'company_only');

  const result = await withTransaction(context.db, async (tx) => {
    // Closed months cannot demote via run supersede — supersede the month row first.
    if (existing.status === 'closed') {
      const closedSuperseded = await supersedeEmployeeMonthCost(
        tx,
        context.organizationId,
        existing.id,
      );
      if (!closedSuperseded) throw new NotFoundError('Employee month cost');
    } else {
      if (priorRun) {
        if (priorRun.status === 'applied') {
          await supersedeActiveLaborRunsForMonth(tx, context.organizationId, existing.id);
        } else if (priorRun.status === 'draft') {
          await deleteDraftLaborAllocationRun(tx, context.organizationId, priorRun.id);
        }
      }
      const freed = await supersedeActiveEmployeeMonthCostForCorrection(
        tx,
        context.organizationId,
        existing.id,
      );
      if (!freed) throw new NotFoundError('Employee month cost');
    }

    const month = await insertEmployeeMonthCostAdjustment(tx, {
      organizationId: context.organizationId,
      employeeId: parsed.data.employeeId,
      yearMonth: parsed.data.yearMonth,
      currency,
      estimatedAmount: derived.estimatedAmount ?? existing.estimatedAmount,
      actualAmount: derived.actualAmount,
      knownAmount: derived.knownAmount.amount,
      knownQuality: derived.knownQuality,
      adjustsMonthId: existing.id,
      notes: correctionNotes,
    });

    let method: MonthlyAllocationMethod = 'fixed_amount';
    let resolution = resolveMonthlyAllocationAmounts({
      knownAmount: money(month.knownAmount, month.currency),
      method,
      lines: [],
      remainderAllocationIntent: useCompanyOnly ? 'company_only' : 'auto_pool',
    });

    if (priorLines.length > 0 && priorRun) {
      const priorSnapshots = priorLines.map((line) => ({
        projectId: line.projectId,
        amount: line.amount,
        percent: line.percent,
        basisHours: line.basisHours,
        basisDays: line.basisDays,
        notes: line.notes,
      }));
      method = resolvePriorCorrectionAllocationMethod(
        (priorRun.method as MonthlyAllocationMethod | undefined) ?? null,
        priorSnapshots,
      );
      const lineInputs = mapPriorLinesForCorrection(
        method,
        existing.knownAmount,
        month.knownAmount,
        priorSnapshots,
      );
      resolution = resolveMonthlyAllocationAmounts({
        knownAmount: money(month.knownAmount, month.currency),
        method,
        lines: lineInputs,
      });
    }

    const draftRun = await insertDraftLaborAllocationRun(tx, {
      organizationId: context.organizationId,
      employeeMonthCostId: month.id,
      method,
      currency: month.currency,
      allocatedAmount: resolution.allocatedAmount.amount,
      unallocatedAmount: resolution.unallocatedAmount.amount,
      companyOnlyAmount: resolution.companyOnlyAmount.amount,
      supersedesRunId: priorRun?.status === 'applied' ? priorRun.id : null,
      lines: resolution.lines.map((line) => ({
        projectId: line.projectId,
        amount: line.amount.amount,
        currency: month.currency,
        percent: line.percent,
        basisHours: line.basisHours,
        basisDays: line.basisDays,
        sortOrder: line.sortOrder,
        notes: line.notes,
      })),
    });

    const applied = await applyLaborAllocationRun(tx, context.organizationId, draftRun.id);
    if (!applied) throw new NotFoundError('Labor allocation run');

    const refreshed = await findEmployeeMonthCostByEmployeeMonth(
      tx,
      context.organizationId,
      parsed.data.employeeId,
      parsed.data.yearMonth,
    );
    if (!refreshed) throw new NotFoundError('Employee month cost');

    return { month: refreshed, run: applied };
  });

  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.EMPLOYEE_MONTH_COST_ACTUAL_CORRECTED,
    entityType: 'employee_month_cost',
    entityId: result.month.id,
    before: {
      priorMonthId: existing.id,
      knownAmount: existing.knownAmount,
      knownQuality: existing.knownQuality,
      correctionKind: 'supersede_adjustment',
    },
    after: {
      knownAmount: result.month.knownAmount,
      knownQuality: result.month.knownQuality,
      actualAmount: result.month.actualAmount,
      adjustsMonthId: existing.id,
    },
  });

  await syncPaidAmountIfRequested(context, rawInput, parsed.data, derived.actualAmount);

  const { tryRecomputeOpenGeneralCostMonth } = await import(
    '@/modules/financials/application/recompute-general-cost-month'
  );
  await tryRecomputeOpenGeneralCostMonth(context, { yearMonth: parsed.data.yearMonth });

  const { syncPayrollExpectedFromLaborRecompute } = await import('./payroll-payments');
  await syncPayrollExpectedFromLaborRecompute(context, {
    employeeId: parsed.data.employeeId,
    yearMonth: parsed.data.yearMonth,
    expectedAmount: result.month.knownAmount,
    currency: result.month.currency,
  });

  return result;
}

/** Owner-only notes correction on applied/closed employer month cost rows. */
export async function updateAppliedEmployerMonthCostNotes(
  context: OrgContext,
  input: {
    readonly employeeId: string;
    readonly yearMonth: string;
    readonly notes: string | null;
    readonly changeAcknowledged: true;
  },
): Promise<EmployeeMonthCostRow> {
  assertMonthCostsGate();
  const { assertMonthOpenForRewrite } = await import('@/modules/month-close');
  const { assertPermission } = await import('@/shared/permissions/assert');
  const { PERMISSIONS } = await import('@/shared/permissions/catalog');

  assertPermission(context, PERMISSIONS.WORKFORCE_MANAGE);
  if (!isOrganizationOwner(context)) {
    throw new DomainRuleError(
      'Only the organization owner may correct applied month cost notes',
      'workforce.errors.ownerOnlyRetroactiveEdit',
    );
  }
  if (input.changeAcknowledged !== true) {
    throw new ValidationError([{ path: 'changeAcknowledged', message: 'Acknowledgment required' }]);
  }

  await assertMonthOpenForRewrite(context, input.yearMonth, input.changeAcknowledged);

  const existing = await findEmployeeMonthCostByEmployeeMonth(
    context.db,
    context.organizationId,
    input.employeeId,
    input.yearMonth,
  );
  if (!existing) throw new NotFoundError('Employee month cost');
  if (existing.status !== 'applied' && existing.status !== 'closed') {
    throw new DomainRuleError(
      'Only applied or closed month costs support notes-only correction',
      'workforce.errors.monthCostImmutable',
    );
  }

  const nextNotes = emptyToNull(input.notes);
  if ((existing.notes ?? null) === nextNotes) {
    throw new ValidationError([{ path: 'notes', message: 'Notes unchanged' }]);
  }

  const updated = await updateEmployeeMonthCostNotes(
    context.db,
    context.organizationId,
    existing.id,
    nextNotes,
  );
  if (!updated) throw new NotFoundError('Employee month cost');

  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.EMPLOYEE_MONTH_COST_ACTUAL_CORRECTED,
    entityType: 'employee_month_cost',
    entityId: updated.id,
    before: {
      correctionKind: 'owner_retroactive',
      notes: existing.notes,
    },
    after: {
      correctionKind: 'owner_retroactive',
      notes: updated.notes,
    },
  });

  return updated;
}

/** Explicit audited return to estimate-only effective cost. */
export async function returnMonthlyEmployerCostToEstimate(
  context: OrgContext,
  input: { readonly employeeId: string; readonly yearMonth: string; readonly note?: string | null },
): Promise<EmployeeMonthCostRow> {
  assertMonthCostsGate();
  await assertEmployeeMonthCostWritable(context, input.employeeId);

  const existing = await findEmployeeMonthCostByEmployeeMonth(
    context.db,
    context.organizationId,
    input.employeeId,
    input.yearMonth,
  );
  if (!existing) throw new NotFoundError('Employee month cost');

  const { month } = await correctMonthlyEmployerCostActual(context, {
    employeeId: input.employeeId,
    yearMonth: input.yearMonth,
    estimatedAmount: existing.estimatedAmount,
    actualAmount: null,
    correctionNote: input.note ?? 'Return to estimate',
    changeAcknowledged: true,
  });

  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.EMPLOYEE_MONTH_COST_RETURN_TO_ESTIMATE,
    entityType: 'employee_month_cost',
    entityId: month.id,
    after: { knownQuality: month.knownQuality },
  });

  return month;
}
