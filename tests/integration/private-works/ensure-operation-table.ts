import { readFileSync } from 'node:fs';
import type postgres from 'postgres';

/** Applies only the operation-table section of 0225 onto the isolated database. */
export async function ensurePrivateWorkOperations(client: postgres.Sql): Promise<void> {
  const source = readFileSync('drizzle/migrations/0225_private_works.sql', 'utf8');
  const start = source.indexOf('CREATE TABLE IF NOT EXISTS public.private_work_operations');
  const end = source.indexOf('-- Existing billing rows stay visible', start);
  if (start < 0 || end < 0) throw new Error('operation table section missing from 0225');
  try {
    await client.unsafe(source.slice(start, end));
  } catch (error) {
    const [row] = await client<{ name: string | null }[]>`
      select to_regclass('public.private_work_operations')::text as name
    `;
    if (!row?.name) throw error;
  }
}
