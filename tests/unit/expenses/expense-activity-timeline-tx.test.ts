import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function source(relative: string): string {
  return readFileSync(path.join(process.cwd(), relative), 'utf8');
}

describe('expense activity timeline stays inside the request transaction', () => {
  it('loads audit rows before rendering and never passes OrgContext into the view', () => {
    const section = source('src/modules/expenses/ui/expense-activity-timeline-section.tsx');
    const timeline = source('src/modules/expenses/ui/expense-activity-timeline.tsx');

    expect(section).toContain('listAuditEventSummariesForEntity');
    expect(section).toContain('withOrgContext');
    expect(section).not.toContain('context={context}');
    expect(section).toContain('<ExpenseActivityTimeline events={events} locale={locale} />');

    expect(timeline).not.toContain('OrgContext');
    expect(timeline).not.toContain('listAuditEventSummariesForEntity');
    expect(timeline).toContain('events: readonly AuditEventSummary[]');
    expect(timeline).not.toContain('.catch(() => [])');
  });
});

describe('task notification failure stays off the business transaction', () => {
  it('runs the three task notification sends on a nested savepoint client', () => {
    const helper = source('src/shared/db/notification-savepoint.ts');
    const submit = source('src/modules/tasks/application/submit-task-approval.ts');
    const decide = source('src/modules/approvals/application/decide.ts');
    const status = source('src/modules/tasks/application/apply-task-status-change.ts');

    expect(helper).toContain('client.savepoint');
    expect(helper).toContain('drizzle(sp');
    expect(submit).toContain('runBestEffortOnSavepointDb');
    expect(decide).toContain('runBestEffortOnSavepointDb');
    expect(status).toContain('runBestEffortOnSavepointDb');
    expect(submit).not.toContain('notifyTaskApprovalSubmitted(context');
    expect(decide).not.toContain('notifyTaskApprovalDecided(context');
    expect(status).not.toContain('notifyTaskFollowersOfStatusChange(context');
  });
});
