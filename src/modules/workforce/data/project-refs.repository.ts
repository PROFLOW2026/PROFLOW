import { and, asc, eq, isNull, or } from 'drizzle-orm';
import { phases, projects, workPackages } from '@drizzle/schema';
import { isEligibleForRoutineWorkPicker } from '@/modules/closeout/domain/lifecycle';
import type { DbExecutor } from '@/shared/db/types';
import { todayInTimeZone } from '@/shared/dates';

export async function findProjectById(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<{
  id: string;
  name: string;
  currency: string | null;
  archivedAt: Date | null;
  startDate: string | null;
  actualEndDate: string | null;
} | null> {
  const [row] = await db
    .select({
      id: projects.id,
      name: projects.name,
      currency: projects.currency,
      archivedAt: projects.archivedAt,
      startDate: projects.startDate,
      actualEndDate: projects.actualEndDate,
    })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.organizationId, organizationId)))
    .limit(1);

  return row ?? null;
}

export async function listActiveProjects(
  db: DbExecutor,
  organizationId: string,
  timeZone: string,
): Promise<{ id: string; name: string }[]> {
  const asOfDate = todayInTimeZone(timeZone);
  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      status: projects.status,
      actualEndDate: projects.actualEndDate,
    })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        isNull(projects.archivedAt),
        or(eq(projects.status, 'active'), eq(projects.status, 'on_hold')),
      ),
    )
    .orderBy(asc(projects.name));

  return rows.filter((row) =>
    isEligibleForRoutineWorkPicker({
      status: row.status,
      executionEndDate: row.actualEndDate,
      asOfDate,
    }),
  );
}

/** Routine time logging uses the work date. The end day itself stays eligible. */
export async function listProjectsForWorkDate(
  db: DbExecutor,
  organizationId: string,
  workDate: string,
): Promise<{ id: string; name: string }[]> {
  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      status: projects.status,
      startDate: projects.startDate,
      actualEndDate: projects.actualEndDate,
      archivedAt: projects.archivedAt,
    })
    .from(projects)
    .where(eq(projects.organizationId, organizationId))
    .orderBy(asc(projects.name));

  return rows
    .filter((row) => {
      if (row.startDate && row.startDate > workDate) return false;
      if (row.actualEndDate && workDate > row.actualEndDate) return false;
      if (row.status === 'draft' || row.status === 'cancelled') return false;
      if ((row.status === 'active' || row.status === 'on_hold') && row.archivedAt == null) {
        return isEligibleForRoutineWorkPicker({
          status: row.status,
          executionEndDate: row.actualEndDate,
          asOfDate: workDate,
        });
      }
      return Boolean(row.actualEndDate && workDate <= row.actualEndDate);
    })
    .map((row) => ({ id: row.id, name: row.name }));
}

export async function findDefaultWorkPackage(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<{ id: string; name: string } | null> {
  const [row] = await db
    .select({ id: workPackages.id, name: workPackages.name })
    .from(workPackages)
    .where(
      and(
        eq(workPackages.organizationId, organizationId),
        eq(workPackages.projectId, projectId),
        eq(workPackages.isDefault, true),
        isNull(workPackages.archivedAt),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function findWorkPackageById(
  db: DbExecutor,
  organizationId: string,
  workPackageId: string,
): Promise<{ id: string; projectId: string; name: string } | null> {
  const [row] = await db
    .select({ id: workPackages.id, projectId: workPackages.projectId, name: workPackages.name })
    .from(workPackages)
    .where(
      and(eq(workPackages.id, workPackageId), eq(workPackages.organizationId, organizationId), isNull(workPackages.archivedAt)),
    )
    .limit(1);

  return row ?? null;
}

export async function listWorkPackagesByProject(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<{ id: string; name: string; isDefault: boolean }[]> {
  const rows = await db
    .select({ id: workPackages.id, name: workPackages.name, isDefault: workPackages.isDefault })
    .from(workPackages)
    .where(
      and(
        eq(workPackages.organizationId, organizationId),
        eq(workPackages.projectId, projectId),
        isNull(workPackages.archivedAt),
      ),
    )
    .orderBy(asc(workPackages.sortOrder), asc(workPackages.name));

  return rows;
}

export async function findPhaseById(
  db: DbExecutor,
  organizationId: string,
  phaseId: string,
): Promise<{ id: string; projectId: string; workPackageId: string; name: string } | null> {
  const [row] = await db
    .select({
      id: phases.id,
      projectId: phases.projectId,
      workPackageId: phases.workPackageId,
      name: phases.name,
    })
    .from(phases)
    .where(and(eq(phases.id, phaseId), eq(phases.organizationId, organizationId), isNull(phases.archivedAt)))
    .limit(1);

  return row ?? null;
}

export async function listPhasesByWorkPackage(
  db: DbExecutor,
  organizationId: string,
  workPackageId: string,
): Promise<{ id: string; name: string }[]> {
  const rows = await db
    .select({ id: phases.id, name: phases.name })
    .from(phases)
    .where(
      and(eq(phases.organizationId, organizationId), eq(phases.workPackageId, workPackageId), isNull(phases.archivedAt)),
    )
    .orderBy(asc(phases.sortOrder), asc(phases.name));

  return rows;
}
