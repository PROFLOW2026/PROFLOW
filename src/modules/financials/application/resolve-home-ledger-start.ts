import { sql } from 'drizzle-orm';
import type { OrgContext } from '@/shared/auth/context';
import { businessDate, todayInTimeZone, type BusinessDate } from '@/shared/dates';
import { sqlFirstRow } from '../data/sql-rows';

/**
 * Ledger starts at the earliest known organization activity date.
 * Missing dates are not invented, and 2026-01-01 is not a hard start.
 */
export async function resolveHomeLedgerStart(context: OrgContext): Promise<BusinessDate> {
  const today = todayInTimeZone(context.organization.timezone);
  const result = await context.db.execute(sql`
    SELECT LEAST(
      (SELECT MIN(created_at)::date FROM organizations WHERE id = ${context.organizationId}::uuid),
      (SELECT MIN(expense_date) FROM expenses WHERE organization_id = ${context.organizationId}::uuid),
      (SELECT MIN(bill_date) FROM ap_bills WHERE organization_id = ${context.organizationId}::uuid AND bill_date IS NOT NULL),
      (SELECT MIN(issue_date) FROM billing_records WHERE organization_id = ${context.organizationId}::uuid AND issue_date IS NOT NULL),
      (SELECT MIN(start_date) FROM projects WHERE organization_id = ${context.organizationId}::uuid AND start_date IS NOT NULL)
    ) AS start_date
  `);
  const row = sqlFirstRow<{ start_date?: string | Date | null }>(result);
  const raw = row?.start_date;
  if (!raw) return businessDate(`${today.slice(0, 7)}-01`);
  const iso = typeof raw === 'string' ? raw.slice(0, 10) : raw.toISOString().slice(0, 10);
  return businessDate(iso);
}
