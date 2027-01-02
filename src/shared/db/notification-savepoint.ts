import { drizzle } from 'drizzle-orm/postgres-js';
import type { DbExecutor } from './types';

type SavepointClient = {
  savepoint: (fn: (sp: never) => Promise<unknown>) => Promise<unknown>;
};

function getSavepointClient(db: DbExecutor): SavepointClient | null {
  const client = (db as unknown as { session?: { client?: SavepointClient } }).session?.client;
  return typeof client?.savepoint === 'function' ? client : null;
}

/**
 * Runs notification work on a nested postgres.js savepoint of the current
 * request transaction. A failed notification query rolls back only that
 * savepoint, so the business write can still commit.
 *
 * Queries must use the savepoint client. Catching an error on the outer
 * transaction client leaves Postgres aborted (`25P02`) and postgres.js marks
 * the outer transaction unusable.
 */
export async function runBestEffortOnSavepointDb(
  db: DbExecutor,
  fn: (savepointDb: DbExecutor) => Promise<void>,
): Promise<void> {
  const client = getSavepointClient(db);
  if (!client) {
    try {
      await fn(db);
    } catch {
      // Unit-test executors have no transaction client; still isolate notify failures.
    }
    return;
  }

  try {
    await client.savepoint(async (sp) => {
      const savepointDb = drizzle(sp, { casing: 'snake_case' }) as unknown as DbExecutor;
      await fn(savepointDb);
    });
  } catch {
    // Nested savepoint failure must not abort the outer business transaction.
  }
}
