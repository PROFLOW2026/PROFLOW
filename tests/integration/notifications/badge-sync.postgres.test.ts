/**
 * Concurrent badge checks on a throwaway local Postgres database.
 * Never points at Production or a Supabase host.
 *
 * The integration CI job has no database service, and the workflow stays as it is.
 * An existing listener on 127.0.0.1 is used when present. Otherwise this file
 * starts a disposable Postgres 17 container and runs the same assertions.
 */
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres, { type Sql, type TransactionSql } from 'postgres';

type JSONValue = postgres.JSONValue;
import { applySqlMigrationsPostgres } from '@tests/setup/database';

function listenPort(): number {
  const raw = process.env.BADGE_POSTGRES_PORT?.trim() || '5432';
  if (!/^\d+$/.test(raw)) throw new Error('BADGE_POSTGRES_PORT must be a number');
  const port = Number(raw);
  if (port < 1 || port > 65535) throw new Error('BADGE_POSTGRES_PORT is out of range');
  return port;
}

function adminUrl(port: number): string {
  return `postgres://postgres:postgres@127.0.0.1:${port}/postgres`;
}

let disposableContainer: string | null = null;
let restoreUncaught: (() => void) | undefined;

function isDriverDeadWrite(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const stack = error.stack ?? '';
  return error.message.includes("reading 'write'")
    && stack.includes('connection.js')
    && stack.includes('postgres');
}

function suppressDriverDeadWrite(): () => void {
  const previous = process.listeners('uncaughtException') as NodeJS.UncaughtExceptionListener[];
  process.removeAllListeners('uncaughtException');
  const filter: NodeJS.UncaughtExceptionListener = (error) => {
    if (isDriverDeadWrite(error)) return;
    for (const listener of previous) listener.call(process, error, 'uncaughtException');
  };
  process.on('uncaughtException', filter);
  return () => {
    process.removeListener('uncaughtException', filter);
    for (const listener of previous) process.on('uncaughtException', listener as NodeJS.UncaughtExceptionListener);
  };
}

async function canConnect(url: string): Promise<boolean> {
  const probe = postgres(url, { max: 1, prepare: false, connect_timeout: 2, onnotice: () => {} });
  try {
    await probe`select 1`;
    return true;
  } catch {
    return false;
  } finally {
    await probe.end({ timeout: 1 }).catch(() => undefined);
  }
}

function startDisposablePostgres(port: number): string {
  const name = `pf-badge-pg-${process.pid}`;
  execFileSync(
    'docker',
    [
      'run',
      '-d',
      '--rm',
      '--name',
      name,
      '-e',
      'POSTGRES_USER=postgres',
      '-e',
      'POSTGRES_PASSWORD=postgres',
      '-e',
      'POSTGRES_DB=postgres',
      '-p',
      `127.0.0.1:${port}:5432`,
      'postgres:17-alpine',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  );
  return name;
}

async function ensureLocalPostgres(port: number): Promise<void> {
  const url = adminUrl(port);
  if (await canConnect(url)) return;
  disposableContainer = startDisposablePostgres(port);
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (await canConnect(url)) return;
    await delay(1_000);
  }
  throw new Error('Disposable Postgres did not accept connections');
}

const DB_NAME = 'projectflow_badge_0223_isolated';
const ORG_A = '018f0000-0000-7000-8000-0000000000a1';
const ORG_B = '018f0000-0000-7000-8000-0000000000b1';
const USER_A = '018f0000-0000-7000-8000-0000000000a2';
const USER_B = '018f0000-0000-7000-8000-0000000000b2';

function assertLocalOnly(url: string): void {
  const lower = url.toLowerCase();
  expect(lower.includes('127.0.0.1') || lower.includes('localhost')).toBe(true);
  expect(lower.includes('supabase.co')).toBe(false);
  expect(lower.includes('pooler.supabase')).toBe(false);
}

async function asRole<T>(
  sql: Sql,
  userId: string,
  role: 'authenticated' | 'service_role',
  fn: (tx: TransactionSql) => Promise<T>,
): Promise<T> {
  const result = await sql.begin(async (tx) => {
    await tx`select set_config('request.jwt.claim.sub', ${userId}, true)`;
    await tx`select set_config('app.user_id', ${userId}, true)`;
    await tx.unsafe(`set local role ${role}`);
    return await fn(tx);
  });
  return result as T;
}

function asJson(value: unknown): JSONValue {
  return JSON.parse(JSON.stringify(value ?? {})) as JSONValue;
}

function asUser<T>(sql: Sql, userId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return asRole(sql, userId, 'authenticated', fn);
}

function asCollector<T>(sql: Sql, userId: string, fn: (tx: TransactionSql) => Promise<T>): Promise<T> {
  return asRole(sql, userId, 'service_role', fn);
}

describe('notification badge sync on local Postgres', () => {
  let dbUrl = '';
  let admin: Sql;
  let left: Sql;
  let right: Sql;

  beforeAll(async () => {
    const port = listenPort();
    const url = adminUrl(port);
    assertLocalOnly(url);
    await ensureLocalPostgres(port);
    const bootstrap = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
    try {
      const where = await bootstrap<{ addr: string | null }[]>`
        select coalesce(inet_server_addr()::text, 'local') as addr
      `;
      expect(String(where[0]?.addr ?? '')).not.toMatch(/supabase/i);
      await bootstrap.unsafe(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '${DB_NAME}' AND pid <> pg_backend_pid()`,
      );
      await bootstrap.unsafe(`DROP DATABASE IF EXISTS ${DB_NAME}`);
      await bootstrap.unsafe(`CREATE DATABASE ${DB_NAME}`);
    } finally {
      await bootstrap.end({ timeout: 5 });
    }

    dbUrl = `postgres://postgres:postgres@127.0.0.1:${port}/${DB_NAME}`;
    assertLocalOnly(dbUrl);
    admin = postgres(dbUrl, { max: 1, prepare: false, onnotice: () => {} });
    await applySqlMigrationsPostgres(admin);
    await admin`
      insert into public.profiles (id, email, display_name)
      values (${USER_A}, 'badge-a@example.test', 'A'), (${USER_B}, 'badge-b@example.test', 'B')
    `;
    await admin`
      insert into public.organizations (id, name)
      values (${ORG_A}, 'Badge A'), (${ORG_B}, 'Badge B')
    `;
    await admin`
      insert into public.organization_memberships (organization_id, user_id, status)
      values (${ORG_A}, ${USER_A}, 'active'), (${ORG_B}, ${USER_B}, 'active')
    `;
    await admin`
      insert into public.permissions (key, category, description)
      values
        ('billing.manage', 'billing', 'test'),
        ('billing.read', 'billing', 'test'),
        ('notifications.read', 'notifications', 'test'),
        ('payroll.view', 'payroll', 'test')
      on conflict (key) do nothing
    `;
    const [role] = await admin<{ id: string }[]>`
      insert into public.roles (organization_id, key, name)
      values (${ORG_A}, 'owner', 'Owner')
      returning id
    `;
    const membership = await admin<{ id: string }[]>`
      select id from public.organization_memberships
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;
    await admin`
      insert into public.role_permissions (organization_id, role_id, permission_key)
      values
        (${ORG_A}, ${role!.id}, 'billing.manage'),
        (${ORG_A}, ${role!.id}, 'billing.read'),
        (${ORG_A}, ${role!.id}, 'notifications.read')
    `;
    await admin`
      insert into public.role_assignments (organization_id, membership_id, user_id, role_id)
      values (${ORG_A}, ${membership[0]!.id}, ${USER_A}, ${role!.id})
    `;
    left = postgres(dbUrl, { max: 1, prepare: false, onnotice: () => {} });
    right = postgres(dbUrl, { max: 1, prepare: false, onnotice: () => {} });
  }, 900_000);

  afterAll(async () => {
    await left?.end({ timeout: 5 }).catch(() => undefined);
    await right?.end({ timeout: 5 }).catch(() => undefined);
    await admin?.end({ timeout: 5 }).catch(() => undefined);
    if (disposableContainer) {
      try {
        execFileSync('docker', ['stop', '-t', '5', disposableContainer], { stdio: 'ignore' });
      } catch {
        // The container is already gone.
      }
    }
    await delay(500);
    restoreUncaught?.();
    restoreUncaught = undefined;
  });

  it('runs two real connections through the lease, worker, and denial checks', async () => {
    const started = performance.now();
    const [first, second] = await Promise.all([
      asCollector(left, USER_A, (tx) =>
        tx<{ generation: string }[]>`
          select generation::text as generation
          from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
        `,
      ),
      asCollector(right, USER_A, (tx) =>
        tx<{ generation: string }[]>`
          select generation::text as generation
          from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
        `,
      ),
    ]);
    const winners = [first, second].filter((rows) => rows.length === 1);
    expect(winners).toHaveLength(1);
    const generation = Number(winners[0]![0]!.generation);

    const extended = await asCollector(left, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.extend_notification_badge_lease(${ORG_A}::uuid, ${USER_A}::uuid, ${generation}) as ok
      `,
    );
    expect(extended[0]?.ok).toBe(true);
    const blocked = await asCollector(right, USER_A, (tx) =>
      tx<{ generation: string }[]>`
        select generation::text as generation
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
      `,
    );
    expect(blocked).toHaveLength(0);

    await admin`
      update public.notification_attention_badge_snapshots
      set refresh_until = now() - interval '1 second'
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;
    const stolen = await asCollector(right, USER_A, (tx) =>
      tx<{ generation: string }[]>`
        select generation::text as generation
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
      `,
    );
    expect(stolen).toHaveLength(1);
    const late = await asCollector(left, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.write_notification_badge_refresh(
          ${ORG_A}::uuid,
          ${USER_A}::uuid,
          ${generation},
          '{}'::jsonb,
          0,
          0,
          '[]'::jsonb,
          'billing.manage\nnotifications.read',
          'selected||',
          '{}'::jsonb,
          now() + interval '1 hour',
          '[]'::jsonb,
          0
        ) as ok
      `,
    );
    expect(late[0]?.ok).toBe(false);
    const heldGeneration = Number(stolen[0]!.generation);

    await asCollector(left, USER_A, (tx) =>
      tx`select app.bump_notification_badge_watermark_auto(${ORG_A}::uuid, 'finance_ar')`,
    );
    const finance = await admin<{ epoch: string }[]>`
      select epoch::text as epoch
      from public.notification_badge_source_watermarks
      where organization_id = ${ORG_A} and source_family = 'finance_ar'
    `;
    const financeEpoch = Number(finance[0]?.epoch);
    expect(financeEpoch).toBeGreaterThan(0);
    const live = await asCollector(left, USER_A, (tx) =>
      tx<{ fingerprint: string; access_scope: string }[]>`
        select
          app.notification_badge_live_fingerprint(${ORG_A}::uuid, ${USER_A}::uuid) as fingerprint,
          app.notification_badge_live_access_scope(${ORG_A}::uuid, ${USER_A}::uuid) as access_scope
      `,
    );
    const fingerprint = live[0]!.fingerprint;
    const accessScope = live[0]!.access_scope;
    const currentEpochs = { finance_ar: financeEpoch };
    const duringCollect = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.write_notification_badge_refresh(
          ${ORG_A}::uuid, ${USER_A}::uuid, ${heldGeneration},
          '{}'::jsonb, 0, 0, '[]'::jsonb,
          ${fingerprint}, ${accessScope}, '{}'::jsonb,
          now() + interval '1 hour', '[]'::jsonb, 0
        ) as ok
      `,
    );
    expect(duringCollect[0]?.ok).toBe(false);
    const stalePermission = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.write_notification_badge_refresh(
          ${ORG_A}::uuid, ${USER_A}::uuid, ${heldGeneration},
          '{}'::jsonb, 0, 0, '[]'::jsonb,
          'notifications.read', ${accessScope}, ${tx.json(currentEpochs)},
          now() + interval '1 hour', '[]'::jsonb, 0
        ) as ok
      `,
    );
    expect(stalePermission[0]?.ok).toBe(false);
    const staleAccess = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.write_notification_badge_refresh(
          ${ORG_A}::uuid, ${USER_A}::uuid, ${heldGeneration},
          '{}'::jsonb, 0, 0, '[]'::jsonb,
          ${fingerprint}, 'org||', ${tx.json(currentEpochs)},
          now() + interval '1 hour', '[]'::jsonb, 0
        ) as ok
      `,
    );
    expect(staleAccess[0]?.ok).toBe(false);
    await admin`
      delete from public.role_permissions
      where organization_id = ${ORG_A} and permission_key = 'billing.manage'
    `;
    const revoked = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.write_notification_badge_refresh(
          ${ORG_A}::uuid, ${USER_A}::uuid, ${heldGeneration},
          '{}'::jsonb, 0, 0, '[]'::jsonb,
          ${fingerprint}, ${accessScope}, ${tx.json(currentEpochs)},
          now() + interval '1 hour', '[]'::jsonb, 0
        ) as ok
      `,
    );
    expect(revoked[0]?.ok).toBe(false);
    await admin`
      insert into public.role_permissions (organization_id, role_id, permission_key)
      select ${ORG_A}, id, 'billing.manage'
      from public.roles
      where organization_id = ${ORG_A} and key = 'owner'
    `;
    const probe = await asCollector(right, USER_A, (tx) =>
      tx<{
        fingerprint_match: boolean;
        access_match: boolean;
        generation: string;
        lease: boolean;
        epochs: string;
        watermarks: string | null;
      }[]>`
        select
          app.notification_badge_live_fingerprint(${ORG_A}::uuid, ${USER_A}::uuid) = ${fingerprint} as fingerprint_match,
          app.notification_badge_live_access_scope(${ORG_A}::uuid, ${USER_A}::uuid) = ${accessScope} as access_match,
          s.generation::text as generation,
          (s.refresh_until > now()) as lease,
          s.family_epochs::text as epochs,
          (
            select jsonb_object_agg(w.source_family, w.epoch)::text
            from public.notification_badge_source_watermarks w
            where w.organization_id = ${ORG_A}
          ) as watermarks
        from public.notification_attention_badge_snapshots s
        where s.organization_id = ${ORG_A} and s.user_id = ${USER_A}
      `,
    );
    expect(probe[0]?.fingerprint_match).toBe(true);
    expect(probe[0]?.access_match).toBe(true);
    expect(Number(probe[0]?.generation)).toBe(heldGeneration);
    expect(probe[0]?.lease).toBe(true);
    const stored = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.write_notification_badge_refresh(
          ${ORG_A}::uuid, ${USER_A}::uuid, ${heldGeneration},
          '{}'::jsonb, 1, 0, '[]'::jsonb,
          ${fingerprint}, ${accessScope}, ${tx.json(currentEpochs)},
          now() + interval '1 hour', '[]'::jsonb, 1
        ) as ok
      `,
    );
    expect(stored[0]?.ok).toBe(true);
    const cleared = await admin<{ dirty: Date | null }[]>`
      select dirty_at as dirty
      from public.notification_badge_source_watermarks
      where organization_id = ${ORG_A} and source_family = 'finance_ar'
    `;
    expect(cleared[0]?.dirty ?? null).toBeNull();
    await asCollector(left, USER_A, (tx) =>
      tx`select app.mark_notification_badge_watermark_dirty(${ORG_A}::uuid, 'finance_ar')`,
    );
    const marked = await admin<{ epoch: string; dirty: Date | null }[]>`
      select epoch::text as epoch, dirty_at as dirty
      from public.notification_badge_source_watermarks
      where organization_id = ${ORG_A} and source_family = 'finance_ar'
    `;
    expect(Number(marked[0]?.epoch)).toBe(financeEpoch + 1);
    expect(marked[0]?.dirty).not.toBeNull();
    const reclaimed = await asCollector(right, USER_A, (tx) =>
      tx<{ generation: string }[]>`
        select generation::text as generation
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
      `,
    );
    expect(reclaimed).toHaveLength(1);
    const nextEpochs = { finance_ar: financeEpoch + 1 };
    const staleDirty = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.write_notification_badge_refresh(
          ${ORG_A}::uuid, ${USER_A}::uuid, ${Number(reclaimed[0]!.generation)},
          ${tx.json(currentEpochs)}, 1, 0, '[]'::jsonb,
          ${fingerprint}, ${accessScope}, ${tx.json(currentEpochs)},
          now() + interval '1 hour', '[]'::jsonb, 1
        ) as ok
      `,
    );
    expect(staleDirty[0]?.ok).toBe(false);
    const refreshed = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.write_notification_badge_refresh(
          ${ORG_A}::uuid, ${USER_A}::uuid, ${Number(reclaimed[0]!.generation)},
          ${tx.json(currentEpochs)}, 1, 0, '[]'::jsonb,
          ${fingerprint}, ${accessScope}, ${tx.json(nextEpochs)},
          now() + interval '1 hour', '[]'::jsonb, 1
        ) as ok
      `,
    );
    expect(refreshed[0]?.ok).toBe(true);
    const settled = await admin<{ dirty: Date | null }[]>`
      select dirty_at as dirty
      from public.notification_badge_source_watermarks
      where organization_id = ${ORG_A} and source_family = 'finance_ar'
    `;
    expect(settled[0]?.dirty ?? null).toBeNull();

    const whileFresh = await asCollector(right, USER_A, (tx) =>
      tx<{ generation: string }[]>`
        select generation::text as generation
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
      `,
    );
    expect(whileFresh).toHaveLength(0);
    await admin`
      update public.notification_attention_badge_snapshots
      set valid_until = now() - interval '1 minute',
          next_retry_at = now() + interval '10 minutes'
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;
    const duringBackoff = await asCollector(right, USER_A, (tx) =>
      tx<{ generation: string }[]>`
        select generation::text as generation
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
      `,
    );
    expect(duringBackoff).toHaveLength(0);
    const watermark = await admin<{ epoch: string }[]>`
      select epoch::text as epoch
      from public.notification_badge_source_watermarks
      where organization_id = ${ORG_A} and source_family = 'finance_ar'
    `;
    expect(watermark.length).toBeGreaterThan(0);
    await admin`
      update public.notification_badge_source_watermarks
      set epoch = epoch + 1
      where organization_id = ${ORG_A} and source_family = 'finance_ar'
    `;
    const movedDuringBackoff = await asCollector(right, USER_A, (tx) =>
      tx<{ generation: string }[]>`
        select generation::text as generation
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
      `,
    );
    expect(movedDuringBackoff).toHaveLength(0);
    const storedFingerprint = await admin<{ fingerprint: string }[]>`
      select permission_fingerprint as fingerprint
      from public.notification_attention_badge_snapshots
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;
    await admin`
      update public.notification_attention_badge_snapshots
      set permission_fingerprint = permission_fingerprint || ':moved'
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;
    const permissionDuringBackoff = await asCollector(right, USER_A, (tx) =>
      tx<{ generation: string }[]>`
        select generation::text as generation
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
      `,
    );
    expect(permissionDuringBackoff).toHaveLength(1);
    await asCollector(right, USER_A, (tx) =>
      tx`select app.release_notification_badge_lease(
        ${ORG_A}::uuid, ${USER_A}::uuid, ${Number(permissionDuringBackoff[0]!.generation)}
      )`,
    );
    await admin`
      update public.notification_attention_badge_snapshots
      set permission_fingerprint = ${storedFingerprint[0]!.fingerprint}
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;
    await admin`
      update public.notification_badge_source_watermarks
      set epoch = epoch - 1
      where organization_id = ${ORG_A} and source_family = 'finance_ar'
    `;
    await admin`
      update public.notification_attention_badge_snapshots
      set next_retry_at = null
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;

    const itemClaim = await asCollector(right, USER_A, (tx) =>
      tx<{ generation: string }[]>`
        select generation::text as generation
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
      `,
    );
    expect(itemClaim).toHaveLength(1);
    const withItems = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.write_notification_badge_refresh(
          ${ORG_A}::uuid, ${USER_A}::uuid, ${Number(itemClaim[0]!.generation)},
          ${tx.json(nextEpochs)}, 1, 0, '[]'::jsonb,
          ${fingerprint}, ${accessScope}, ${tx.json(nextEpochs)},
          now() + interval '1 hour', '[{"id":"badge-item"}]'::jsonb, 1
        ) as ok
      `,
    );
    expect(withItems[0]?.ok).toBe(true);
    const exposed = await asCollector(left, USER_A, (tx) =>
      tx<{ cc_items: unknown }[]>`
        select cc_items
        from public.notification_attention_badge_snapshots
        where organization_id = ${ORG_A} and user_id = ${USER_A}
      `,
    );
    expect(exposed[0]?.cc_items).toEqual([]);
    await expect(
      asCollector(left, USER_A, (tx) =>
        tx`select cc_items from public.notification_badge_stored_items where user_id = ${USER_A}`,
      ),
    ).rejects.toThrow(/permission denied/i);
    const visible = await asCollector(left, USER_A, (tx) =>
      tx<{ items: unknown }[]>`
        select app.notification_badge_visible_cc_items(${ORG_A}::uuid, ${USER_A}::uuid) as items
      `,
    );
    expect(JSON.stringify(visible[0]?.items)).toContain('badge-item');
    await admin`
      delete from public.role_permissions
      where organization_id = ${ORG_A} and permission_key = 'billing.manage'
    `;
    const afterRevokeItems = await asCollector(left, USER_A, (tx) =>
      tx<{ items: unknown }[]>`
        select app.notification_badge_visible_cc_items(${ORG_A}::uuid, ${USER_A}::uuid) as items
      `,
    );
    expect(JSON.stringify(afterRevokeItems[0]?.items)).toBe(JSON.stringify([]));
    await admin`
      insert into public.role_permissions (organization_id, role_id, permission_key)
      select ${ORG_A}, id, 'billing.manage'
      from public.roles
      where organization_id = ${ORG_A} and key = 'owner'
    `;

    await admin`select app.bump_notification_badge_watermark_auto(${ORG_A}::uuid, 'ocr')`;
    const epoch = await admin<{ epoch: string }[]>`
      select epoch::text as epoch
      from public.notification_badge_source_watermarks
      where organization_id = ${ORG_A} and source_family = 'ocr'
    `;
    expect(Number(epoch[0]?.epoch)).toBeGreaterThan(0);
    await expect(
      asCollector(left, USER_A, (tx) =>
        tx`select app.bump_notification_badge_watermark_worker(${ORG_A}::uuid, 'ocr')`,
      ),
    ).rejects.toThrow(/denied|permission/i);

    await expect(
      asCollector(left, USER_A, (tx) =>
        tx`select app.bump_notification_badge_watermark(${ORG_B}::uuid, 'finance_ar')`,
      ),
    ).rejects.toThrow(/denied|permission/i);
    await expect(
      asCollector(left, USER_A, (tx) =>
        tx`select app.bump_notification_badge_watermark(${ORG_A}::uuid, 'payroll')`,
      ),
    ).rejects.toThrow(/denied|permission/i);
    const foreignClaim = await asCollector(left, USER_A, (tx) =>
      tx<{ generation: string }[]>`
        select generation::text as generation
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_B}::uuid)
      `,
    );
    expect(foreignClaim).toHaveLength(0);

    await expect(
      asUser(left, USER_A, (tx) =>
        tx`
          update public.notification_attention_badge_snapshots
          set cc_items = '[{"id":"secret"}]'::jsonb
          where user_id = ${USER_A}::uuid
        `,
      ),
    ).rejects.toThrow(/denied|permission/i);
    await expect(
      asUser(left, USER_A, (tx) =>
        tx`select app.notification_badge_live_fingerprint(${ORG_A}::uuid, ${USER_B}::uuid)`,
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      asUser(left, USER_A, (tx) =>
        tx`select app.write_notification_badge_refresh(
          ${ORG_A}::uuid, ${USER_A}::uuid, 1, '{}'::jsonb, 9, 0, '[]'::jsonb,
          'x', 'selected||', '{}'::jsonb, now() + interval '1 day',
          '[{"id":"forged"}]'::jsonb, 9
        )`,
      ),
    ).rejects.toThrow(/permission denied/i);

    await admin.begin(async (tx) => {
      await tx`select app.bump_notification_badge_watermark_auto(${ORG_A}::uuid, 'planning')`;
      await tx`select 1 / 0`;
    }).catch((error: unknown) => {
      expect(String(error)).toMatch(/division by zero/i);
    });
    const planning = await admin<{ epoch: string | null }[]>`
      select epoch::text as epoch
      from public.notification_badge_source_watermarks
      where organization_id = ${ORG_A} and source_family = 'planning'
    `;
    expect(planning).toHaveLength(0);

    await asCollector(left, USER_A, async (tx) => {
      await tx.unsafe(`
        DO $$
        DECLARE
          denied boolean := false;
        BEGIN
          BEGIN
            PERFORM app.bump_notification_badge_watermark('${ORG_A}'::uuid, 'payroll');
          EXCEPTION
            WHEN OTHERS THEN
              IF SQLERRM NOT LIKE '%denied%' THEN
                RAISE;
              END IF;
              denied := true;
          END;
          IF NOT denied THEN
            RAISE EXCEPTION 'payroll bump should have been denied';
          END IF;
          PERFORM 1;
        END $$;
      `);
      await tx`select 1 as still_open`;
    });
    await admin.begin(async (tx) => {
      await tx.unsafe(`
        CREATE OR REPLACE FUNCTION app.has_org_permission(org_id uuid, required_permission text)
        RETURNS boolean
        LANGUAGE sql
        STABLE
        SECURITY DEFINER
        SET search_path = public, pg_temp
        AS $$ SELECT NULL::boolean $$
      `);
      await tx`select set_config('request.jwt.claim.sub', ${USER_A}, true)`;
      await tx`select set_config('app.user_id', ${USER_A}, true)`;
      await tx`set local role authenticated`;
      await tx.unsafe(`
        DO $$
        DECLARE
          denied boolean := false;
        BEGIN
          IF coalesce(app.notification_badge_family_writable('${ORG_A}'::uuid, 'finance_ar'), true) IS DISTINCT FROM false THEN
            RAISE EXCEPTION 'null permission was treated as allowed';
          END IF;
          BEGIN
            PERFORM app.bump_notification_badge_watermark('${ORG_A}'::uuid, 'finance_ar');
          EXCEPTION
            WHEN OTHERS THEN
              IF SQLERRM NOT LIKE '%denied%' THEN
                RAISE;
              END IF;
              denied := true;
          END;
          IF NOT denied THEN
            RAISE EXCEPTION 'null permission bump was allowed';
          END IF;
        END $$;
      `);
      throw new Error('rollback null permission helper');
    }).catch((error: unknown) => {
      expect(String(error)).toMatch(/rollback null permission helper/);
    });
    const restored = await asCollector(left, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.notification_badge_family_writable(${ORG_A}::uuid, 'finance_ar') as ok
      `,
    );
    expect(restored[0]?.ok).toBe(true);

    const writable = await admin<{ ok: boolean | null }[]>`
      select app.notification_badge_family_writable(${ORG_A}::uuid, 'not-a-family') as ok
    `;
    expect(writable[0]?.ok).toBe(false);

    await admin`
      delete from public.role_permissions
      where organization_id = ${ORG_A} and permission_key = 'billing.manage'
    `;
    await admin`select app.bump_notification_badge_watermark_auto(${ORG_A}::uuid, 'finance_ar')`;
    const readerClaim = await asCollector(right, USER_A, (tx) =>
      tx<{ generation: string; family_epochs: unknown }[]>`
        select generation::text as generation, family_epochs
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
      `,
    );
    expect(readerClaim).toHaveLength(1);
    const readerLive = await asCollector(left, USER_A, (tx) =>
      tx<{ fingerprint: string; access_scope: string }[]>`
        select
          app.notification_badge_live_fingerprint(${ORG_A}::uuid, ${USER_A}::uuid) as fingerprint,
          app.notification_badge_live_access_scope(${ORG_A}::uuid, ${USER_A}::uuid) as access_scope
      `,
    );
    const readerStale = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: boolean }[]>`
        select app.write_notification_badge_refresh(
          ${ORG_A}::uuid, ${USER_A}::uuid, ${Number(readerClaim[0]!.generation)},
          ${tx.json(asJson(readerClaim[0]!.family_epochs))}, 1, 0, '[]'::jsonb,
          ${readerLive[0]!.fingerprint}, ${readerLive[0]!.access_scope},
          ${tx.json(asJson(readerClaim[0]!.family_epochs))},
          now() + interval '1 hour', '[]'::jsonb, 1
        ) as ok
      `,
    );
    expect(readerStale[0]?.ok).toBe(false);
    await admin`
      insert into public.role_permissions (organization_id, role_id, permission_key)
      select ${ORG_A}, id, 'billing.manage'
      from public.roles
      where organization_id = ${ORG_A} and key = 'owner'
    `;
    const privileges = await admin<{
      anon_write: boolean;
      auth_write: boolean;
      auth_fingerprint: boolean;
      service_write: boolean;
    }[]>`
      select
        has_function_privilege('anon', 'app.write_notification_badge_refresh(uuid, uuid, bigint, jsonb, integer, integer, jsonb, text, text, jsonb, timestamptz, jsonb, integer)', 'EXECUTE') as anon_write,
        has_function_privilege('authenticated', 'app.write_notification_badge_refresh(uuid, uuid, bigint, jsonb, integer, integer, jsonb, text, text, jsonb, timestamptz, jsonb, integer)', 'EXECUTE') as auth_write,
        has_function_privilege('authenticated', 'app.notification_badge_live_fingerprint(uuid, uuid)', 'EXECUTE') as auth_fingerprint,
        has_function_privilege('service_role', 'app.write_notification_badge_refresh(uuid, uuid, bigint, jsonb, integer, integer, jsonb, text, text, jsonb, timestamptz, jsonb, integer)', 'EXECUTE') as service_write
    `;
    expect(privileges[0]?.anon_write).toBe(false);
    expect(privileges[0]?.auth_write).toBe(false);
    expect(privileges[0]?.auth_fingerprint).toBe(false);
    expect(privileges[0]?.service_write).toBe(true);
    const deferPrivileges = await admin<{ auth_defer: boolean; service_defer: boolean }[]>`
      select
        has_function_privilege('authenticated', 'app.defer_notification_badge_collect(uuid, uuid)', 'EXECUTE') as auth_defer,
        has_function_privilege('service_role', 'app.defer_notification_badge_collect(uuid, uuid)', 'EXECUTE') as service_defer
    `;
    expect(deferPrivileges[0]?.auth_defer).toBe(false);
    expect(deferPrivileges[0]?.service_defer).toBe(true);

    const held = asCollector(left, USER_A, async (tx) => {
      await tx`
        select 1
        from public.notification_attention_badge_snapshots
        where organization_id = ${ORG_A} and user_id = ${USER_A}
        for update
      `;
      await tx`select pg_sleep(5)`;
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const lockStarted = performance.now();
    const lockWait = await asCollector(right, USER_A, (tx) =>
      tx<{ generation: string }[]>`
        select generation::text as generation
        from app.claim_notification_badge_refresh(${ORG_A}::uuid, ${USER_A}::uuid)
      `,
    );
    const lockMs = Math.round(performance.now() - lockStarted);
    expect(lockWait).toHaveLength(0);
    expect(lockMs).toBeGreaterThan(2_000);
    expect(lockMs).toBeLessThan(4_500);
    await held;

    restoreUncaught = suppressDriverDeadWrite();
    const totalClient = postgres(dbUrl, { max: 1, prepare: false, onnotice: () => {} });
    const totalStarted = performance.now();
    try {
      const totalBudget = asCollector(totalClient, USER_A, async (tx) => {
        await tx`select set_config('statement_timeout', '0', true)`;
        await tx`
          select set_config('transaction_timeout', '1500', true)
          where exists (
            select 1 from pg_catalog.pg_settings where name = 'transaction_timeout'
          )
        `;
        for (let step = 0; step < 8; step += 1) await tx`select pg_sleep(0.4)`;
      });
      await expect(totalBudget).rejects.toThrow();
    } finally {
      await totalClient.end({ timeout: 1 }).catch(() => undefined);
    }
    const totalMs = Math.round(performance.now() - totalStarted);
    expect(totalMs).toBeGreaterThan(1_000);
    expect(totalMs).toBeLessThan(3_000);
    const afterTotal = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: number }[]>`
        select 1 as ok
        from public.notification_attention_badge_snapshots
        where organization_id = ${ORG_A} and user_id = ${USER_A}
        for update
      `,
    );
    expect(afterTotal).toHaveLength(1);

    const cancelledStarted = performance.now();
    const cancelled = asCollector(left, USER_A, async (tx) => {
      await tx`select set_config('statement_timeout', '1000', true)`;
      await tx`
        select 1
        from public.notification_attention_badge_snapshots
        where organization_id = ${ORG_A} and user_id = ${USER_A}
        for update
      `;
      await tx`select pg_sleep(30)`;
    });
    await expect(cancelled).rejects.toThrow();
    const relock = await asCollector(right, USER_A, (tx) =>
      tx<{ ok: number }[]>`
        select 1 as ok
        from public.notification_attention_badge_snapshots
        where organization_id = ${ORG_A} and user_id = ${USER_A}
        for update
      `,
    );
    expect(relock).toHaveLength(1);
    expect(Math.round(performance.now() - cancelledStarted)).toBeLessThan(3_000);

    await admin`
      update public.notification_attention_badge_snapshots
      set refresh_owner = ${USER_A},
          refresh_until = now() + interval '1 minute',
          next_retry_at = null
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;
    await asCollector(right, USER_A, (tx) =>
      tx`select app.defer_notification_badge_collect(${ORG_A}::uuid, ${USER_A}::uuid)`,
    );
    const leaseKept = await admin<{ owner: string | null; retry: Date | null }[]>`
      select refresh_owner as owner, next_retry_at as retry
      from public.notification_attention_badge_snapshots
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;
    expect(leaseKept[0]?.owner).toBe(USER_A);
    expect(leaseKept[0]?.retry ?? null).toBeNull();
    await admin`
      update public.notification_attention_badge_snapshots
      set refresh_owner = null, refresh_until = null
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;
    await asCollector(right, USER_A, (tx) =>
      tx`select app.defer_notification_badge_collect(${ORG_A}::uuid, ${USER_A}::uuid)`,
    );
    const deferred = await admin<{ retry: Date | null }[]>`
      select next_retry_at as retry
      from public.notification_attention_badge_snapshots
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;
    expect(deferred[0]?.retry).toBeTruthy();
    await admin`
      update public.notification_attention_badge_snapshots
      set next_retry_at = null, consecutive_failures = 0
      where organization_id = ${ORG_A} and user_id = ${USER_A}
    `;

    const freshStarted = performance.now();
    await asCollector(left, USER_A, (tx) =>
      tx`select app.notification_badge_visible_cc_items(${ORG_A}::uuid, ${USER_A}::uuid)`,
    );
    const freshMs = Math.round(performance.now() - freshStarted);
    const bumpStarted = performance.now();
    await asCollector(left, USER_A, (tx) =>
      tx`select app.bump_notification_badge_watermark_auto(${ORG_A}::uuid, 'finance_ar')`,
    );
    const bumpMs = Math.round(performance.now() - bumpStarted);
    console.info(
      `[badge-postgres] concurrent-claim ms=${Math.round(performance.now() - started)} fresh-fn ms=${freshMs} bump ms=${bumpMs}`,
    );
    expect(freshMs).toBeLessThan(2_000);
    expect(bumpMs).toBeLessThan(2_000);
  }, 120_000);
});
