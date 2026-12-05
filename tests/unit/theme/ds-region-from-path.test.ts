import { describe, expect, it } from 'vitest';
import { dsRegionFromPathname } from '@/shared/theme/ds/ds-region-from-path';

describe('dsRegionFromPathname', () => {
  it('maps owner finance and projects paths', () => {
    expect(dsRegionFromPathname('/he-IL/financials')).toBe('finance');
    expect(dsRegionFromPathname('/he-IL/projects')).toBe('projects');
    expect(dsRegionFromPathname('/en/projects/abc')).toBe('projects');
    expect(dsRegionFromPathname('/he-IL/today')).toBe('today');
  });

  it('maps employee and contractor surfaces', () => {
    expect(dsRegionFromPathname('/he-IL/employee')).toBe('employee');
    expect(dsRegionFromPathname('/he-IL/employee/billing')).toBe('employee');
    expect(dsRegionFromPathname('/he-IL/contractor/work')).toBe('contractor');
  });

  it('maps public auth and marketing', () => {
    expect(dsRegionFromPathname('/he-IL/sign-in')).toBe('auth');
    expect(dsRegionFromPathname('/he-IL')).toBe('marketing');
    expect(dsRegionFromPathname('/he-IL/live/token')).toBe('live');
  });

  it('maps field engines to field region', () => {
    expect(dsRegionFromPathname('/he-IL/tools/view')).toBe('field');
    expect(dsRegionFromPathname('/he-IL/projects/x/takeoff')).toBe('field');
  });
});
