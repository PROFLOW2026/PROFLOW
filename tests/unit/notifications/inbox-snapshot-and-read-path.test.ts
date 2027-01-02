import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isBadgeCollectAbort } from '@/modules/notifications/domain/badge-sync';

function source(relative: string): string {
  return readFileSync(path.join(process.cwd(), relative), 'utf8');
}

describe('read paths no longer write payroll, labor, or expense recurrence', () => {
  it('keeps dashboard, year summary, collectors, and owner expense list off write helpers', () => {
    const dashboard = source('src/modules/financials/application/get-home-dashboard.ts');
    const yearSummary = source('src/modules/financials/application/load-year-summary.ts');
    const collectors = source('src/modules/command-center/data/collect-owner-payments.ts');
    const expenses = source('src/modules/expenses/ui/expenses-org-list-page.tsx');
    const badge = source('src/modules/notifications/application/badge-refresh.ts');
    const timeout = source('src/modules/notifications/data/badge-sync.repository.ts');

    expect(dashboard).not.toContain('ensureOpenCompanyLaborFreshForOrg');
    expect(yearSummary).not.toContain('ensureOpenCompanyLaborFreshForOrg');
    expect(collectors).not.toContain('syncAutomaticPayrollPayments');
    expect(collectors).not.toContain('ensureOwnerManagerPayrollObligationsForAlerts');
    expect(collectors).not.toContain('syncAutomaticExpensePayments');
    expect(collectors).not.toContain('ensureRecurringDraftOccurrencesForOrg');
    expect(expenses).not.toContain('ensureRecurringDraftOccurrencesForOrg');
    expect(badge).not.toContain('cachedInboxMissesDuePayroll');
    expect(timeout).not.toContain("set_config('transaction_timeout'");
    expect(badge).toContain('cancelExecutorWork');
  });

  it('uses one snapshot resolver for Today and the merged inbox', () => {
    const today = source('src/modules/command-center/application/get-today-inbox.ts');
    const merged = source('src/modules/notifications/application/actionable-inbox.ts');
    const actionable = source('src/modules/command-center/application/get-actionable-inbox.ts');
    expect(today).toContain('readOrRefreshCommandCenterInbox');
    expect(merged).toContain('readOrRefreshMergedInbox');
    expect(actionable).not.toContain('persistAttentionBadgeSnapshot');
    expect(merged).not.toContain('persistAttentionBadgeSnapshot');
  });
});

describe('badge collect abort classification', () => {
  it('treats statement cancel, transaction timeout, and driver disconnect as abort', () => {
    expect(isBadgeCollectAbort({ code: '57014' })).toBe(true);
    expect(isBadgeCollectAbort({ code: '25P04' })).toBe(true);
    expect(isBadgeCollectAbort({ code: 'CONNECTION_CLOSED' })).toBe(true);
    expect(isBadgeCollectAbort(new Error('write CONNECTION_ENDED'))).toBe(true);
  });
});
