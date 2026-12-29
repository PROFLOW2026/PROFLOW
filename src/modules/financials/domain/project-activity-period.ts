/**
 * Activity-period eligibility.
 * The end day is an inclusive activity day.
 * Missing historical dates are not invented.
 * A full hold month with no work does not create labor-based allocation by itself.
 */

export interface ActivityPeriod {
  readonly startedOn: string | null;
  readonly endedOn: string | null;
  readonly missingEndDate: boolean;
}

export interface HoldPeriod {
  readonly startedOn: string;
  readonly endedOn: string | null;
}

function monthBounds(yearMonth: string): { start: string; end: string } {
  const year = Number(yearMonth.slice(0, 4));
  const month = Number(yearMonth.slice(5, 7));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    start: `${yearMonth}-01`,
    end: `${yearMonth}-${String(lastDay).padStart(2, '0')}`,
  };
}

export function activityPeriodOverlapsYearMonth(
  period: ActivityPeriod,
  yearMonth: string,
): boolean | 'missing_date' {
  if (period.missingEndDate || (!period.startedOn && !period.endedOn)) {
    return 'missing_date';
  }
  const bounds = monthBounds(yearMonth);
  if (period.startedOn && period.startedOn > bounds.end) return false;
  if (period.endedOn && period.endedOn < bounds.start) return false;
  return true;
}

export function isHeldForEntireMonth(
  holds: readonly HoldPeriod[],
  yearMonth: string,
): boolean {
  const bounds = monthBounds(yearMonth);
  return holds.some((hold) => {
    const holdEnd = hold.endedOn ?? '9999-12-31';
    return hold.startedOn <= bounds.start && holdEnd >= bounds.end;
  });
}

export function isProjectEligibleForAllocationInYearMonth(input: {
  readonly periods: readonly ActivityPeriod[];
  readonly holds: readonly HoldPeriod[];
  readonly yearMonth: string;
  readonly hadWorkInMonth: boolean;
  readonly basis: 'labor' | 'other';
}): boolean {
  const overlaps = input.periods.map((period) =>
    activityPeriodOverlapsYearMonth(period, input.yearMonth),
  );
  if (overlaps.includes('missing_date') && !overlaps.includes(true)) {
    return false;
  }
  if (!overlaps.includes(true)) return false;
  if (isHeldForEntireMonth(input.holds, input.yearMonth) && !input.hadWorkInMonth) {
    return input.basis !== 'labor';
  }
  return true;
}

export function periodsOverlap(left: ActivityPeriod, right: ActivityPeriod): boolean {
  const leftStart = left.startedOn ?? '0000-01-01';
  const rightStart = right.startedOn ?? '0000-01-01';
  const leftEnd = left.endedOn ?? '9999-12-31';
  const rightEnd = right.endedOn ?? '9999-12-31';
  return leftStart <= rightEnd && rightStart <= leftEnd;
}
