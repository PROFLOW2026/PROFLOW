import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import {
  projectActivityPeriods,
  projectFinancialClose,
  projects,
} from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';
import type { CloseoutFinancialSnapshot } from '../domain/types';
import {
  assertProjectActivityPeriodsReady,
  assertProjectExecutionColumnsReady,
  assertProjectFinancialCloseReady,
  isMissingLifecycleDbError,
  isProjectExecutionColumnsReady,
} from './lifecycle-schema';
import { DomainRuleError } from '@/shared/errors';

export interface ProjectLifecycleFields {
  readonly executionCompletedOn: string | null;
  readonly handedOverOn: string | null;
  readonly actualEndDate: string | null;
}

export interface ActivityPeriodRecord {
  readonly id: string;
  readonly cycleNumber: number;
  readonly startedOn: string | null;
  readonly executionCompletedOn: string | null;
  readonly handedOverOn: string | null;
  readonly missingEndDate: boolean;
  readonly reason: string | null;
  readonly notes: string | null;
}

export interface FinancialCloseRecord {
  readonly id: string;
  readonly closedOn: string;
  readonly notes: string | null;
  readonly snapshot: CloseoutFinancialSnapshot;
}

export async function loadProjectLifecycleFields(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<ProjectLifecycleFields> {
  const colsReady = await isProjectExecutionColumnsReady(db);
  if (!colsReady) {
    const [row] = await db
      .select({ actualEndDate: projects.actualEndDate })
      .from(projects)
      .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
      .limit(1);
    return {
      executionCompletedOn: row?.actualEndDate ?? null,
      handedOverOn: null,
      actualEndDate: row?.actualEndDate ?? null,
    };
  }

  const [row] = await db
    .select({
      executionCompletedOn: projects.executionCompletedOn,
      handedOverOn: projects.handedOverOn,
      actualEndDate: projects.actualEndDate,
    })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
    .limit(1);

  return {
    executionCompletedOn: row?.executionCompletedOn ?? row?.actualEndDate ?? null,
    handedOverOn: row?.handedOverOn ?? null,
    actualEndDate: row?.actualEndDate ?? null,
  };
}

export async function updateProjectExecutionMirror(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  input: {
    readonly status: 'active' | 'completed';
    readonly executionEndDate: string | null;
    readonly handoverDate?: string | null;
    readonly clearOperationalEnd?: boolean;
  },
): Promise<void> {
  await assertProjectExecutionColumnsReady(db);
  const patch: Record<string, unknown> = {
    status: input.status,
    updatedAt: new Date(),
  };

  if (input.clearOperationalEnd) {
    patch.actualEndDate = null;
    patch.executionCompletedOn = null;
    patch.handedOverOn = null;
  } else if (input.executionEndDate) {
    patch.actualEndDate = input.executionEndDate;
    patch.executionCompletedOn = input.executionEndDate;
    if (input.handoverDate !== undefined) {
      patch.handedOverOn = input.handoverDate;
    }
  }

  await db
    .update(projects)
    .set(patch)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)));
}

export async function updateProjectHandoverOnly(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  handoverDate: string,
): Promise<void> {
  await assertProjectExecutionColumnsReady(db);
  await db
    .update(projects)
    .set({ handedOverOn: handoverDate, updatedAt: new Date() })
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)));
}

export async function listActivityPeriods(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<readonly ActivityPeriodRecord[]> {
  await assertProjectActivityPeriodsReady(db);
  try {
    const rows = await db
      .select({
        id: projectActivityPeriods.id,
        cycleNumber: projectActivityPeriods.cycleNumber,
        startedOn: projectActivityPeriods.startedOn,
        executionCompletedOn: projectActivityPeriods.executionCompletedOn,
        handedOverOn: projectActivityPeriods.handedOverOn,
        missingEndDate: projectActivityPeriods.missingEndDate,
        reason: projectActivityPeriods.reason,
        notes: projectActivityPeriods.notes,
      })
      .from(projectActivityPeriods)
      .where(
        and(
          eq(projectActivityPeriods.organizationId, organizationId),
          eq(projectActivityPeriods.projectId, projectId),
        ),
      )
      .orderBy(desc(projectActivityPeriods.cycleNumber));
    return rows;
  } catch (error) {
    if (isMissingLifecycleDbError(error)) return [];
    throw error;
  }
}

export async function nextActivityCycleNumber(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<number> {
  await assertProjectActivityPeriodsReady(db);
  try {
    const [row] = await db
      .select({ maxCycle: sql<number>`coalesce(max(${projectActivityPeriods.cycleNumber}), 0)` })
      .from(projectActivityPeriods)
      .where(
        and(
          eq(projectActivityPeriods.organizationId, organizationId),
          eq(projectActivityPeriods.projectId, projectId),
        ),
      );
    return (row?.maxCycle ?? 0) + 1;
  } catch (error) {
    throw error;
  }
}

export async function insertActivityPeriod(
  db: DbExecutor,
  input: {
    organizationId: string;
    projectId: string;
    cycleNumber: number;
    startedOn: string | null;
    executionCompletedOn: string | null;
    handedOverOn: string | null;
    reason: string | null;
    notes: string | null;
    createdByUserId: string;
    missingEndDate?: boolean;
  },
): Promise<void> {
  await assertProjectActivityPeriodsReady(db);
  await db.insert(projectActivityPeriods).values({
    organizationId: input.organizationId,
    projectId: input.projectId,
    cycleNumber: input.cycleNumber,
    startedOn: input.startedOn,
    executionCompletedOn: input.executionCompletedOn,
    handedOverOn: input.handedOverOn,
    missingEndDate: input.missingEndDate ?? false,
    reason: input.reason,
    notes: input.notes,
    createdByUserId: input.createdByUserId,
  });
}

export async function closeOpenActivityPeriod(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  input: {
    executionCompletedOn: string;
    handedOverOn: string | null;
    reason: string | null;
    notes: string | null;
    createdByUserId: string;
    startedOn?: string | null;
  },
): Promise<void> {
  await assertProjectActivityPeriodsReady(db);
  try {
    const [open] = await db
      .select({ id: projectActivityPeriods.id })
      .from(projectActivityPeriods)
      .where(
        and(
          eq(projectActivityPeriods.organizationId, organizationId),
          eq(projectActivityPeriods.projectId, projectId),
          sql`${projectActivityPeriods.executionCompletedOn} is null`,
          sql`${projectActivityPeriods.missingEndDate} = false`,
        ),
      )
      .orderBy(desc(projectActivityPeriods.cycleNumber))
      .limit(1);

    if (open) {
      await db
        .update(projectActivityPeriods)
        .set({
          executionCompletedOn: input.executionCompletedOn,
          handedOverOn: input.handedOverOn,
          missingEndDate: false,
          reason: input.reason,
          notes: input.notes,
          updatedAt: new Date(),
        })
        .where(eq(projectActivityPeriods.id, open.id));
      return;
    }

    const cycleNumber = await nextActivityCycleNumber(db, organizationId, projectId);
    await insertActivityPeriod(db, {
      organizationId,
      projectId,
      cycleNumber,
      startedOn: input.startedOn ?? null,
      executionCompletedOn: input.executionCompletedOn,
      handedOverOn: input.handedOverOn,
      reason: input.reason,
      notes: input.notes,
      createdByUserId: input.createdByUserId,
      missingEndDate: false,
    });
  } catch (error) {
    throw error;
  }
}

export async function patchCurrentActivityPeriodDates(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  patch: {
    executionCompletedOn?: string;
    handedOverOn?: string | null;
    notes?: string | null;
  },
): Promise<void> {
  await assertProjectActivityPeriodsReady(db);
  try {
    const [current] = await db
      .select({ id: projectActivityPeriods.id })
      .from(projectActivityPeriods)
      .where(
        and(
          eq(projectActivityPeriods.organizationId, organizationId),
          eq(projectActivityPeriods.projectId, projectId),
        ),
      )
      .orderBy(desc(projectActivityPeriods.cycleNumber))
      .limit(1);
    if (!current) return;
    await db
      .update(projectActivityPeriods)
      .set({
        ...(patch.executionCompletedOn !== undefined
          ? { executionCompletedOn: patch.executionCompletedOn, missingEndDate: false }
          : {}),
        ...(patch.handedOverOn !== undefined ? { handedOverOn: patch.handedOverOn } : {}),
        ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
        updatedAt: new Date(),
      })
      .where(eq(projectActivityPeriods.id, current.id));
  } catch (error) {
    throw error;
  }
}

export async function findFinancialClose(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<FinancialCloseRecord | null> {
  await assertProjectFinancialCloseReady(db);
  try {
    const [row] = await db
      .select({
        id: projectFinancialClose.id,
        closedOn: projectFinancialClose.closedOn,
        notes: projectFinancialClose.notes,
        snapshot: projectFinancialClose.snapshot,
      })
      .from(projectFinancialClose)
      .where(
        and(
          eq(projectFinancialClose.organizationId, organizationId),
          eq(projectFinancialClose.projectId, projectId),
          isNull(projectFinancialClose.clearedAt),
        ),
      )
      .limit(1);
    if (!row) return null;
    return {
      id: row.id,
      closedOn: row.closedOn,
      notes: row.notes,
      snapshot: row.snapshot as CloseoutFinancialSnapshot,
    };
  } catch (error) {
    if (isMissingLifecycleDbError(error)) return null;
    throw error;
  }
}

export async function upsertFinancialClose(
  db: DbExecutor,
  input: {
    organizationId: string;
    projectId: string;
    closedOn: string;
    closedByUserId: string;
    notes: string | null;
    snapshot: CloseoutFinancialSnapshot;
    replaceActive?: boolean;
    clearedByUserId?: string;
  },
): Promise<FinancialCloseRecord> {
  await assertProjectFinancialCloseReady(db);
  const existing = await findFinancialClose(db, input.organizationId, input.projectId);
  if (existing) {
    if (!input.replaceActive) {
      throw new DomainRuleError(
        'Project is already financially closed',
        'closeout.errors.alreadyFinanciallyClosed',
      );
    }
    await clearFinancialClose(
      db,
      input.organizationId,
      input.projectId,
      input.clearedByUserId ?? input.closedByUserId,
    );
  }

  const [row] = await db
    .insert(projectFinancialClose)
    .values({
      organizationId: input.organizationId,
      projectId: input.projectId,
      closedOn: input.closedOn,
      closedByUserId: input.closedByUserId,
      notes: input.notes,
      snapshot: input.snapshot,
    })
    .returning();
  if (!row) {
    throw new DomainRuleError(
      'Financial close was not saved',
      'closeout.errors.lifecycleWriteFailed',
    );
  }
  return {
    id: row.id,
    closedOn: row.closedOn,
    notes: row.notes,
    snapshot: row.snapshot as CloseoutFinancialSnapshot,
  };
}

export async function clearFinancialClose(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  clearedByUserId: string,
): Promise<void> {
  await assertProjectFinancialCloseReady(db);
  await db
    .update(projectFinancialClose)
    .set({
      clearedAt: new Date(),
      clearedByUserId,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(projectFinancialClose.organizationId, organizationId),
        eq(projectFinancialClose.projectId, projectId),
        isNull(projectFinancialClose.clearedAt),
      ),
    );
}