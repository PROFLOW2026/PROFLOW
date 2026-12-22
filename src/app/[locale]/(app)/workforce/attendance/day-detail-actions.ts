'use server';

import { getAttendanceCalendarDayDetail } from '@/modules/workforce/application/attendance-calendar-day-detail';
import type { AttendanceCalendarDayDetail } from '@/modules/workforce/application/attendance-calendar-day-detail';
import { withOrgContext } from '@/shared/auth/session';

export async function loadAttendanceCalendarDayDetailAction(input: {
  readonly employeeId: string;
  readonly workDate: string;
}): Promise<{ ok: true; detail: AttendanceCalendarDayDetail } | { ok: false }> {
  try {
    const detail = await withOrgContext((context) => getAttendanceCalendarDayDetail(context, input));
    return { ok: true, detail };
  } catch {
    return { ok: false };
  }
}
