export interface ProjectMonthEligibilityInput {
  readonly startDate: string | Date | null;
  readonly actualEndDate?: string | Date | null;
  readonly targetEndDate?: string | Date | null;
}

/** True when the project timeline overlaps the calendar month (inclusive). */
export function isProjectEligibleInYearMonth(
  project: ProjectMonthEligibilityInput,
  yearMonth: string,
): boolean {
  const ymStart = `${yearMonth}-01`;
  const year = Number(yearMonth.slice(0, 4));
  const month = Number(yearMonth.slice(5, 7));
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const ymEnd = `${yearMonth}-${String(lastDay).padStart(2, '0')}`;
  const startRaw = project.startDate;
  const start = startRaw ? String(startRaw).slice(0, 10) : null;
  const endRaw = project.actualEndDate ?? project.targetEndDate ?? null;
  const end = endRaw ? String(endRaw).slice(0, 10) : null;
  if (start && start > ymEnd) return false;
  if (end && end < ymStart) return false;
  return true;
}