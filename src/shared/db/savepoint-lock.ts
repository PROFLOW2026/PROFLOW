import type { DbExecutor } from '@/shared/db/types';

const locks = new WeakMap<DbExecutor, Promise<void>>();

/**
 * Nested SAVEPOINTs on one Postgres transaction cannot overlap.
 * PGlite and request-scoped transactions share a single connection, so
 * Promise.all callers must serialize savepoint users.
 */
export async function withSavepointLock<T>(db: DbExecutor, fn: () => Promise<T>): Promise<T> {
  const previous = locks.get(db) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  locks.set(
    db,
    previous.then(
      () => current,
      () => current,
    ),
  );
  await previous.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
  }
}
