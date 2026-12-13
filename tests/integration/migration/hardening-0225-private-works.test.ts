/**
 * 0225 — private works stay off the original client, and one operation key
 * creates one financial result.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATION_0225 = path.resolve(
  process.cwd(),
  'drizzle/migrations/0225_private_works.sql',
);

describe('0225 private works', () => {
  it('keeps the operation key unique and hides private billing until the permission is on', async () => {
    const raw = await readFile(MIGRATION_0225, 'utf8');
    expect(raw).toContain('CREATE TABLE IF NOT EXISTS public.private_work_operations');
    expect(raw).toContain('CONSTRAINT private_work_operations_key_uq UNIQUE (organization_id, operation_key)');
    expect(raw).toContain('ALTER TABLE public.private_work_operations FORCE ROW LEVEL SECURITY');
    expect(raw).toContain('private_works.manage');
    expect(raw).toContain('app.private_work_billing_visible');
    expect(raw).not.toMatch(/DROP TABLE/i);
  });
});
