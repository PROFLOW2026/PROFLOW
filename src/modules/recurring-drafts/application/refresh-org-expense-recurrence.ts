/**
 * Once-per-org-day catch-up for recurring drafts and automatic expense payments.
 * Screen reads stay read-only after this catch-up has marked the org current.
 */

import { sql } from 'drizzle-orm';
import type { OrgContext } from '@/shared/auth/context';
import { withUserContext } from '@/shared/db/client';
import { todayInTimeZone } from '@/shared/dates';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import {
  getOrganizationSettingValue,
  upsertOrganizationSettingValue,
} from '@/modules/tenancy';
import { ensureRecurringDraftOccurrencesForOrg } from './ensure-occurrences';

export const EXPENSE_RECURRENCE_CURRENT_ON_KEY = 'expense_recurrence_current_on';

const refreshByTx = new WeakMap<object, Promise<void>>();

function canCatchUpExpenses(context: OrgContext): boolean {
  return (
    hasPermission(context, PERMISSIONS.EXPENSES_READ) ||
    hasPermission(context, PERMISSIONS.EXPENSES_CREATE)
  );
}

/** Catch-up bound to the caller's current transaction. */
export async function ensureOrgExpenseRecurrenceCurrentInTx(context: OrgContext): Promise<void> {
  if (!canCatchUpExpenses(context)) return;

  const txKey = context.db as object;
  const pending = refreshByTx.get(txKey);
  if (pending) return pending;

  const work = (async () => {
    const today = todayInTimeZone(context.organization.timezone);
    const currentOn = await getOrganizationSettingValue<unknown>(
      context.db,
      context.organizationId,
      EXPENSE_RECURRENCE_CURRENT_ON_KEY,
    );
    if (currentOn === today) return;
    await context.db.execute(
      sql`select pg_advisory_xact_lock(hashtext(${context.organizationId}), hashtext('expense-recurrence'))`,
    );
    const lockedOn = await getOrganizationSettingValue<unknown>(
      context.db,
      context.organizationId,
      EXPENSE_RECURRENCE_CURRENT_ON_KEY,
    );
    if (lockedOn === today) return;

    try {
      await ensureRecurringDraftOccurrencesForOrg(context);
    } catch (error) {
      console.error('[expense-recurrence] catch-up failed', error);
      return;
    }
    await upsertOrganizationSettingValue(
      context.db,
      context.organizationId,
      EXPENSE_RECURRENCE_CURRENT_ON_KEY,
      today,
    );
  })();

  refreshByTx.set(txKey, work);
  try {
    await work;
  } finally {
    refreshByTx.delete(txKey);
  }
}

/**
 * Catch-up in its own transaction so the advisory lock is released before
 * the caller continues with a long read or inbox collect.
 */
export async function ensureOrgExpenseRecurrenceCurrent(context: OrgContext): Promise<void> {
  if (!canCatchUpExpenses(context)) return;

  const today = todayInTimeZone(context.organization.timezone);
  const currentOn = await getOrganizationSettingValue<unknown>(
    context.db,
    context.organizationId,
    EXPENSE_RECURRENCE_CURRENT_ON_KEY,
  );
  if (currentOn === today) return;

  await withUserContext(context.userId, async (db) => {
    await ensureOrgExpenseRecurrenceCurrentInTx({ ...context, db });
  });
}
