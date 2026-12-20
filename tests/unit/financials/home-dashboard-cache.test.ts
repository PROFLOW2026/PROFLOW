import { describe, expect, it } from 'vitest';
import {
  auditTouchesHomeDashboard,
  homeDashboardCacheTag,
} from '@/modules/financials/domain/home-dashboard-cache';

describe('home dashboard cache keys', () => {
  it('scopes the cache tag to one organization', () => {
    expect(homeDashboardCacheTag('org-1')).toBe('home-dashboard:org-1');
  });

  it('invalidates after a financial watermark family changes', () => {
    expect(auditTouchesHomeDashboard(['expenses'])).toBe(true);
    expect(auditTouchesHomeDashboard(['payroll'])).toBe(true);
    expect(auditTouchesHomeDashboard(['tasks'])).toBe(false);
  });
});
