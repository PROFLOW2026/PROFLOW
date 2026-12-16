import { describe, expect, it } from 'vitest';
import { allocateBusinessGeneralPoolForMonth } from '@/modules/financials/domain/business-profitability-allocation-engine';
import { money } from '@/shared/money';

describe('allocateBusinessGeneralPoolForMonth', () => {
  const currency = 'ILS';
  const unit = money('1', currency);

  it('falls back to equal split among eligible projects when weights are zero', () => {
    const pool = money('100', currency);
    const weights = new Map([
      ['p1', money('0', currency)],
      ['p2', money('0', currency)],
    ]);
    const result = allocateBusinessGeneralPoolForMonth({
      pool,
      eligibleProjectIds: ['p1', 'p2'],
      weightsByProjectId: weights,
      currency,
      unitWeight: unit,
    });
    expect(result.fallback).toBe('equal_among_eligible');
    expect(Number(result.allocated.amount)).toBe(100);
    expect(result.lines).toHaveLength(2);
    expect(Number(result.lines[0]!.amount.amount) + Number(result.lines[1]!.amount.amount)).toBe(
      100,
    );
  });
});