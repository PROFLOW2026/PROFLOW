import { describe, expect, it } from 'vitest';
import {
  groupAttendanceCalendarWorkplaces,
  isAttendanceCalendarUnassigned,
  rollupAttendanceCalendarApproval,
  sumWorkplaceHours,
} from '@/modules/workforce/domain/attendance-calendar-day-detail';

describe('attendance calendar day workplaces', () => {
  it('groups hours by project and keeps non-project work names', () => {
    const lines = groupAttendanceCalendarWorkplaces([
      {
        kind: 'project',
        projectId: 'p1',
        projectName: 'מגדל א',
        timeCodeId: null,
        timeCodeName: null,
        hours: '3.5',
        approvalStatus: 'approved',
      },
      {
        kind: 'project',
        projectId: 'p1',
        projectName: 'מגדל א',
        timeCodeId: null,
        timeCodeName: null,
        hours: '1.25',
        approvalStatus: 'submitted',
      },
      {
        kind: 'project',
        projectId: 'p2',
        projectName: 'מגדל ב',
        timeCodeId: null,
        timeCodeName: null,
        hours: 2,
        approvalStatus: 'approved',
      },
      {
        kind: 'non_project',
        projectId: null,
        projectName: null,
        timeCodeId: 'c1',
        timeCodeName: 'מחסן',
        hours: '1',
        approvalStatus: 'draft',
      },
    ]);

    expect(lines).toEqual([
      { key: 'project:p1', name: 'מגדל א', hours: 4.75, kind: 'project' },
      { key: 'project:p2', name: 'מגדל ב', hours: 2, kind: 'project' },
      { key: 'work:c1', name: 'מחסן', hours: 1, kind: 'work' },
    ]);
    expect(sumWorkplaceHours(lines)).toBe(7.75);
  });

  it('marks recorded attendance without assignment as unassigned and does not invent a project', () => {
    const lines = groupAttendanceCalendarWorkplaces([
      {
        kind: 'project',
        projectId: 'p1',
        projectName: '   ',
        timeCodeId: null,
        timeCodeName: null,
        hours: '8',
        approvalStatus: 'approved',
      },
    ]);
    expect(lines).toEqual([]);
    expect(isAttendanceCalendarUnassigned({ attendanceRecorded: true, workplaces: lines })).toBe(true);
    expect(isAttendanceCalendarUnassigned({ attendanceRecorded: false, workplaces: lines })).toBe(false);
  });

  it('rolls approval from recorded time entries', () => {
    expect(rollupAttendanceCalendarApproval([], true)).toBe('awaiting');
    expect(rollupAttendanceCalendarApproval([], false)).toBe('missing');
    expect(
      rollupAttendanceCalendarApproval(
        [{ approvalStatus: 'approved' }, { approvalStatus: 'submitted' }],
        true,
      ),
    ).toBe('submitted');
  });
});
