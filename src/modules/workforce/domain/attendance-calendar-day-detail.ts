/**
 * Calendar day workplace lines from recorded time entries.
 * Attendance without a project or work assignment stays unassigned —
 * never inferred from team membership, schedule, or estimates.
 */

import type { TimeApprovalStatus, TimeEntryKind } from './types';

export interface AttendanceCalendarWorkplaceSource {
  readonly kind: TimeEntryKind;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly timeCodeId: string | null;
  readonly timeCodeName: string | null;
  readonly hours: string | number;
  readonly approvalStatus: TimeApprovalStatus;
}

export interface AttendanceCalendarWorkplaceLine {
  readonly key: string;
  readonly name: string;
  readonly hours: number;
  readonly kind: 'project' | 'work';
}

export type AttendanceCalendarApprovalStatus = TimeApprovalStatus | 'awaiting' | 'missing';

function roundHours(value: number): number {
  return Math.round(value * 100) / 100;
}

function hoursNumber(raw: string | number): number {
  const value = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(value) ? value : 0;
}

export function hoursFromClockRange(
  clockInAt: Date | string | null | undefined,
  clockOutAt: Date | string | null | undefined,
): number | null {
  if (!clockInAt || !clockOutAt) return null;
  const start = clockInAt instanceof Date ? clockInAt.getTime() : new Date(clockInAt).getTime();
  const end = clockOutAt instanceof Date ? clockOutAt.getTime() : new Date(clockOutAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  return roundHours((end - start) / 3_600_000);
}

export function groupAttendanceCalendarWorkplaces(
  entries: readonly AttendanceCalendarWorkplaceSource[],
): AttendanceCalendarWorkplaceLine[] {
  const lines = new Map<string, AttendanceCalendarWorkplaceLine>();

  for (const entry of entries) {
    if (entry.kind === 'project') {
      const name = entry.projectName?.trim();
      if (!name) continue;
      const key = `project:${entry.projectId ?? name}`;
      const existing = lines.get(key);
      const hours = hoursNumber(entry.hours);
      if (existing) {
        lines.set(key, { ...existing, hours: roundHours(existing.hours + hours) });
      } else {
        lines.set(key, { key, name, hours: roundHours(hours), kind: 'project' });
      }
      continue;
    }

    const name = entry.timeCodeName?.trim();
    if (!name) continue;
    const key = `work:${entry.timeCodeId ?? name}`;
    const existing = lines.get(key);
    const hours = hoursNumber(entry.hours);
    if (existing) {
      lines.set(key, { ...existing, hours: roundHours(existing.hours + hours) });
    } else {
      lines.set(key, { key, name, hours: roundHours(hours), kind: 'work' });
    }
  }

  return [...lines.values()];
}

export function sumWorkplaceHours(lines: readonly AttendanceCalendarWorkplaceLine[]): number | null {
  if (lines.length === 0) return null;
  return roundHours(lines.reduce((sum, line) => sum + line.hours, 0));
}

export function rollupAttendanceCalendarApproval(
  entries: readonly Pick<AttendanceCalendarWorkplaceSource, 'approvalStatus'>[],
  attendanceRecorded: boolean,
): AttendanceCalendarApprovalStatus {
  if (entries.length === 0) return attendanceRecorded ? 'awaiting' : 'missing';
  const statuses = new Set(entries.map((entry) => entry.approvalStatus));
  if (statuses.has('returned')) return 'returned';
  if (statuses.has('draft')) return 'draft';
  if (statuses.has('submitted')) return 'submitted';
  return 'approved';
}

export function isAttendanceCalendarUnassigned(input: {
  readonly attendanceRecorded: boolean;
  readonly workplaces: readonly AttendanceCalendarWorkplaceLine[];
}): boolean {
  return input.attendanceRecorded && input.workplaces.length === 0;
}
