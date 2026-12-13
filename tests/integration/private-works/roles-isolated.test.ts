import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '@drizzle/schema';
import { seedSystemData } from '@drizzle/seed/system';
import { createOrganization } from '@/modules/tenancy/application/create-organization';
import { insertMembership } from '@/modules/tenancy/data/organizations.repository';
import { assignRole } from '@/modules/rbac';
import { withUserContext } from '@/shared/db/client';
import type { DbExecutor } from '@/shared/db/types';

const url = 'postgres://postgres:postgres@127.0.0.1:55433/private_works_test';

function assertIsolated(): void {
  const mapped = execFileSync('docker', ['port', 'exlfy-private-works-test', '5432/tcp'], {
    encoding: 'utf8',
  }).trim();
  if (!mapped.includes('127.0.0.1:55433')) {
    throw new Error(`isolated port mismatch: ${mapped}`);
  }
}

async function visibleCount(
  db: DbExecutor,
  userId: string,
  statement: ReturnType<typeof sql>,
  includePrivate: boolean,
): Promise<number> {
  return withUserContext(
    userId,
    async (tx) => {
      if (includePrivate) {
        await tx.execute(sql`select set_config('app.include_private_works', 'on', true)`);
      }
      const rows = await tx.execute(statement);
      return Array.isArray(rows) ? rows.length : 0;
    },
    db,
  );
}

describe('private works live roles', () => {
  const client = postgres(url, { max: 4 });
  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as DbExecutor;
  const ownerId = randomUUID();
  const financeId = randomUUID();
  const managerId = randomUUID();
  const workerId = randomUUID();
  const employeeId = randomUUID();
  const limitedId = randomUUID();
  const outsiderId = randomUUID();
  const customerId = randomUUID();
  const contractorId = randomUUID();
  let orgId = '';
  let projectId = '';
  let workId = '';
  let privateBillId = '';
  let privatePaymentId = '';
  let manualBillId = '';

  beforeAll(async () => {
    assertIsolated();
    const [database] = await client<{ name: string }[]>`select current_database() as name`;
    if (database?.name !== 'private_works_test') throw new Error(database?.name ?? 'no database');

    await seedSystemData(db);
    const people = [
      [ownerId, 'pw-owner'],
      [financeId, 'pw-finance'],
      [managerId, 'pw-manager'],
      [workerId, 'pw-worker'],
      [employeeId, 'pw-employee'],
      [limitedId, 'pw-limited'],
      [outsiderId, 'pw-outsider'],
      [customerId, 'pw-customer'],
      [contractorId, 'pw-contractor'],
    ] as const;
    for (const [id, name] of people) {
      await client`
        insert into profiles (id, email, display_name)
        values (${id}, ${`${name}-${id.slice(0, 8)}@example.test`}, ${name})
      `;
    }

    const founded = await withUserContext(
      ownerId,
      (tx) => createOrganization(tx, ownerId, { name: `עבודות פרטיות ${ownerId.slice(0, 8)}`, countryCode: 'IL' }),
      db,
    );
    orgId = founded.organization.id;
    const other = await withUserContext(
      outsiderId,
      (tx) => createOrganization(tx, outsiderId, { name: `ארגון אחר ${outsiderId.slice(0, 8)}`, countryCode: 'IL' }),
      db,
    );

    const roleRows = await client<{ id: string; key: string }[]>`
      select id, key from roles where organization_id = ${orgId}
    `;
    const roleId = (key: string) => {
      const row = roleRows.find((role) => role.key === key);
      if (!row) throw new Error(`missing role ${key}`);
      return row.id;
    };
    const members = [
      [financeId, 'finance'],
      [managerId, 'manager'],
      [workerId, 'worker'],
      [employeeId, 'employee'],
    ] as const;
    for (const [userId, key] of members) {
      const membership = await insertMembership(db, { organizationId: orgId, userId });
      await assignRole(db, {
        organizationId: orgId,
        membershipId: membership.id,
        userId,
        roleId: roleId(key),
      });
    }

    const [limitedRole] = await client<{ id: string }[]>`
      insert into roles (organization_id, key, name, rank)
      values (${orgId}, 'site_limited', 'Limited', 80)
      returning id
    `;
    await client`
      insert into role_permissions (organization_id, role_id, permission_key)
      values
        (${orgId}, ${limitedRole!.id}, 'billing.read'),
        (${orgId}, ${limitedRole!.id}, 'projects.read'),
        (${orgId}, ${limitedRole!.id}, 'org.read')
    `;
    const limitedMembership = await insertMembership(db, { organizationId: orgId, userId: limitedId });
    await assignRole(db, {
      organizationId: orgId,
      membershipId: limitedMembership.id,
      userId: limitedId,
      roleId: limitedRole!.id,
    });

    const [project] = await client<{ id: string }[]>`
      insert into projects (organization_id, name, currency)
      values (${orgId}, 'פרויקט קבלה', 'ILS')
      returning id
    `;
    projectId = project!.id;
    const [work] = await client<{ id: string }[]>`
      insert into private_works (organization_id, project_id, label, currency)
      values (${orgId}, ${projectId}, 'דירה 12', 'ILS')
      returning id
    `;
    workId = work!.id;
    await client`
      insert into private_work_value_events (
        organization_id, project_id, private_work_id, event_kind, amount_net, currency, effective_date
      ) values (${orgId}, ${projectId}, ${workId}, 'original', 25000, 'ILS', current_date)
    `;
    const [privateBill] = await client<{ id: string }[]>`
      insert into billing_records (
        organization_id, project_id, source_kind, source_id, kind, status, issue_date,
        subtotal_amount, tax_amount, total_amount, vat_mode, currency
      ) values (
        ${orgId}, ${projectId}, 'private_work', ${workId}, 'invoice', 'finalized', current_date,
        12000, 0, 12000, 'zero', 'ILS'
      ) returning id
    `;
    privateBillId = privateBill!.id;
    const [privatePayment] = await client<{ id: string }[]>`
      insert into payments (
        organization_id, billing_record_id, amount, currency, payment_date, status, amount_basis
      ) values (${orgId}, ${privateBillId}, 8000, 'ILS', current_date, 'recorded', 'net')
      returning id
    `;
    privatePaymentId = privatePayment!.id;
    const [manualBill] = await client<{ id: string }[]>`
      insert into billing_records (
        organization_id, project_id, source_kind, kind, status, issue_date,
        subtotal_amount, tax_amount, total_amount, vat_mode, currency
      ) values (
        ${orgId}, ${projectId}, 'manual', 'invoice', 'finalized', current_date,
        150000, 0, 150000, 'zero', 'ILS'
      ) returning id
    `;
    manualBillId = manualBill!.id;

    const [clientRow] = await client<{ id: string }[]>`
      insert into clients (organization_id, name) values (${orgId}, 'מזמין') returning id
    `;
    const [vendor] = await client<{ id: string }[]>`
      insert into vendors (organization_id, name) values (${orgId}, 'קבלן') returning id
    `;
    const [customerPrincipal] = await client<{ id: string }[]>`
      insert into external_principals (email, display_name, auth_user_id)
      values (${`customer-${customerId.slice(0, 8)}@example.test`}, 'מזמין פורטל', ${customerId})
      returning id
    `;
    const [contractorPrincipal] = await client<{ id: string }[]>`
      insert into external_principals (email, display_name, auth_user_id)
      values (${`contractor-${contractorId.slice(0, 8)}@example.test`}, 'קבלן פורטל', ${contractorId})
      returning id
    `;
    await client`
      insert into external_access_grants (
        organization_id, principal_id, portal_kind, client_id, project_id, status
      ) values (
        ${orgId}, ${customerPrincipal!.id}, 'customer', ${clientRow!.id}, ${projectId}, 'active'
      )
    `;
    await client`
      insert into external_access_grants (
        organization_id, principal_id, portal_kind, vendor_id, project_id, status, scopes
      ) values (
        ${orgId}, ${contractorPrincipal!.id}, 'contractor', ${vendor!.id}, ${projectId}, 'active', '[]'::jsonb
      )
    `;

    const [mixed] = await client<{ n: string }[]>`
      select count(*)::text as n
      from payments p
      join payment_applications a on a.payment_id = p.id
      join billing_records b on b.id = a.billing_record_id
      where p.billing_record_id is null
        and b.source_kind = 'private_work'
        and p.organization_id = ${orgId}
    `;
    if (Number(mixed?.n) !== 0) throw new Error('private receipt is reachable with a null billing record');
    void other;
  }, 180_000);

  afterAll(async () => {
    await client.end();
  });

  it('hides private bills and receipts from every role that was not granted them', async () => {
    const privateBill = sql`select id from billing_records where id = ${privateBillId}`;
    const privatePay = sql`select id from payments where id = ${privatePaymentId}`;
    const manual = sql`select id from billing_records where id = ${manualBillId}`;
    const work = sql`select id from private_works where id = ${workId}`;

    expect(await visibleCount(db, ownerId, privateBill, true)).toBe(1);
    expect(await visibleCount(db, ownerId, privatePay, true)).toBe(1);
    expect(await visibleCount(db, ownerId, work, true)).toBe(1);
    expect(await visibleCount(db, ownerId, privateBill, false)).toBe(0);
    expect(await visibleCount(db, financeId, privateBill, true)).toBe(1);
    expect(await visibleCount(db, financeId, privatePay, true)).toBe(1);
    expect(await visibleCount(db, managerId, privateBill, true)).toBe(0);
    expect(await visibleCount(db, managerId, privatePay, true)).toBe(0);
    expect(await visibleCount(db, managerId, manual, true)).toBe(1);
    expect(await visibleCount(db, workerId, privateBill, true)).toBe(0);
    expect(await visibleCount(db, workerId, manual, true)).toBe(0);
    expect(await visibleCount(db, employeeId, privateBill, true)).toBe(0);
    expect(await visibleCount(db, limitedId, privateBill, true)).toBe(0);
    expect(await visibleCount(db, limitedId, manual, true)).toBe(0);
    expect(await visibleCount(db, outsiderId, privateBill, true)).toBe(0);
    expect(await visibleCount(db, customerId, privateBill, true)).toBe(0);
    expect(await visibleCount(db, customerId, privatePay, true)).toBe(0);
    expect(await visibleCount(db, contractorId, privateBill, true)).toBe(0);
    expect(await visibleCount(db, contractorId, manual, true)).toBe(0);

    const managerWrite = await withUserContext(
      managerId,
      async (tx) => {
        await tx.execute(sql`select set_config('app.include_private_works', 'on', true)`);
        const updated = await tx.execute(
          sql`update billing_records set updated_at = now() where id = ${privateBillId} returning id`,
        );
        const removed = await tx.execute(
          sql`delete from billing_records where id = ${privateBillId} returning id`,
        );
        return {
          updated: Array.isArray(updated) ? updated.length : 0,
          removed: Array.isArray(removed) ? removed.length : 0,
        };
      },
      db,
    );
    expect(managerWrite.updated).toBe(0);
    expect(managerWrite.removed).toBe(0);

    await expect(
      withUserContext(
        managerId,
        async (tx) => {
          await tx.execute(sql`select set_config('app.include_private_works', 'on', true)`);
          await tx.execute(sql`
            insert into billing_records (
              organization_id, project_id, source_kind, source_id, kind, status, issue_date,
              subtotal_amount, total_amount, vat_mode, currency
            ) values (
              ${orgId}, ${projectId}, 'private_work', ${workId}, 'invoice', 'draft', current_date,
              1, 1, 'zero', 'ILS'
            )
          `);
        },
        db,
      ),
    ).rejects.toThrow();

    const policies = await client<{ tablename: string; policyname: string; cmd: string }[]>`
      select tablename, policyname, cmd
      from pg_policies
      where schemaname = 'public'
        and tablename in (
          'billing_records', 'payments', 'payment_applications',
          'private_works', 'private_work_value_events',
          'private_work_labor_links', 'private_work_cost_links'
        )
    `;
    const names = policies.map((policy) => `${policy.tablename}:${policy.cmd}:${policy.policyname}`);
    expect(names.some((name) => name.includes('billing_records:SELECT'))).toBe(true);
    expect(names.some((name) => name.includes('payments:SELECT'))).toBe(true);
    expect(names.some((name) => name.startsWith('payment_applications:UPDATE'))).toBe(false);
    expect(names.some((name) => name.startsWith('payment_applications:DELETE'))).toBe(false);
  });
});
