/** Sunday-first month grid used by the compact monthly attendance calendar. */

export const ATTENDANCE_WEEKDAY_KEYS = [
  'sun',
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
] as const;

export type AttendanceWeekdayKey = (typeof ATTENDANCE_WEEKDAY_KEYS)[number];

export interface SundayFirstMonthGrid {
  readonly yearMonth: string;
  readonly dayCount: number;
  /** 0 = Sunday … 6 = Saturday. */
  readonly leadingEmpty: number;
  readonly trailingEmpty: number;
}

function parseYearMonth(yearMonth: string): { year: number; month: number } {
  const [yearRaw, monthRaw] = yearMonth.split('-');
  return { year: Number(yearRaw), month: Number(monthRaw) };
}

/** Calendar pad so day 1 sits on its real weekday and Friday/Saturday stay last. */
export function sundayFirstMonthGrid(yearMonth: string): SundayFirstMonthGrid {
  const { year, month } = parseYearMonth(yearMonth);
  const dayCount = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const leadingEmpty = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const filled = leadingEmpty + dayCount;
  const trailingEmpty = (7 - (filled % 7)) % 7;
  return { yearMonth, dayCount, leadingEmpty, trailingEmpty };
}
