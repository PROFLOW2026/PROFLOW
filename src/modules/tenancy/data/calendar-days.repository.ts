import { and, asc, eq } from 'drizzle-orm';
import { organizationCalendarDays } from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';

export interface OrganizationCalendarDayRecord {
  readonly id: string;
  readonly calendarDate: string;
  readonly kind: string;
  readonly name: string;
}

export async function listOrganizationCalendarDays(
  db: DbExecutor,
  organizationId: string,
): Promise<readonly OrganizationCalendarDayRecord[]> {
  try {
    return await db
      .select({
        id: organizationCalendarDays.id,
        calendarDate: organizationCalendarDays.calendarDate,
        kind: organizationCalendarDays.kind,
        name: organizationCalendarDays.name,
      })
      .from(organizationCalendarDays)
      .where(eq(organizationCalendarDays.organizationId, organizationId))
      .orderBy(asc(organizationCalendarDays.calendarDate));
  } catch {
    return [];
  }
}

export async function upsertOrganizationCalendarDay(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly calendarDate: string;
    readonly kind: 'holiday' | 'non_working' | 'working_override';
    readonly name: string;
    readonly createdByUserId: string | null;
  },
): Promise<OrganizationCalendarDayRecord | null> {
  try {
    const [existing] = await db
      .select({ id: organizationCalendarDays.id })
      .from(organizationCalendarDays)
      .where(
        and(
          eq(organizationCalendarDays.organizationId, input.organizationId),
          eq(organizationCalendarDays.calendarDate, input.calendarDate),
        ),
      )
      .limit(1);
    if (existing) {
      const [updated] = await db
        .update(organizationCalendarDays)
        .set({
          kind: input.kind,
          name: input.name,
          updatedAt: new Date(),
        })
        .where(eq(organizationCalendarDays.id, existing.id))
        .returning({
          id: organizationCalendarDays.id,
          calendarDate: organizationCalendarDays.calendarDate,
          kind: organizationCalendarDays.kind,
          name: organizationCalendarDays.name,
        });
      return updated ?? null;
    }
    const [inserted] = await db
      .insert(organizationCalendarDays)
      .values({
        organizationId: input.organizationId,
        calendarDate: input.calendarDate,
        kind: input.kind,
        name: input.name,
        createdByUserId: input.createdByUserId,
      })
      .returning({
        id: organizationCalendarDays.id,
        calendarDate: organizationCalendarDays.calendarDate,
        kind: organizationCalendarDays.kind,
        name: organizationCalendarDays.name,
      });
    return inserted ?? null;
  } catch {
    return null;
  }
}

export async function deleteOrganizationCalendarDay(
  db: DbExecutor,
  organizationId: string,
  calendarDate: string,
): Promise<boolean> {
  try {
    await db
      .delete(organizationCalendarDays)
      .where(
        and(
          eq(organizationCalendarDays.organizationId, organizationId),
          eq(organizationCalendarDays.calendarDate, calendarDate),
        ),
      );
    return true;
  } catch {
    return false;
  }
}
