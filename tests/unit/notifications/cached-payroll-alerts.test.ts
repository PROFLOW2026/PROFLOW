import { describe, expect, it } from 'vitest';
import { cachedPayrollAlertsMissDueRows } from '@/modules/notifications/domain/cached-payroll-alerts';

describe('cachedPayrollAlertsMissDueRows', () => {
  it('detects a due unpaid payroll row that the fresh snapshot omitted', () => {
    expect(
      cachedPayrollAlertsMissDueRows(
        [
          { sourceType: 'payroll_overdue', sourceId: 'staff-1' },
          { sourceType: 'payroll_overdue', sourceId: 'staff-2' },
          { sourceType: 'payroll_overdue', sourceId: 'staff-3' },
        ],
        ['staff-1', 'staff-2', 'staff-3', 'owner-nov'],
      ),
    ).toBe(true);
  });

  it('keeps the snapshot when every due unpaid payroll row is already cached', () => {
    expect(
      cachedPayrollAlertsMissDueRows(
        [
          { sourceType: 'payroll_overdue', sourceId: 'staff-1' },
          { sourceType: 'payroll_overdue', sourceId: 'owner-nov' },
        ],
        ['staff-1', 'owner-nov'],
      ),
    ).toBe(false);
  });
});
