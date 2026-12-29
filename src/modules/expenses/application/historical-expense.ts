import type { OrgContext } from '@/shared/auth/context';
import { requireRecordForHistoricalCorrection } from '@/shared/business-change/resolve-historical-record';
import type { DbExecutor } from '@/shared/db/types';
import { findExpenseById } from '../data/expenses.repository';
import type { ExpenseDetail } from '../domain/types';

export async function loadExpenseForHistoricalCorrection(
  context: OrgContext,
  expenseId: string,
  db: DbExecutor = context.db,
): Promise<ExpenseDetail> {
  return requireRecordForHistoricalCorrection(
    context,
    await findExpenseById(db, context.organizationId, expenseId, { includeArchived: true }),
    'Expense',
  );
}
