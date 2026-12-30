/**
 * Canonical eligibility for auto_pool general-cost expense sources.
 *
 * Recognition rules:
 * - finalized, non-archived expenses only (void excluded by status).
 * - Replacement / adjustment rows (`adjusts_expense_id`) are the live corrected cost
 *   and do count once finalized.
 * - Reversal rows (`voids_expense_id` set) never contribute to the pool — they document
 *   the void in expense history; economic effect is dropping the superseded original.
 * - Superseded originals (active finalized reversal) do not contribute.
 * - Pair net is the replacement amount: no double void and no artificial negative
 *   pool balance from counting a reversal after the original is already excluded.
 */

import { isNull, sql, type SQL } from 'drizzle-orm';
import { expenses } from '@drizzle/schema';

/** Original expense superseded by a finalized reversal must not contribute. */
export function sqlExpenseWithoutActiveFinalizedReversal(
  organizationId: string,
  expenseIdColumn: typeof expenses.id = expenses.id,
): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM expenses rev
    WHERE rev.voids_expense_id = ${expenseIdColumn}
      AND rev.organization_id = ${organizationId}
      AND rev.status = 'finalized'
      AND rev.archived_at IS NULL
  )`;
}

export function sqlNoProjectExpenseAllocationsOnTable(
  expenseIdColumn: typeof expenses.id = expenses.id,
  organizationIdColumn: typeof expenses.organizationId = expenses.organizationId,
): SQL {
  return sql`NOT EXISTS (
    SELECT 1 FROM expense_allocations a
    WHERE a.expense_id = ${expenseIdColumn}
      AND a.organization_id = ${organizationIdColumn}
      AND a.project_id IS NOT NULL
  )`;
}

/** Shared correction eligibility for any general-cost expense recognition row. */
export function buildGeneralCostExpenseCorrectionFilters(
  organizationId: string,
): SQL[] {
  return [
    isNull(expenses.voidsExpenseId),
    sqlExpenseWithoutActiveFinalizedReversal(organizationId),
  ];
}