/**
 * Project execution / handover / financial-close lifecycle rules (framework-free).
 */

import { DomainRuleError } from '@/shared/errors';
import type { ActivityPeriod } from '@/modules/financials/domain/project-activity-period';
import { periodsOverlap } from '@/modules/financials/domain/project-activity-period';

export const CLOSEOUT_ERROR_INVALID_END_DATE = 'closeout.errors.invalidEndDate';
export const CLOSEOUT_ERROR_HANDOVER_BEFORE_EXECUTION =
  'closeout.errors.handoverBeforeExecution';
export const CLOSEOUT_ERROR_ALREADY_FINANCIALLY_CLOSED =
  'closeout.errors.alreadyFinanciallyClosed';
export const CLOSEOUT_ERROR_NOT_EXECUTION_CLOSED = 'closeout.errors.notExecutionClosed';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  return ISO_DATE.test(value);
}

export function assertIsoDate(value: string, messageKey = CLOSEOUT_ERROR_INVALID_END_DATE): string {
  if (!isIsoDate(value)) {
    throw new DomainRuleError('Invalid date', messageKey);
  }
  return value;
}

export function assertEndOnOrAfterStart(input: {
  readonly startDate: string | null | undefined;
  readonly endDate: string;
}): void {
  if (input.startDate && input.endDate < input.startDate) {
    throw new DomainRuleError('End date is before project start', CLOSEOUT_ERROR_INVALID_END_DATE);
  }
}

export function assertHandoverOnOrAfterExecution(input: {
  readonly executionEndDate: string;
  readonly handoverDate: string | null | undefined;
}): void {
  if (input.handoverDate && input.handoverDate < input.executionEndDate) {
    throw new DomainRuleError('Handover is before execution end', CLOSEOUT_ERROR_HANDOVER_BEFORE_EXECUTION);
  }
}

/** Routine work picker: end day is an inclusive activity day. */
export function isEligibleForRoutineWorkPicker(input: {
  readonly status: string;
  readonly executionEndDate: string | null;
  readonly asOfDate: string;
}): boolean {
  if (input.status !== 'active' && input.status !== 'on_hold') return false;
  if (!input.executionEndDate) return true;
  return input.asOfDate <= input.executionEndDate;
}

export function assertNoActivityPeriodOverlap(
  existing: readonly ActivityPeriod[],
  candidate: ActivityPeriod,
): void {
  for (const period of existing) {
    if (periodsOverlap(period, candidate)) {
      throw new DomainRuleError('Activity periods cannot overlap', CLOSEOUT_ERROR_INVALID_END_DATE);
    }
  }
}