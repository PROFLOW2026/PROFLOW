import { eq } from 'drizzle-orm';
import { projectActivityPeriods, projectHoldPeriods, projects } from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';
import type { ActivityPeriod, HoldPeriod } from '../domain/project-activity-period';
import { isProjectEligibleForAllocationInYearMonth } from '../domain/project-activity-period';
import { isProjectEligibleInYearMonth } from '../domain/project-eligible-in-month';

export async function loadActivityPeriodsByProject(
  db: DbExecutor,
  organizationId: string,
  projectIds: readonly string[],
): Promise<Map<string, ActivityPeriod[]>> {
  const map = new Map<string, ActivityPeriod[]>();
  if (projectIds.length === 0) return map;
  try {
    const rows = await db
      .select({
        projectId: projectActivityPeriods.projectId,
        startedOn: projectActivityPeriods.startedOn,
        endedOn: projectActivityPeriods.executionCompletedOn,
        missingEndDate: projectActivityPeriods.missingEndDate,
      })
      .from(projectActivityPeriods)
      .where(eq(projectActivityPeriods.organizationId, organizationId));
    for (const row of rows) {
      if (!projectIds.includes(row.projectId)) continue;
      const list = map.get(row.projectId) ?? [];
      list.push({
        startedOn: row.startedOn,
        endedOn: row.endedOn,
        missingEndDate: row.missingEndDate,
      });
      map.set(row.projectId, list);
    }
    return map;
  } catch (error) {
    const code = (error as { code?: string }).code;
    const message = String((error as { message?: string }).message ?? '');
    // Pre-0229 read compatibility: allocation falls back to project start/end dates.
    if (code === '42P01' || /relation .+ does not exist/i.test(message)) {
      return map;
    }
    throw error;
  }
}

export async function loadHoldPeriodsByProject(
  db: DbExecutor,
  organizationId: string,
  projectIds: readonly string[],
): Promise<Map<string, HoldPeriod[]>> {
  const map = new Map<string, HoldPeriod[]>();
  if (projectIds.length === 0) return map;
  try {
    const rows = await db
      .select({
        projectId: projectHoldPeriods.projectId,
        startedOn: projectHoldPeriods.startedOn,
        endedOn: projectHoldPeriods.endedOn,
      })
      .from(projectHoldPeriods)
      .where(eq(projectHoldPeriods.organizationId, organizationId));
    for (const row of rows) {
      if (!projectIds.includes(row.projectId)) continue;
      const list = map.get(row.projectId) ?? [];
      list.push({ startedOn: row.startedOn, endedOn: row.endedOn });
      map.set(row.projectId, list);
    }
    return map;
  } catch (error) {
    const code = (error as { code?: string }).code;
    const message = String((error as { message?: string }).message ?? '');
    if (code === '42P01' || /relation .+ does not exist/i.test(message)) {
      return map;
    }
    throw error;
  }
}

export async function listAllocationEligibleProjectIds(input: {
  readonly db: DbExecutor;
  readonly organizationId: string;
  readonly yearMonth: string;
  readonly currency: string;
  readonly hadWorkByProject?: ReadonlyMap<string, boolean>;
  readonly basis: 'labor' | 'other';
}): Promise<string[]> {
  const projectRows = await input.db
    .select({
      id: projects.id,
      currency: projects.currency,
      status: projects.status,
      startDate: projects.startDate,
      actualEndDate: projects.actualEndDate,
      targetEndDate: projects.targetEndDate,
    })
    .from(projects)
    .where(eq(projects.organizationId, input.organizationId));

  const ids = projectRows
    .filter((row) => row.status !== 'draft')
    .filter((row) => (row.currency ?? input.currency).toUpperCase() === input.currency.toUpperCase())
    .map((row) => row.id);
  const periods = await loadActivityPeriodsByProject(input.db, input.organizationId, ids);
  const holds = await loadHoldPeriodsByProject(input.db, input.organizationId, ids);

  return projectRows
    .filter((row) => ids.includes(row.id))
    .filter((row) => {
      const stored = periods.get(row.id);
      if (stored && stored.length > 0) {
        return isProjectEligibleForAllocationInYearMonth({
          periods: stored,
          holds: holds.get(row.id) ?? [],
          yearMonth: input.yearMonth,
          hadWorkInMonth: input.hadWorkByProject?.get(row.id) ?? false,
          basis: input.basis,
        });
      }
      if ((row.status === 'completed' || row.status === 'archived') && !row.actualEndDate) {
        return false;
      }
      return isProjectEligibleInYearMonth(row, input.yearMonth);
    })
    .map((row) => row.id);
}
