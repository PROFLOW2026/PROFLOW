/**
 * On-demand attendance calendar day detail.
 * Loads one employee + one work date from existing attendance and time entries.
 */

import type { OrgContext } from '@/shared/auth/context';
import { businessDate, type BusinessDate } from '@/shared/dates';
import { AuthorizationError, DomainRuleError, NotFoundError, ValidationError } from '@/shared/errors';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { canViewAttendance, canManageAttendanceRecords } from './attendance';
import { listAttendanceOutcomesInRange } from './attendance-outcomes';
import { listAttendanceDays } from '../data/attendance.repository';
import { findEmployeeById, findEmployeeByUserId } from '../data/employees.repository';
import { listTimeEntries } from '../data/time-entries.repository';
import {
  groupAttendanceCalendarWorkplaces,
  hoursFromClockRange,
  isAttendanceCalendarUnassigned,
  rollupAttendanceCalendarApproval,
  sumWorkplaceHours,
  type AttendanceCalendarApprovalStatus,
  type AttendanceCalendarWorkplaceLine,
} from '../domain/attendance-calendar-day-detail';
import type { AttendanceDayStatus } from '../domain/attendance';

const WORK_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface AttendanceCalendarDayDetail {
  readonly employeeId: string;
  readonly employeeName: string;
  readonly workDate: string;
  readonly dayId: string | null;
  readonly attendanceStatus: AttendanceDayStatus | null;
  readonly approvalStatus: AttendanceCalendarApprovalStatus;
  readonly clockInAt: string | null;
  readonly clockOutAt: string | null;
  readonly totalHours: number | null;
  readonly workplaces: readonly AttendanceCalendarWorkplaceLine[];
  readonly unassigned: boolean;
  readonly outcome: 'worked' | 'not_worked' | null;
  readonly absenceCompensation: 'paid' | 'unpaid' | null;
  readonly canManage: boolean;
}

function canReadOrgAttendance(context: OrgContext): boolean {
  return (
    hasPermission(context, PERMISSIONS.ATTENDANCE_MANAGE) ||
    hasPermission(context, PERMISSIONS.ATTENDANCE_READ)
  );
}

function canReadDayTimeEntries(context: OrgContext): boolean {
  return (
    hasPermission(context, PERMISSIONS.TIME_MANAGE) ||
    hasPermission(context, PERMISSIONS.TIME_APPROVE) ||
    hasPermission(context, PERMISSIONS.WORKFORCE_READ)
  );
}

function toIso(value: Date | string | null | undefined): string | null {
  if (value == null || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export async function getAttendanceCalendarDayDetail(
  context: OrgContext,
  input: { readonly employeeId: string; readonly workDate: string },
): Promise<AttendanceCalendarDayDetail> {
  if (!canViewAttendance(context)) {
    throw new AuthorizationError('attendance.read | attendance.manage | attendance.self');
  }

  const employeeId = input.employeeId.trim();
  const workDateRaw = input.workDate.trim();
  if (!employeeId || !WORK_DATE_PATTERN.test(workDateRaw)) {
    throw new ValidationError([{ path: 'workDate', message: 'Invalid attendance day' }]);
  }
  const workDate = businessDate(workDateRaw);

  if (!canReadOrgAttendance(context)) {
    const linked = await findEmployeeByUserId(context.db, context.organizationId, context.userId);
    if (!linked || linked.archivedAt) {
      throw new DomainRuleError(
        'Signed-in user is not linked to an employee',
        'workforce.errors.noLinkedEmployee',
      );
    }
    if (linked.id !== employeeId) {
      throw new DomainRuleError(
        'Attendance self scope is limited to the linked employee',
        'workforce.errors.attendanceSelfScope',
      );
    }
  }

  const employee = await findEmployeeById(context.db, context.organizationId, employeeId);
  if (!employee || employee.archivedAt) throw new NotFoundError('Employee');

  const days = await listAttendanceDays(context.db, context.organizationId, {
    employeeId,
    fromDate: workDate,
    toDate: workDate,
    status: 'all',
  });
  const day = days.find((row) => row.status !== 'void') ?? days[0] ?? null;

  const timeEntries = canReadDayTimeEntries(context)
    ? await listTimeEntries(context.db, context.organizationId, {
        employeeId,
        fromDate: workDate,
        toDate: workDate,
        status: 'recorded',
        includeArchived: false,
      })
    : [];

  const workplaces = groupAttendanceCalendarWorkplaces(timeEntries);
  const assignedHours = sumWorkplaceHours(workplaces);
  const clockHours = hoursFromClockRange(day?.clockInAt ?? null, day?.clockOutAt ?? null);

  let outcome: AttendanceCalendarDayDetail['outcome'] = null;
  let absenceCompensation: AttendanceCalendarDayDetail['absenceCompensation'] = null;
  if (canManageAttendanceRecords(context)) {
    const outcomes = await listAttendanceOutcomesInRange(context, {
      fromDate: workDate as BusinessDate,
      toDate: workDate as BusinessDate,
      employeeId,
    });
    const match = outcomes[0];
    if (match) {
      outcome = match.outcome;
      absenceCompensation = match.absenceCompensation;
    }
  }

  return {
    employeeId,
    employeeName: employee.name,
    workDate,
    dayId: day?.id ?? null,
    attendanceStatus: day?.status ?? null,
    approvalStatus: rollupAttendanceCalendarApproval(timeEntries, day != null),
    clockInAt: toIso(day?.clockInAt ?? null),
    clockOutAt: toIso(day?.clockOutAt ?? null),
    totalHours: assignedHours ?? clockHours,
    workplaces,
    unassigned: isAttendanceCalendarUnassigned({
      attendanceRecorded: day != null,
      workplaces,
    }),
    outcome,
    absenceCompensation,
    canManage: canManageAttendanceRecords(context),
  };
}
