import { DomainRuleError } from '@/shared/errors';

export const TIME_ERROR_OUTSIDE_ACTIVITY = 'workforce.errors.timeOutsideProjectActivity';

export function isWorkDateInsideProjectActivity(input: {
  readonly workDate: string;
  readonly startDate: string | null;
  readonly actualEndDate: string | null;
}): boolean {
  if (input.startDate && input.workDate < input.startDate) return false;
  if (input.actualEndDate && input.workDate > input.actualEndDate) return false;
  return true;
}

export function assertRoutineTimeInsideProjectActivity(input: {
  readonly workDate: string;
  readonly startDate: string | null;
  readonly actualEndDate: string | null;
  readonly ownerHistoricalCorrection: boolean;
}): void {
  if (input.ownerHistoricalCorrection) return;
  if (!isWorkDateInsideProjectActivity(input)) {
    throw new DomainRuleError(
      'Routine time can be logged only on a date when the project was active',
      TIME_ERROR_OUTSIDE_ACTIVITY,
    );
  }
}
