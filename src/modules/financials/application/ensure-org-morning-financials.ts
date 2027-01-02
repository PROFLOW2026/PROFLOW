import { withOrgContext } from '@/shared/auth/session';

/**
 * Once-per-org-day labor/payroll and expense catch-up in its own short
 * transaction. Call this before a long financial or Today read so the org
 * advisory lock is released before dashboard calculation or inbox collect.
 *
 * A failed catch-up rolls back and leaves the day unmarked so the next
 * request can retry. Screens still load from the last stored figures.
 */
export async function ensureOrgMorningFinancialsCurrent(): Promise<void> {
  try {
    await withOrgContext(async (context) => {
      const { refreshOrgLaborPayroll } = await import(
        '@/modules/workforce/application/refresh-org-labor-payroll'
      );
      const { ensureOrgExpenseRecurrenceCurrentInTx } = await import(
        '@/modules/recurring-drafts/application/refresh-org-expense-recurrence'
      );
      await refreshOrgLaborPayroll(context, { force: false });
      await ensureOrgExpenseRecurrenceCurrentInTx(context);
    });
  } catch (error) {
    console.error('[morning-financials] catch-up failed', error);
  }
}
