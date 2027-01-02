import { listAuditEventSummariesForEntity } from '@/shared/audit';
import { withOrgContext } from '@/shared/auth/session';
import { ExpenseActivityTimeline } from './expense-activity-timeline';

export async function ExpenseActivityTimelineSection({
  expenseId,
  locale,
}: {
  readonly expenseId: string;
  readonly locale: string;
}) {
  const events = await withOrgContext((context) =>
    listAuditEventSummariesForEntity(context, {
      entityType: 'expense',
      entityId: expenseId,
      limit: 40,
    }),
  );

  return <ExpenseActivityTimeline events={events} locale={locale} />;
}
