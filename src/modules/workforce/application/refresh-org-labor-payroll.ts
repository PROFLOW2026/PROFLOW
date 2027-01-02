/**
 * Org labor + payroll refresh outside screen reads.
 *
 * Daily ops, on-write compensation/settings changes, and a once-per-org-day
 * catch-up keep employer cost and payroll obligations current before the
 * morning worker, across month/year boundaries, and after a missed run.
 * Screen GETs do not recompute on every request.
 */

import { sql } from 'drizzle-orm';
import type { OrgContext } from '@/shared/auth/context';
import { withUserContext } from '@/shared/db/client';
import { todayInTimeZone, type BusinessDate } from '@/shared/dates';
import {
  getOrganizationSettingValue,
  upsertOrganizationSettingValue,
} from '@/modules/tenancy';
import { isOrganizationOwner } from '@/shared/business-change/org-owner';
import { canManageWorkforceCost } from './workforce-cost-authz';
import {
  rollForwardPastMonthEmployerAccrualsForOrg,
  type PastMonthAccrualRollForwardResult,
} from './ensure-open-monthly-labor-fresh';
import {
  ensureOwnerManagerPayrollObligationsForAlerts,
  syncAutomaticPayrollPayments,
} from './payroll-payments';

export const LABOR_PAYROLL_CURRENT_ON_KEY = 'labor_payroll_current_on';

const EMPTY_REFRESH: PastMonthAccrualRollForwardResult = {
  yearMonth: '',
  scanned: 0,
  recomputed: 0,
  skipped: 0,
  failed: 0,
};

const refreshByTx = new WeakMap<object, Promise<PastMonthAccrualRollForwardResult>>();

async function lockOrgLaborPayroll(context: OrgContext): Promise<void> {
  await context.db.execute(
    sql`select pg_advisory_xact_lock(hashtext(${context.organizationId}), hashtext('labor-payroll'))`,
  );
}

async function readCurrentOn(context: OrgContext): Promise<string | null> {
  const value = await getOrganizationSettingValue<unknown>(
    context.db,
    context.organizationId,
    LABOR_PAYROLL_CURRENT_ON_KEY,
  );
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

async function markCurrentOn(context: OrgContext, today: BusinessDate): Promise<void> {
  await upsertOrganizationSettingValue(
    context.db,
    context.organizationId,
    LABOR_PAYROLL_CURRENT_ON_KEY,
    today,
  );
}

/**
 * Recompute open monthly employer cost for every monthly employee, align
 * owner obligations, and apply automatic salary confirmation on the pay day.
 * Safe to call twice: unchanged months skip writes.
 *
 * The day marker is written only after a complete successful refresh so a
 * failed run can be retried by the next caller.
 */
export async function refreshOrgLaborPayroll(
  context: OrgContext,
  options: { readonly force?: boolean } = {},
): Promise<PastMonthAccrualRollForwardResult> {
  if (!canManageWorkforceCost(context) && !isOrganizationOwner(context)) return EMPTY_REFRESH;

  const txKey = context.db as object;
  const pending = refreshByTx.get(txKey);
  if (pending) return pending;

  const work = (async () => {
    const today = todayInTimeZone(context.organization.timezone);
    if (!options.force && (await readCurrentOn(context)) === today) return EMPTY_REFRESH;
    await lockOrgLaborPayroll(context);
    if (!options.force && (await readCurrentOn(context)) === today) return EMPTY_REFRESH;

    const result = await rollForwardPastMonthEmployerAccrualsForOrg(context);
    if (result.failed > 0) {
      return result;
    }
    await ensureOwnerManagerPayrollObligationsForAlerts(context, today);
    await syncAutomaticPayrollPayments(context, today);
    await markCurrentOn(context, today);
    return result;
  })();

  refreshByTx.set(txKey, work);
  try {
    return await work;
  } finally {
    refreshByTx.delete(txKey);
  }
}

/**
 * Catch-up when the org has not been refreshed for the current business date.
 * Runs in its own transaction so the advisory lock is not held across the
 * caller's dashboard calculation or inbox collect.
 */
export async function ensureOrgLaborPayrollCurrent(context: OrgContext): Promise<void> {
  const today = todayInTimeZone(context.organization.timezone);
  if ((await readCurrentOn(context)) === today) return;

  await withUserContext(context.userId, async (db) => {
    await refreshOrgLaborPayroll({ ...context, db }, { force: false });
  });
}
