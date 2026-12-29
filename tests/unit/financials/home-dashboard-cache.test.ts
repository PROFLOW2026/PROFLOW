import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  HOME_DASHBOARD_PAYLOAD_VERSION,
  auditTouchesHomeDashboard,
  homeDashboardCacheTag,
  homeDashboardFinancialRevisionSqlList,
} from '@/modules/financials/domain/home-dashboard-cache';
import { notificationFamiliesForAudit } from '@/modules/notifications/domain/badge-audit-families';

describe('home dashboard cache keys', () => {
  it('scopes the cache tag to one organization', () => {
    expect(homeDashboardCacheTag('org-1')).toBe('home-dashboard:org-1');
  });

  it('invalidates after a financial watermark family changes', () => {
    expect(auditTouchesHomeDashboard(['expenses'])).toBe(true);
    expect(auditTouchesHomeDashboard(['payroll'])).toBe(true);
    expect(auditTouchesHomeDashboard(['tasks'])).toBe(false);
  });

  it('keys the dashboard revision on financial families only', () => {
    expect(homeDashboardFinancialRevisionSqlList()).toContain("'expenses'");
    expect(homeDashboardFinancialRevisionSqlList()).not.toContain('tasks');
  });

  it('invalidates after private works, change orders, and allocation-mode saves', () => {
    expect(auditTouchesHomeDashboard(notificationFamiliesForAudit('private_work.recorded'))).toBe(true);
    expect(auditTouchesHomeDashboard(notificationFamiliesForAudit('change_order.created'))).toBe(true);
    expect(
      auditTouchesHomeDashboard(notificationFamiliesForAudit('business_profitability.allocation_mode_saved')),
    ).toBe(true);
    expect(auditTouchesHomeDashboard(notificationFamiliesForAudit('subcontract.value_recorded'))).toBe(true);
  });

  it('does not read preview cookies inside the cached dashboard loader', () => {
    const source = readFileSync(
      resolve(process.cwd(), 'src/modules/financials/application/home-dashboard-cache.ts'),
      'utf8',
    );
    expect(source).toContain("previewSelection: 'actual'");
    expect(source).toContain('revalidate: 3600');
    expect(source).toContain('HOME_DASHBOARD_PAYLOAD_VERSION');
    expect(HOME_DASHBOARD_PAYLOAD_VERSION).toBe('remaining-collect-v1');
  });

  it('loads the cached dashboard outside the request org transaction', () => {
    const page = readFileSync(resolve(process.cwd(), 'src/app/[locale]/page.tsx'), 'utf8');
    const cache = readFileSync(
      resolve(process.cwd(), 'src/modules/financials/application/home-dashboard-cache.ts'),
      'utf8',
    );
    expect(page).toContain('loadHomeDashboardForRequest(');
    expect(page).not.toMatch(
      /withOrgContext\(async \(context\) => \{[\s\S]*loadHomeDashboardForRequest\(context/,
    );
    expect(cache).toContain('Callers must not hold an open org request transaction');
  });
});
