import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from '@drizzle/schema';
import type { Database, Transaction } from '@/shared/db/types';
import type { TestDatabase } from './database';

/** Isolated Wave 5/6 Postgres. Read/write only via use cases + worker ingest. Never reset/truncate. */
export const ISOLATED_W5_DATABASE_URL =
  process.env.EXLFY_W5_DATABASE_URL?.trim() ||
  'postgres://postgres:postgres@127.0.0.1:5432/projectflow_exlfy_w5';

export const ISOLATED_W5_OWNER_ID = '11111111-1111-4111-8111-111111111111';
export const ISOLATED_W5_ORG_ID = 'f5d4140d-a43b-4852-a701-bb4f45be0679';
export const ISOLATED_W5_PLANNER = 'office-3096';
export const ISOLATED_W5_PIR_ENTRY_ID = 'a108afdd-bf8f-44d0-91ab-d94d5bcb7bd5';
export const ISOLATED_W5_PIR_SIGNATURE = 'block:pir';
export const ISOLATED_W5_PIR_HASH = 'block:*geom:704f218234814037';
export const ISOLATED_W5_PIR_TYPE = 'lowv.pir_sensor';

export async function isolatedW5Reachable(): Promise<boolean> {
  const probe = postgres(ISOLATED_W5_DATABASE_URL, {
    max: 1,
    prepare: false,
    connect_timeout: 3,
    onnotice: () => {},
  });
  try {
    await probe`select 1`;
    return true;
  } catch {
    return false;
  } finally {
    await probe.end({ timeout: 2 }).catch(() => undefined);
  }
}

/**
 * postgres-js drizzle handle over the existing isolated DB.
 * `reset()` is intentionally forbidden so Wave 5 data is never truncated.
 */
export function openIsolatedW5Database(): TestDatabase {
  const client = postgres(ISOLATED_W5_DATABASE_URL, {
    max: 8,
    prepare: false,
    onnotice: () => {},
    idle_timeout: 20,
    connect_timeout: 15,
  });
  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Database;

  const asUser = async <T>(userId: string, fn: (tx: Transaction) => Promise<T>): Promise<T> =>
    (db as Database & { transaction: <R>(f: (tx: Transaction) => Promise<R>) => Promise<R> }).transaction(
      async (tx) => {
        await tx.execute(sql`select set_config('request.jwt.claim.sub', ${userId}, true)`);
        await tx.execute(sql`select set_config('app.user_id', ${userId}, true)`);
        await tx.execute(sql`set local role authenticated`);
        return fn(tx);
      },
    );

  return {
    db,
    adminDb: db,
    asUser,
    asUserCountingQueries: async (userId, fn) => {
      const result = await asUser(userId, fn);
      return { result, queryCount: 0 };
    },
    asService: async (fn) => fn(db),
    reset: async () => {
      throw new Error('Isolated W5 Postgres must not be reset or truncated');
    },
    close: async () => {
      await client.end({ timeout: 5 });
    },
  };
}
