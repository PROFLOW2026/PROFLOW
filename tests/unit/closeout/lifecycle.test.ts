import { describe, expect, it } from 'vitest';
import {
  assertEndOnOrAfterStart,
  assertHandoverOnOrAfterExecution,
  isEligibleForRoutineWorkPicker,
} from '@/modules/closeout/domain/lifecycle';

describe('closeout lifecycle domain', () => {
  it('treats execution end day as inclusive in the work picker', () => {
    expect(
      isEligibleForRoutineWorkPicker({
        status: 'active',
        executionEndDate: '2026-01-10',
        asOfDate: '2026-01-10',
      }),
    ).toBe(true);
    expect(
      isEligibleForRoutineWorkPicker({
        status: 'active',
        executionEndDate: '2026-01-10',
        asOfDate: '2026-01-11',
      }),
    ).toBe(false);
  });

  it('rejects end dates before project start', () => {
    expect(() =>
      assertEndOnOrAfterStart({ startDate: '2026-02-01', endDate: '2026-01-31' }),
    ).toThrow();
  });

  it('rejects handover before execution end', () => {
    expect(() =>
      assertHandoverOnOrAfterExecution({
        executionEndDate: '2026-03-01',
        handoverDate: '2026-02-28',
      }),
    ).toThrow();
  });
});