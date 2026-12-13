import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '@drizzle/schema';
import { loadPrivateWorkAgreedNet } from '@/modules/private-works';
import { loadPrivateWorksScreen } from '@/modules/private-works/application/service';
import type { OrgContext } from '@/shared/auth/context';
import type { DbExecutor } from '@/shared/db/types';
import { applySqlMigrationsPostgres } from '../../setup/database';

const adminUrl = 'postgres://postgres:postgres@127.0.0.1:55433/postgres';
const url = 'postgres://postgres:postgres@127.0.0.1:55433/private_works_pre0225';

describe('new private-works code on the schema before 0225', () => {
  const client = postgres(url, { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as DbExecutor;

  beforeAll(async () => {
    const mapped = execFileSync('docker', ['port', 'exlfy-private-works-test', '5432/tcp'], {
      encoding: 'utf8',
    }).trim();
    if (!mapped.includes('127.0.0.1:55433')) throw new Error(mapped);
    const admin = postgres(adminUrl, { max: 1 });
    const [existing] = await admin<{ name: string | null }[]>`
      select datname as name from pg_database where datname = 'private_works_pre0225'
    `;
    if (!existing) await admin.unsafe('create database private_works_pre0225');
    await admin.end();
    const [ready] = await client<{ ready: boolean }[]>`
      select to_regclass('public.profiles') is not null as ready
    `;
    if (!ready?.ready) await applySqlMigrationsPostgres(client, '0224_panel_designer');
    const [present] = await client<{ name: string | null }[]>`
      select to_regclass('public.private_works')::text as name
    `;
    if (present?.name) throw new Error('old schema unexpectedly has private_works');
  }, 600_000);

  afterAll(async () => {
    await client.end();
  });

  it('returns an empty position instead of failing when the tables are absent', async () => {
    const [org] = await client<{ id: string }[]>`
      insert into organizations (name) values ('old-schema') returning id
    `;
    const [project] = await client<{ id: string }[]>`
      insert into projects (organization_id, name, currency)
      values (${org!.id}, 'old', 'ILS') returning id
    `;
    const agreed = await loadPrivateWorkAgreedNet(db, org!.id, project!.id);
    expect(agreed).toBeNull();
    const screen = await loadPrivateWorksScreen(
      {
        db,
        userId: '00000000-0000-4000-8000-000000000003',
        organizationId: org!.id,
        organization: { timezone: 'Asia/Jerusalem', baseCurrency: 'ILS' },
        permissions: new Set(['private_works.read', 'private_works.manage']),
      } as unknown as OrgContext,
      project!.id,
      null,
    );
    expect(screen.unavailable).toBe(true);
    expect(screen.works).toEqual([]);
  });
});
