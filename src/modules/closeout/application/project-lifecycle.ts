import { AUDIT_ACTIONS, recordAuditEvent } from '@/shared/audit';
import type { OrgContext } from '@/shared/auth/context';
import { getAdminDb, withTransaction } from '@/shared/db';
import { DomainRuleError, NotFoundError } from '@/shared/errors';
import { hasPermission, assertPermission, assertSameOrganization } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { assertCanAccessProject, findProjectById } from '@/modules/projects';
import { collectCloseoutReadiness } from './collect-readiness';
import { parseOrThrow } from './parse';
import {
  assertCanClose,
  assertCanReopen,
  assertCloseoutEligibleWorkKind,
  assertReasonRequired,
  CLOSEOUT_ERROR_NOT_CLOSED,
} from '../domain/close-rules';
import {
  assertEndOnOrAfterStart,
  assertHandoverOnOrAfterExecution,
  assertIsoDate,
  assertNoActivityPeriodOverlap,
  CLOSEOUT_ERROR_ALREADY_FINANCIALLY_CLOSED,
  CLOSEOUT_ERROR_INVALID_END_DATE,
  CLOSEOUT_ERROR_NOT_EXECUTION_CLOSED,
} from '../domain/lifecycle';
import { buildCloseoutFinancialSnapshot } from '../domain/snapshot';
import type { CloseoutFinancialSnapshot } from '../domain/types';
import {
  findCloseoutByProject,
  insertCloseout,
  insertCloseoutEvent,
  updateCloseoutById,
} from '../data/closeout.repository';
import {
  closeOpenActivityPeriod,
  clearFinancialClose,
  findFinancialClose,
  insertActivityPeriod,
  listActivityPeriods,
  loadProjectLifecycleFields,
  nextActivityCycleNumber,
  patchCurrentActivityPeriodDates,
  updateProjectExecutionMirror,
  updateProjectHandoverOnly,
  upsertFinancialClose,
} from '../data/lifecycle.repository';
import {
  closeProjectSchema,
  correctCloseoutDatesSchema,
  financialCloseProjectSchema,
  handoverProjectSchema,
  reopenProjectSchema,
  type CloseProjectInput,
  type CorrectCloseoutDatesInput,
  type FinancialCloseProjectInput,
  type HandoverProjectInput,
  type ReopenProjectInput,
} from '../validation/schemas';

async function loadProject(context: OrgContext, projectId: string) {
  const project = await findProjectById(context.db, context.organizationId, projectId);
  if (!project) throw new NotFoundError('Project');
  assertSameOrganization(context, project, 'Project');
  await assertCanAccessProject(context, projectId);
  return project;
}

function assertClosePermission(context: OrgContext): void {
  assertPermission(context, PERMISSIONS.PROJECTS_CLOSE);
}

async function buildFreshSnapshot(
  context: OrgContext,
  projectId: string,
): Promise<CloseoutFinancialSnapshot> {
  const collected = await collectCloseoutReadiness(context, projectId);
  if (!collected.financials) {
    return {
      currency: 'ILS',
      capturedAt: new Date().toISOString(),
      unavailable: true,
      originalContract: null,
      currentContract: null,
      approvedChanges: null,
      actualCost: { amount: '0', currency: 'ILS' },
      remainingCommitments: { amount: '0', currency: 'ILS' },
      totalBilling: { amount: '0', currency: 'ILS' },
      paymentsReceived: { amount: '0', currency: 'ILS' },
      outstandingClient: { amount: '0', currency: 'ILS' },
      supplierOutstanding: { amount: '0', currency: 'ILS' },
      retentionHeld: null,
      expectedProfit: null,
      marginPercent: null,
      profitHidden: true,
    };
  }
  return buildCloseoutFinancialSnapshot(collected.financials, {
    canReadProfit: hasPermission(context, PERMISSIONS.PROJECT_PROFIT_READ),
    retentionHeld: collected.retentionHeld,
  });
}

function enrichSnapshot(
  snapshot: CloseoutFinancialSnapshot,
  meta: {
    executionEndDate: string;
    handoverDate: string | null;
    notes: string | null;
  },
): CloseoutFinancialSnapshot {
  return {
    ...snapshot,
    executionEndDate: meta.executionEndDate,
    handoverDate: meta.handoverDate,
    closeoutNotes: meta.notes,
  };
}

/** Complete execution (operational close). Replaces the legacy business-day close RPC. */
export async function completeProjectExecution(context: OrgContext, raw: CloseProjectInput) {
  assertClosePermission(context);
  const input = parseOrThrow(closeProjectSchema.safeParse(raw));
  const executionEndDate = assertIsoDate(input.executionEndDate);
  const reason = assertReasonRequired(input.reason);
  const handoverDate = input.handoverDate ? assertIsoDate(input.handoverDate) : null;
  const notes = input.notes?.trim() ?? null;

  const project = await loadProject(context, input.projectId);
  assertCloseoutEligibleWorkKind(project.workKind);
  assertEndOnOrAfterStart({ startDate: project.startDate, endDate: executionEndDate });
  assertHandoverOnOrAfterExecution({ executionEndDate, handoverDate });

  const collected = await collectCloseoutReadiness(context, project.id);
  const existing = await findCloseoutByProject(context.db, context.organizationId, project.id);
  assertCanClose({
    workKind: project.workKind,
    projectStatus: project.status,
    closeoutStatus: existing?.status ?? null,
    items: collected.items,
  });

  const snapshot = enrichSnapshot(await buildFreshSnapshot(context, project.id), {
    executionEndDate,
    handoverDate,
    notes,
  });

  return withTransaction(getAdminDb(), async (tx) => {
    const txContext = { ...context, db: tx };
    let closeout = existing;
    if (!closeout) {
      closeout = await insertCloseout(tx, {
        organizationId: context.organizationId,
        projectId: project.id,
        status: 'open',
      });
      await insertCloseoutEvent(tx, {
        organizationId: context.organizationId,
        closeoutId: closeout.id,
        projectId: project.id,
        eventKind: 'started',
        actorUserId: context.userId,
      });
    }

    const now = new Date();
  const updated = await updateCloseoutById(tx, context.organizationId, closeout.id, {
      status: 'closed',
      financialSnapshotJson: snapshot,
      closeReason: reason,
      closedAt: now,
      closedByUserId: context.userId,
    });
    if (!updated) throw new NotFoundError('Closeout');

    await updateProjectExecutionMirror(tx, context.organizationId, project.id, {
      status: 'completed',
      executionEndDate,
      handoverDate,
    });

    await closeOpenActivityPeriod(tx, context.organizationId, project.id, {
      executionCompletedOn: executionEndDate,
      handedOverOn: handoverDate,
      reason,
      notes,
      createdByUserId: context.userId,
      startedOn: project.startDate,
    });

    await insertCloseoutEvent(tx, {
      organizationId: context.organizationId,
      closeoutId: closeout.id,
      projectId: project.id,
      eventKind: 'closed',
      reason,
      snapshotJson: snapshot,
      actorUserId: context.userId,
    });

    await recordAuditEvent(txContext, {
      action: AUDIT_ACTIONS.CLOSEOUT_CLOSED,
      entityType: 'project_closeout',
      entityId: closeout.id,
      after: {
        projectId: project.id,
        status: 'closed',
        projectStatus: 'completed',
        reason,
        executionEndDate,
        handoverDate,
      },
    });

    const { captureBrandSnapshot } = await import('@/modules/branding');
    await captureBrandSnapshot(txContext, {
      entityType: 'closeout',
      entityId: closeout.id,
      projectId: project.id,
    });

    return updated;
  });
}

export async function recordProjectHandover(context: OrgContext, raw: HandoverProjectInput) {
  assertClosePermission(context);
  const input = parseOrThrow(handoverProjectSchema.safeParse(raw));
  const handoverDate = assertIsoDate(input.handoverDate);
  const project = await loadProject(context, input.projectId);
  assertCloseoutEligibleWorkKind(project.workKind);

  const lifecycle = await loadProjectLifecycleFields(context.db, context.organizationId, project.id);
  const executionEnd = lifecycle.executionCompletedOn ?? lifecycle.actualEndDate;
  if (!executionEnd) {
    throw new DomainRuleError('Complete execution before recording handover', CLOSEOUT_ERROR_NOT_EXECUTION_CLOSED);
  }
  assertHandoverOnOrAfterExecution({ executionEndDate: executionEnd, handoverDate });

  return withTransaction(context.db, async (tx) => {
    await updateProjectHandoverOnly(tx, context.organizationId, project.id, handoverDate);
    await patchCurrentActivityPeriodDates(tx, context.organizationId, project.id, {
      handedOverOn: handoverDate,
    });
    const closeout = await findCloseoutByProject(tx, context.organizationId, project.id);
    if (closeout) {
      await recordAuditEvent({ ...context, db: tx }, {
        action: AUDIT_ACTIONS.CLOSEOUT_HANDOVER_RECORDED,
        entityType: 'project_closeout',
        entityId: closeout.id,
        after: { projectId: project.id, handoverDate },
      });
    }
    return { handoverDate };
  });
}

export async function financiallyCloseProject(context: OrgContext, raw: FinancialCloseProjectInput) {
  assertClosePermission(context);
  const input = parseOrThrow(financialCloseProjectSchema.safeParse(raw));
  const closedOn = assertIsoDate(input.closedOn);
  const notes = input.notes?.trim() ?? null;
  const project = await loadProject(context, input.projectId);
  assertCloseoutEligibleWorkKind(project.workKind);

  if (project.status !== 'completed') {
    throw new DomainRuleError('Complete execution before financial close', CLOSEOUT_ERROR_NOT_EXECUTION_CLOSED);
  }

  const existingFinancial = await findFinancialClose(context.db, context.organizationId, project.id);
  if (existingFinancial && !input.confirmReplace) {
    throw new DomainRuleError('Project is already financially closed', CLOSEOUT_ERROR_ALREADY_FINANCIALLY_CLOSED);
  }

  const snapshot = await buildFreshSnapshot(context, project.id);

  return withTransaction(context.db, async (tx) => {
    const record = await upsertFinancialClose(tx, {
      organizationId: context.organizationId,
      projectId: project.id,
      closedOn,
      closedByUserId: context.userId,
      notes,
      snapshot,
      replaceActive: Boolean(input.confirmReplace),
      clearedByUserId: context.userId,
    });

    const closeout = await findCloseoutByProject(tx, context.organizationId, project.id);
    if (closeout) {
      await recordAuditEvent({ ...context, db: tx }, {
        action: AUDIT_ACTIONS.CLOSEOUT_FINANCIALLY_CLOSED,
        entityType: 'project_closeout',
        entityId: closeout.id,
        after: { projectId: project.id, closedOn, financiallyClosed: Boolean(record) },
      });
    }

    return record;
  });
}

export async function reopenProjectExecution(context: OrgContext, raw: ReopenProjectInput) {
  assertClosePermission(context);
  const input = parseOrThrow(reopenProjectSchema.safeParse(raw));
  const reason = assertReasonRequired(input.reason);
  const reopenDate = assertIsoDate(input.reopenDate);
  const project = await loadProject(context, input.projectId);
  const existing = await findCloseoutByProject(context.db, context.organizationId, project.id);
  assertCanReopen({
    projectStatus: project.status,
    closeoutStatus: existing?.status ?? null,
  });
  if (!existing) {
    throw new DomainRuleError('This project is not closed', CLOSEOUT_ERROR_NOT_CLOSED);
  }

  const lifecycle = await loadProjectLifecycleFields(context.db, context.organizationId, project.id);
  const priorSnapshot = existing.financialSnapshotJson;
  const periods = await listActivityPeriods(context.db, context.organizationId, project.id);
  const priorEnd = periods
    .map((period) => period.executionCompletedOn)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
  if (priorEnd && reopenDate <= priorEnd) {
    throw new DomainRuleError(
      'Reopen date must be after the previous execution end',
      CLOSEOUT_ERROR_INVALID_END_DATE,
    );
  }
  assertNoActivityPeriodOverlap(
    periods.map((period) => ({
      startedOn: period.startedOn,
      endedOn: period.executionCompletedOn,
      missingEndDate: period.missingEndDate,
    })),
    { startedOn: reopenDate, endedOn: null, missingEndDate: false },
  );

  return withTransaction(getAdminDb(), async (tx) => {
    const txContext = { ...context, db: tx };
    const updated = await updateCloseoutById(tx, context.organizationId, existing.id, {
      status: 'reopened',
      reopenReason: reason,
      reopenedAt: new Date(),
      reopenedByUserId: context.userId,
    });
    if (!updated) throw new NotFoundError('Closeout');

    await updateProjectExecutionMirror(tx, context.organizationId, project.id, {
      status: 'active',
      executionEndDate: null,
      clearOperationalEnd: true,
    });

    const cycleNumber = await nextActivityCycleNumber(tx, context.organizationId, project.id);
    await insertActivityPeriod(tx, {
      organizationId: context.organizationId,
      projectId: project.id,
      cycleNumber,
      startedOn: reopenDate,
      executionCompletedOn: null,
      handedOverOn: null,
      reason,
      notes: null,
      createdByUserId: context.userId,
      missingEndDate: false,
    });

    await insertCloseoutEvent(tx, {
      organizationId: context.organizationId,
      closeoutId: existing.id,
      projectId: project.id,
      eventKind: 'reopened',
      reason,
      snapshotJson: priorSnapshot,
      actorUserId: context.userId,
    });

    await clearFinancialClose(tx, context.organizationId, project.id, context.userId);

    await recordAuditEvent(txContext, {
      action: AUDIT_ACTIONS.CLOSEOUT_REOPENED,
      entityType: 'project_closeout',
      entityId: existing.id,
      after: {
        projectId: project.id,
        status: 'reopened',
        projectStatus: 'active',
        reason,
        reopenDate,
        preservedExecutionEndDate: lifecycle.actualEndDate,
      },
    });

    return updated;
  });
}

export async function correctCloseoutDates(context: OrgContext, raw: CorrectCloseoutDatesInput) {
  assertClosePermission(context);
  const input = parseOrThrow(correctCloseoutDatesSchema.safeParse(raw));
  const project = await loadProject(context, input.projectId);
  assertCloseoutEligibleWorkKind(project.workKind);

  const executionEndDate = input.executionEndDate
    ? assertIsoDate(input.executionEndDate)
    : undefined;
  const handoverDate =
    input.handoverDate === undefined
      ? undefined
      : input.handoverDate
        ? assertIsoDate(input.handoverDate)
        : null;

  if (executionEndDate) {
    assertEndOnOrAfterStart({ startDate: project.startDate, endDate: executionEndDate });
  }
  const lifecycle = await loadProjectLifecycleFields(context.db, context.organizationId, project.id);
  const effectiveExecution = executionEndDate ?? lifecycle.executionCompletedOn ?? lifecycle.actualEndDate;
  if (effectiveExecution && handoverDate) {
    assertHandoverOnOrAfterExecution({
      executionEndDate: effectiveExecution,
      handoverDate,
    });
  }

  const notes = input.notes === undefined ? undefined : input.notes?.trim() ?? null;

  return withTransaction(context.db, async (tx) => {
    const mirrorEnd =
      executionEndDate ?? lifecycle.executionCompletedOn ?? lifecycle.actualEndDate ?? null;
    if (executionEndDate || handoverDate !== undefined) {
      await updateProjectExecutionMirror(tx, context.organizationId, project.id, {
        status: project.status === 'active' ? 'active' : 'completed',
        executionEndDate: mirrorEnd,
        handoverDate,
      });
    }
    await patchCurrentActivityPeriodDates(tx, context.organizationId, project.id, {
      executionCompletedOn: executionEndDate,
      handedOverOn: handoverDate,
      notes,
    });

    const closeout = await findCloseoutByProject(tx, context.organizationId, project.id);
    if (closeout) {
      await recordAuditEvent({ ...context, db: tx }, {
        action: AUDIT_ACTIONS.CLOSEOUT_DATES_CORRECTED,
        entityType: 'project_closeout',
        entityId: closeout.id,
        after: {
          projectId: project.id,
          executionEndDate: executionEndDate ?? null,
          handoverDate: handoverDate ?? null,
        },
      });
    }

    return loadProjectLifecycleFields(tx, context.organizationId, project.id);
  });
}