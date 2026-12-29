'use server';

import { revalidatePath } from 'next/cache';
import { withOrgContext } from '@/shared/auth/session';
import { assertPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { ValidationError } from '@/shared/errors';
import {
  deleteOrganizationCalendarDay,
  listOrganizationCalendarDays,
  upsertOrganizationCalendarDay,
} from '../data/calendar-days.repository';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = new Set(['holiday', 'non_working', 'working_override']);

export async function listCalendarDaysAction() {
  return withOrgContext(async (context) => {
    assertPermission(context, PERMISSIONS.ORG_READ);
    return listOrganizationCalendarDays(context.db, context.organizationId);
  });
}

export async function saveCalendarDayAction(input: {
  readonly calendarDate: string;
  readonly kind: string;
  readonly name: string;
}) {
  return withOrgContext(async (context) => {
    assertPermission(context, PERMISSIONS.ORG_UPDATE);
    if (!ISO_DATE.test(input.calendarDate) || !KINDS.has(input.kind) || !input.name.trim()) {
      throw new ValidationError([{ path: 'calendarDate', message: 'Invalid calendar day' }]);
    }
    const saved = await upsertOrganizationCalendarDay(context.db, {
      organizationId: context.organizationId,
      calendarDate: input.calendarDate,
      kind: input.kind as 'holiday' | 'non_working' | 'working_override',
      name: input.name.trim(),
      createdByUserId: context.userId,
    });
    revalidatePath('/settings/calendar');
    return saved;
  });
}

export async function deleteCalendarDayAction(calendarDate: string) {
  return withOrgContext(async (context) => {
    assertPermission(context, PERMISSIONS.ORG_UPDATE);
    const deleted = await deleteOrganizationCalendarDay(
      context.db,
      context.organizationId,
      calendarDate,
    );
    revalidatePath('/settings/calendar');
    return deleted;
  });
}
