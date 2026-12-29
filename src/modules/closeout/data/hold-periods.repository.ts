import { and, eq, isNull } from 'drizzle-orm';
import { projectHoldPeriods } from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';

export async function openHoldPeriod(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly startedOn: string;
    readonly createdByUserId: string | null;
    readonly reason?: string | null;
  },
): Promise<void> {
  try {
    const [open] = await db
      .select({ id: projectHoldPeriods.id })
      .from(projectHoldPeriods)
      .where(
        and(
          eq(projectHoldPeriods.organizationId, input.organizationId),
          eq(projectHoldPeriods.projectId, input.projectId),
          isNull(projectHoldPeriods.endedOn),
        ),
      )
      .limit(1);
    if (open) return;
    await db.insert(projectHoldPeriods).values({
      organizationId: input.organizationId,
      projectId: input.projectId,
      startedOn: input.startedOn,
      reason: input.reason ?? null,
      createdByUserId: input.createdByUserId,
    });
  } catch {
    // Tables exist only after 0229. Missing tables must not block status updates.
  }
}

export async function closeOpenHoldPeriod(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  endedOn: string,
): Promise<void> {
  try {
    await db
      .update(projectHoldPeriods)
      .set({ endedOn, updatedAt: new Date() })
      .where(
        and(
          eq(projectHoldPeriods.organizationId, organizationId),
          eq(projectHoldPeriods.projectId, projectId),
          isNull(projectHoldPeriods.endedOn),
        ),
      );
  } catch {
    // Same as openHoldPeriod.
  }
}
