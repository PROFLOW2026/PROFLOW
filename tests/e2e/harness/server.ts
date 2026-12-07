import path from 'node:path';
import { config as loadEnv } from 'dotenv';
import { PGlite } from '@electric-sql/pglite';
import postgres from 'postgres';

loadEnv({ path: path.join(process.cwd(), '.env.local') });
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { drizzle } from 'drizzle-orm/pglite';
import * as schema from '@drizzle/schema';
import type { Database } from '@/shared/db/types';
import { applyMigrations } from './migrate';
import { registerStubAuthUser, startAuthStub } from './auth-stub';
import { employeeSupabaseAuthPassword } from '@/modules/employee-app/domain/auth-password';
import {
  AUTH_PORT,
  DATABASE_PORT,
  DUAL_ORG_USER,
  E2E_DUAL_EMPLOYEE,
  E2E_EMPLOYEE_AUTH_PASSWORD_PEPPER,
  E2E_GC_OPS_EMPLOYEE,
  E2E_SINGLE_EMPLOYEE,
  E2E_STORAGE_TOKEN_ENCRYPTION_KEY,
  E2E_SUPABASE_SERVICE_ROLE_KEY,
  GC_OPS_EMPLOYEE,
  SINGLE_EMPLOYEE_USER,
} from './config';
import { isPostgresHarnessMode, resolveHarnessDatabaseUrl } from './database-mode';
import { DATABASE_URL as PGLITE_DATABASE_URL } from './config';
import { bootPostgresHarness } from './postgres-boot';
import { collectAuditRouteFixtures, writeAuditRouteFixtures } from './audit-fixtures';
import { seedWorld } from './seed';
import { writeWorldJson } from './world-json';

/**
 * Entry point for the end-to-end harness process.
 *
 * Brings up database (PGlite socket or external PostgreSQL), applies migrations,
 * seeds the world, starts the auth stand-in, then reports healthy so Playwright
 * can start the application against it.
 */
async function bootPgliteHarness(): Promise<{ socketServer: PGLiteSocketServer; client: PGlite }> {
  const client = new PGlite();
  await client.waitReady;

  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as Database;

  await applyMigrations(client);
  const world = await seedWorld(db);
  await writeWorldJson(world);
  const auditFixtures = await collectAuditRouteFixtures(db, world.organizationId, world);
  await writeAuditRouteFixtures(auditFixtures);

  const socketServer = new PGLiteSocketServer({ db: client, port: DATABASE_PORT, host: '127.0.0.1' });
  await socketServer.start();
  console.log(`[harness] postgres ready on ${DATABASE_PORT}`);
  return { socketServer, client };
}

const HARNESS_EMPLOYEE_PINS: Readonly<Record<string, { readonly pin: string; readonly displayName: string }>> = {
  [E2E_SINGLE_EMPLOYEE.username]: {
    pin: E2E_SINGLE_EMPLOYEE.pin,
    displayName: SINGLE_EMPLOYEE_USER.displayName,
  },
  [E2E_DUAL_EMPLOYEE.username]: {
    pin: E2E_DUAL_EMPLOYEE.pin,
    displayName: DUAL_ORG_USER.displayName,
  },
  [E2E_GC_OPS_EMPLOYEE.username]: {
    pin: E2E_GC_OPS_EMPLOYEE.pin,
    displayName: GC_OPS_EMPLOYEE.displayName,
  },
};

/**
 * A reused Postgres database skips seedWorld, which is what registers the
 * synthetic employee auth emails. Login still reads those emails from the
 * accounts table, so the fresh auth stub must learn them again.
 */
async function registerPersistedEmployeeAuth(): Promise<void> {
  const client = postgres(resolveHarnessDatabaseUrl(PGLITE_DATABASE_URL), {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
  try {
    const usernames = Object.keys(HARNESS_EMPLOYEE_PINS);
    await client`
      update employee_app_accounts
      set failed_login_count = 0,
          locked_until = null
      where username_normalized in ${client(usernames)}
        and failed_login_count > 0
    `;
    const rows = await client<{ username_normalized: string; auth_email: string; user_id: string }[]>`
      select username_normalized, auth_email, user_id::text as user_id
      from employee_app_accounts
      where username_normalized in ${client(usernames)}
    `;
    for (const row of rows) {
      const known = HARNESS_EMPLOYEE_PINS[row.username_normalized];
      if (!known || !row.auth_email) continue;
      registerStubAuthUser(
        { id: row.user_id, email: row.auth_email, displayName: known.displayName },
        employeeSupabaseAuthPassword(known.pin),
      );
    }
    console.log(`[harness] registered ${rows.length} persisted employee auth identities`);
  } finally {
    await client.end({ timeout: 5 });
  }
}

async function main(): Promise<void> {
  process.env.STORAGE_TOKEN_ENCRYPTION_KEY = E2E_STORAGE_TOKEN_ENCRYPTION_KEY;
  process.env.SUPABASE_SERVICE_ROLE_KEY = E2E_SUPABASE_SERVICE_ROLE_KEY;
  process.env.EMPLOYEE_AUTH_PASSWORD_PEPPER = E2E_EMPLOYEE_AUTH_PASSWORD_PEPPER;

  let socketServer: PGLiteSocketServer | undefined;
  let pgliteClient: PGlite | undefined;

  if (isPostgresHarnessMode()) {
    console.log('[harness] mode=postgres');
    await bootPostgresHarness();
    await registerPersistedEmployeeAuth();
  } else {
    console.log('[harness] mode=pglite');
    const pglite = await bootPgliteHarness();
    socketServer = pglite.socketServer;
    pgliteClient = pglite.client;
  }

  const stopAuth = await startAuthStub(AUTH_PORT);

  console.log(`[harness] auth ready on ${AUTH_PORT}`);
  console.log('[harness] ready');

  const shutdown = async () => {
    await stopAuth();
    if (socketServer) {
      await socketServer.stop();
    }
    if (pgliteClient) {
      await pgliteClient.close();
    }
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

main().catch((error: unknown) => {
  console.error('[harness] failed to start', error);
  process.exit(1);
});
