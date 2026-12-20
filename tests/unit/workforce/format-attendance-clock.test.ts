import { describe, expect, it } from 'vitest';
import { formatAttendanceClockTime } from '@/modules/workforce/domain/format-attendance-clock';

describe('formatAttendanceClockTime', () => {
  it('shows Israel winter wall time for a stored 07:00 instant', () => {
    const stored = new Date('2026-01-15T05:00:00.000Z');
    expect(formatAttendanceClockTime(stored, 'he-IL', 'Asia/Jerusalem')).toMatch(/07:00/);
  });

  it('shows Israel summer wall time without a second conversion', () => {
    const stored = new Date('2026-07-15T04:00:00.000Z');
    expect(formatAttendanceClockTime(stored, 'he-IL', 'Asia/Jerusalem')).toMatch(/07:00/);
  });

  it('falls back to Asia/Jerusalem when the organization zone is missing', () => {
    const stored = new Date('2026-01-15T05:00:00.000Z');
    expect(formatAttendanceClockTime(stored, 'en', null)).toMatch(/07:00/);
  });
});
