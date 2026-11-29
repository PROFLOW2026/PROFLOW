import { describe, expect, it } from 'vitest';
import { isUnknownPlannerKey, normalizePlannerKey } from '@/modules/electrical-takeoff/domain/planner-key';

describe('planner key identity', () => {
  it('treats empty and unknown as blocked library/analysis keys', () => {
    expect(isUnknownPlannerKey(undefined)).toBe(true);
    expect(isUnknownPlannerKey('')).toBe(true);
    expect(isUnknownPlannerKey('unknown')).toBe(true);
    expect(isUnknownPlannerKey('  Unknown  ')).toBe(true);
    expect(isUnknownPlannerKey('planner-7155')).toBe(false);
    expect(normalizePlannerKey('Planner 7155')).toBe('planner-7155');
  });
});
