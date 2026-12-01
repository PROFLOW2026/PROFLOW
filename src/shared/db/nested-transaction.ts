import type { DbExecutor } from './types';

type NestedTransactionDb = DbExecutor & {
  transaction: <T>(fn: (tx: DbExecutor) => Promise<T>) => Promise<T>;
};

/**
 * Isolates `run` so a failed query cannot abort the caller's transaction.
 *
 * Inside an existing Drizzle transaction this is a SAVEPOINT (`db.transaction`
 * on `PgTransaction`). Raw `SAVEPOINT` SQL does not reset the postgres.js
 * error scope, so callers must use this helper and run queries on the nested
 * `tx`, not the outer executor.
 *
 * On a plain pool executor (or a test mock without `transaction`) the callback
 * runs as-is.
 */
export async function runInNestedTransaction<T>(
  db: DbExecutor,
  run: (tx: DbExecutor) => Promise<T>,
): Promise<T> {
  if ('rollback' in db && typeof (db as NestedTransactionDb).transaction === 'function') {
    return (db as NestedTransactionDb).transaction((tx) => run(tx));
  }
  return run(db);
}
