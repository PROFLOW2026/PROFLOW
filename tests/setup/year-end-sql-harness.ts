import { sql } from 'drizzle-orm';
import type { DbExecutor } from '@/shared/db/types';
import { createTestDatabase, resultRows, type TestDatabase } from './database';

type SqlExecutor = {
  execute: (query: unknown) => Promise<unknown>;
  transaction?: <T>(fn: (tx: SqlExecutor) => Promise<T>) => Promise<T>;
};

export type YearEndSqlClient = {
  <T extends readonly unknown[] = Record<string, unknown>[]>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T>;
  begin: <T>(fn: (tx: YearEndSqlClient) => Promise<T>) => Promise<T>;
  end: (options?: { timeout?: number }) => Promise<void>;
};

function postgresErrorMessage(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current; depth += 1) {
    if (typeof current === 'string') {
      parts.push(current);
      break;
    }
    if (typeof current === 'object') {
      const record = current as { message?: unknown; cause?: unknown };
      if (typeof record.message === 'string' && record.message.length > 0) {
        parts.push(record.message);
      }
      current = record.cause;
      continue;
    }
    break;
  }
  return parts.join(' | ') || String(error);
}

function makeClient(executor: SqlExecutor, close?: () => Promise<void>): YearEndSqlClient {
  const client = (async <T extends readonly unknown[] = Record<string, unknown>[]>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T> => {
    try {
      const result = await executor.execute(sql(strings, ...values));
      return resultRows<T[number]>(result) as unknown as T;
    } catch (error) {
      throw new Error(postgresErrorMessage(error));
    }
  }) as YearEndSqlClient;

  client.begin = async <T>(fn: (tx: YearEndSqlClient) => Promise<T>): Promise<T> => {
    if (!executor.transaction) {
      throw new Error('year-end SQL harness transaction is unavailable');
    }
    return executor.transaction(async (tx) => fn(makeClient(tx)));
  };

  client.end = async () => {
    await close?.();
  };

  return client;
}

/** PGlite harness so year-end lifecycle tests run in CI without Docker Postgres. */
export async function createYearEndSqlHarness(): Promise<{
  database: TestDatabase;
  client: YearEndSqlClient;
  db: DbExecutor;
}> {
  const database = await createTestDatabase();
  return {
    database,
    client: makeClient(database.db as unknown as SqlExecutor, () => database.close()),
    db: database.db as unknown as DbExecutor,
  };
}
