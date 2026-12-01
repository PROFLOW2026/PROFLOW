import { withExecutor, type OrgContext } from '@/shared/auth/context';
import { runInNestedTransaction } from '@/shared/db/nested-transaction';

/**
 * Runs a Command Center collector (or one of its queries) on a Drizzle nested
 * transaction so a CHECK / 25P02 failure cannot poison the org-request tx.
 */
export async function isolateCommandCenterWork<T>(
  context: OrgContext,
  run: (isolated: OrgContext) => Promise<T>,
): Promise<T> {
  return runInNestedTransaction(context.db, (tx) => run(withExecutor(context, tx)));
}
