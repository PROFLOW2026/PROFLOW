import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applySqlMigrationsPostgres, splitSqlStatements } from '../../setup/database';

async function reapplyGuards(sql: Sql): Promise<void> {
  const source = readFileSync(
    path.resolve(process.cwd(), 'drizzle/migrations/0225_private_works.sql'),
    'utf8',
  );
  const statements = splitSqlStatements(source).filter((statement) => {
    const body = statement.replace(/^(?:\s|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/)+/g, '');
    return /^\s*(create\s+or\s+replace\s+function|drop\s+trigger|create\s+trigger|drop\s+policy|create\s+policy)/i.test(
      body,
    );
  });
  for (const statement of statements) {
    await sql.unsafe(statement);
  }
}

const databaseUrl = 'postgres://postgres:postgres@127.0.0.1:55433/private_works_test';

function assertIsolatedTarget(): void {
  const url = new URL(databaseUrl);
  if (url.hostname !== '127.0.0.1' || url.port !== '55433' || url.pathname !== '/private_works_test') {
    throw new Error('refusing SQL: target is not the isolated private-works database');
  }
  const published = execFileSync('docker', ['port', 'exlfy-private-works-test', '5432/tcp'], {
    encoding: 'utf8',
  }).trim();
  if (!published.split('\n').some((line) => line.trim() === '127.0.0.1:55433')) {
    throw new Error('refusing SQL: container port is not 127.0.0.1:55433');
  }
}

async function assertServerIdentity(sql: Sql): Promise<void> {
  const [row] = await sql<{ db: string }[]>`select current_database() as db`;
  if (row?.db !== 'private_works_test') {
    throw new Error('refusing SQL: connected database is not private_works_test');
  }
}

describe('private works isolated database', () => {
  const sql = postgres(databaseUrl, { max: 4, prepare: false, onnotice: () => {} });

  beforeAll(async () => {
    assertIsolatedTarget();
    await assertServerIdentity(sql);
    const [ready] = await sql<{ ready: boolean }[]>`
      select to_regclass('public.private_works') is not null as ready
    `;
    if (!ready?.ready) await applySqlMigrationsPostgres(sql);
    await reapplyGuards(sql);
  }, 300_000);

  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('keeps the include flag inside one transaction', async () => {
    await sql.begin(async (tx) => {
      await tx`select set_config('app.include_private_works', 'on', true)`;
      const [inside] = await tx<{ value: string | null }[]>`
        select current_setting('app.include_private_works', true) as value
      `;
      expect(inside?.value).toBe('on');
    });
    const [outside] = await sql<{ value: string | null }[]>`
      select current_setting('app.include_private_works', true) as value
    `;
    expect(outside?.value ?? '').not.toBe('on');
  });

  it('stores the acceptance money once and rejects unsafe private billing', async () => {
    const seeded = await sql.begin(async (tx) => {
      const [org] = await tx<{ id: string }[]>`
        insert into organizations (name) values ('private-works-test') returning id
      `;
      const [user] = await tx<{ id: string }[]>`
        insert into profiles (id, email) values (gen_random_uuid(), 'owner-private-works@test.local') returning id
      `;
      const [membership] = await tx<{ id: string }[]>`
        insert into organization_memberships (organization_id, user_id, status)
        values (${org!.id}, ${user!.id}, 'active') returning id
      `;
      const [role] = await tx<{ id: string }[]>`
        insert into roles (organization_id, key, name, is_protected)
        values (${org!.id}, 'owner', 'Owner', true) returning id
      `;
      await tx`
        insert into permissions (key, category, description) values
          ('billing.read', 'billing', 'test'),
          ('billing.manage', 'billing', 'test'),
          ('projects.read', 'projects', 'test'),
          ('projects.access_all', 'projects', 'test')
        on conflict (key) do nothing
      `;
      await tx`
        insert into role_permissions (organization_id, role_id, permission_key)
        select ${org!.id}, ${role!.id}, key
        from permissions
        where key in (
          'billing.read', 'billing.manage', 'private_works.read', 'private_works.manage',
          'projects.read', 'projects.access_all'
        )
      `;
      await tx`
        insert into role_assignments (organization_id, membership_id, user_id, role_id)
        values (${org!.id}, ${membership!.id}, ${user!.id}, ${role!.id})
      `;
      const [project] = await tx<{ id: string }[]>`
        insert into projects (organization_id, name, currency)
        values (${org!.id}, 'Acceptance', 'ILS') returning id
      `;
      const [work] = await tx<{ id: string }[]>`
        insert into private_works (organization_id, project_id, label, currency)
        values (${org!.id}, ${project!.id}, 'דירה 12', 'ILS') returning id
      `;
      await tx`
        insert into private_work_value_events (
          organization_id, project_id, private_work_id, event_kind, amount_net, currency, effective_date
        ) values (
          ${org!.id}, ${project!.id}, ${work!.id}, 'original', 25000, 'ILS', current_date
        )
      `;
      const [clientBill] = await tx<{ id: string }[]>`
        insert into billing_records (
          organization_id, project_id, source_kind, kind, status, issue_date,
          subtotal_amount, tax_amount, total_amount, vat_mode, currency
        ) values (
          ${org!.id}, ${project!.id}, 'manual', 'invoice', 'finalized', current_date,
          150000, 0, 150000, 'zero', 'ILS'
        ) returning id
      `;
      await tx`
        insert into payments (
          organization_id, billing_record_id, amount, currency, payment_date, status, amount_basis
        ) values (
          ${org!.id}, ${clientBill!.id}, 100000, 'ILS', current_date, 'recorded', 'net'
        )
      `;
      const [privateBill] = await tx<{ id: string }[]>`
        insert into billing_records (
          organization_id, project_id, source_kind, source_id, kind, status, issue_date,
          subtotal_amount, tax_amount, total_amount, vat_mode, currency, customer_snapshot
        ) values (
          ${org!.id}, ${project!.id}, 'private_work', ${work!.id}, 'invoice', 'finalized', current_date,
          12000, 0, 12000, 'zero', 'ILS', '{"name":"דירה 12"}'::jsonb
        ) returning id
      `;
      await tx`
        insert into payments (
          organization_id, billing_record_id, amount, currency, payment_date, status, amount_basis
        ) values (
          ${org!.id}, ${privateBill!.id}, 8000, 'ILS', current_date, 'recorded', 'net'
        )
      `;
      await tx`
        insert into expenses (
          organization_id, project_id, expense_date, net_amount, tax_amount, gross_amount, currency, vat_mode, status
        ) values (
          ${org!.id}, ${project!.id}, current_date, 400000, 0, 400000, 'ILS', 'zero', 'finalized'
        )
      `;
      return { orgId: org!.id, userId: user!.id, projectId: project!.id, workId: work!.id, privateBillId: privateBill!.id };
    });

    const [totals] = await sql<{
      client_billed: string;
      private_billed: string;
      client_paid: string;
      private_paid: string;
      agreed: string;
    }[]>`
      select
        coalesce(sum(subtotal_amount) filter (where source_kind <> 'private_work'), 0)::text as client_billed,
        coalesce(sum(subtotal_amount) filter (where source_kind = 'private_work'), 0)::text as private_billed,
        coalesce((
          select sum(p.amount) from payments p
          join billing_records b on b.id = p.billing_record_id
          where b.project_id = ${seeded.projectId} and b.source_kind <> 'private_work' and p.status = 'recorded'
        ), 0)::text as client_paid,
        coalesce((
          select sum(p.amount) from payments p
          join billing_records b on b.id = p.billing_record_id
          where b.project_id = ${seeded.projectId} and b.source_kind = 'private_work' and p.status = 'recorded'
        ), 0)::text as private_paid,
        coalesce((
          select sum(amount_net) from private_work_value_events
          where project_id = ${seeded.projectId}
        ), 0)::text as agreed
      from billing_records
      where project_id = ${seeded.projectId}
    `;
    expect(Number(totals?.client_billed)).toBe(150000);
    expect(Number(totals?.private_billed)).toBe(12000);
    expect(Number(totals?.client_paid)).toBe(100000);
    expect(Number(totals?.private_paid)).toBe(8000);
    expect(Number(totals?.agreed)).toBe(25000);
    expect(Number(totals?.client_billed) + Number(totals?.private_billed)).toBe(162000);
    expect(Number(totals?.client_paid) + Number(totals?.private_paid)).toBe(108000);

    await expect(
      sql`
        insert into billing_records (
          organization_id, project_id, client_id, source_kind, source_id, kind, status, issue_date,
          subtotal_amount, total_amount, vat_mode, currency
        ) values (
          ${seeded.orgId}, ${seeded.projectId}, gen_random_uuid(), 'private_work', ${seeded.workId},
          'invoice', 'draft', current_date, 1, 1, 'zero', 'ILS'
        )
      `,
    ).rejects.toThrow(/private_work_billing/);

    await expect(
      sql`
        insert into billing_records (
          organization_id, project_id, source_kind, source_id, kind, status, issue_date,
          subtotal_amount, total_amount, retention_amount, vat_mode, currency
        ) values (
          ${seeded.orgId}, ${seeded.projectId}, 'private_work', ${seeded.workId},
          'invoice', 'draft', current_date, 10, 10, 1, 'zero', 'ILS'
        )
      `,
    ).rejects.toThrow(/private_work_billing retention/);

    await expect(
      sql`delete from private_works where id = ${seeded.workId}`,
    ).rejects.toThrow(/private_work_delete|private_work_value_event/);

    await expect(
      sql`update private_work_value_events set amount_net = 1 where private_work_id = ${seeded.workId}`,
    ).rejects.toThrow(/private_work_value_event immutable/);

    const [hidden] = await sql<{ visible: boolean }[]>`
      select app.private_work_billing_visible('private_work', ${seeded.orgId}::uuid, false) as visible
    `;
    expect(hidden?.visible).toBe(false);

    await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claim.sub', ${seeded.userId}, true)`;
      await tx`select set_config('app.user_id', ${seeded.userId}, true)`;
      await tx`select set_config('app.include_private_works', 'on', true)`;
      await tx`set local role authenticated`;
      const [row] = await tx<{
        visible: boolean;
        member: boolean;
        billing: boolean;
        project: boolean;
      }[]>`
        select
          app.private_work_billing_visible('private_work', ${seeded.orgId}::uuid, false) as visible,
          app.is_org_member(${seeded.orgId}::uuid) as member,
          app.uwm_has_permission(${seeded.orgId}::uuid, 'billing.read') as billing,
          app.uwm_can_access_project_context(${seeded.orgId}::uuid, ${seeded.projectId}::uuid) as project
      `;
      expect(row).toMatchObject({ visible: true, member: true, billing: true, project: true });
      const bills = await tx<{ id: string }[]>`
        select id from billing_records where id = ${seeded.privateBillId}
      `;
      expect(bills).toHaveLength(1);
      const clientBills = await tx<{ id: string }[]>`
        select id from billing_records
        where organization_id = ${seeded.orgId} and source_kind = 'manual'
      `;
      expect(clientBills.length).toBeGreaterThan(0);
    });

    await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claim.sub', ${seeded.userId}, true)`;
      await tx`select set_config('app.user_id', ${seeded.userId}, true)`;
      await tx`set local role authenticated`;
      const bills = await tx<{ id: string }[]>`
        select id from billing_records where source_kind = 'private_work' and organization_id = ${seeded.orgId}
      `;
      expect(bills).toHaveLength(0);
      const clientBills = await tx<{ id: string }[]>`
        select id from billing_records
        where organization_id = ${seeded.orgId} and source_kind = 'manual'
      `;
      expect(clientBills.length).toBeGreaterThan(0);
    });

    const [plainUser] = await sql<{ id: string }[]>`
      insert into profiles (id, email) values (gen_random_uuid(), 'billing-only-private-works@test.local') returning id
    `;
    const [plainMembership] = await sql<{ id: string }[]>`
      insert into organization_memberships (organization_id, user_id, status)
      values (${seeded.orgId}, ${plainUser!.id}, 'active') returning id
    `;
    const [plainRole] = await sql<{ id: string }[]>`
      insert into roles (organization_id, key, name)
      values (${seeded.orgId}, 'billing-only', 'Billing only') returning id
    `;
    await sql`
      insert into role_permissions (organization_id, role_id, permission_key)
      select ${seeded.orgId}, ${plainRole!.id}, key
      from permissions
      where key in ('billing.read', 'billing.manage', 'projects.read', 'projects.access_all')
    `;
    await sql`
      insert into role_assignments (organization_id, membership_id, user_id, role_id)
      values (${seeded.orgId}, ${plainMembership!.id}, ${plainUser!.id}, ${plainRole!.id})
    `;
    await sql.begin(async (tx) => {
      await tx`select set_config('request.jwt.claim.sub', ${plainUser!.id}, true)`;
      await tx`select set_config('app.user_id', ${plainUser!.id}, true)`;
      await tx`select set_config('app.include_private_works', 'on', true)`;
      await tx`set local role authenticated`;
      const bills = await tx<{ id: string }[]>`
        select id from billing_records
        where organization_id = ${seeded.orgId} and source_kind = 'private_work'
      `;
      expect(bills).toHaveLength(0);
      const clientBills = await tx<{ id: string }[]>`
        select id from billing_records
        where organization_id = ${seeded.orgId} and source_kind = 'manual'
      `;
      expect(clientBills.length).toBeGreaterThan(0);
    });
  });

  it('rejects concurrent links that exceed one time entry and still allows the source to shrink', async () => {
    const [org] = await sql<{ id: string }[]>`
      insert into organizations (name) values ('link-cap') returning id
    `;
    const [project] = await sql<{ id: string }[]>`
      insert into projects (organization_id, name, currency)
      values (${org!.id}, 'Links', 'ILS') returning id
    `;
    const [otherProject] = await sql<{ id: string }[]>`
      insert into projects (organization_id, name, currency)
      values (${org!.id}, 'Other', 'ILS') returning id
    `;
    const [employee] = await sql<{ id: string }[]>`
      insert into employees (organization_id, name) values (${org!.id}, 'Worker') returning id
    `;
    const [entry] = await sql<{ id: string }[]>`
      insert into time_entries (organization_id, employee_id, project_id, work_date, hours, status)
      values (${org!.id}, ${employee!.id}, ${project!.id}, current_date, 8, 'recorded') returning id
    `;
    const [workA] = await sql<{ id: string }[]>`
      insert into private_works (organization_id, project_id, label, currency)
      values (${org!.id}, ${project!.id}, 'A', 'ILS') returning id
    `;
    const [workB] = await sql<{ id: string }[]>`
      insert into private_works (organization_id, project_id, label, currency)
      values (${org!.id}, ${project!.id}, 'B', 'ILS') returning id
    `;
    const [otherWork] = await sql<{ id: string }[]>`
      insert into private_works (organization_id, project_id, label, currency)
      values (${org!.id}, ${otherProject!.id}, 'Other', 'ILS') returning id
    `;

    const first = sql.begin(async (tx) => {
      await tx`select id from time_entries where id = ${entry!.id} for update`;
      await tx`
        insert into private_work_labor_links (
          organization_id, project_id, private_work_id, time_entry_id, employee_id, hours
        ) values (
          ${org!.id}, ${project!.id}, ${workA!.id}, ${entry!.id}, ${employee!.id}, 6
        )
      `;
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    const second = sql.begin(async (tx) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await tx`
        insert into private_work_labor_links (
          organization_id, project_id, private_work_id, time_entry_id, employee_id, hours
        ) values (
          ${org!.id}, ${project!.id}, ${workB!.id}, ${entry!.id}, ${employee!.id}, 6
        )
      `;
    });
    const results = await Promise.allSettled([first, second]);
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(rejected.length).toBe(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toMatch(/private_work_link_cap/);

    await expect(
      sql`
        insert into private_work_labor_links (
          organization_id, project_id, private_work_id, time_entry_id, employee_id, hours
        ) values (
          ${org!.id}, ${otherProject!.id}, ${otherWork!.id}, ${entry!.id}, ${employee!.id}, 1
        )
      `,
    ).rejects.toThrow(/private_work_link_cap|work_identity/);

    const [expense] = await sql<{ id: string }[]>`
      insert into expenses (
        organization_id, project_id, expense_date, net_amount, tax_amount, gross_amount, currency, vat_mode, status
      ) values (
        ${org!.id}, ${project!.id}, current_date, 100, 0, 100, 'ILS', 'zero', 'draft'
      ) returning id
    `;
    const expenseFirst = sql.begin(async (tx) => {
      await tx`select id from expenses where id = ${expense!.id} for update`;
      await tx`
        insert into private_work_cost_links (
          organization_id, project_id, private_work_id, source_kind, source_id, amount_net, currency
        ) values (
          ${org!.id}, ${project!.id}, ${workA!.id}, 'expense', ${expense!.id}, 60, 'ILS'
        )
      `;
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    const expenseSecond = sql.begin(async (tx) => {
      await new Promise((resolve) => setTimeout(resolve, 50));
      await tx`
        insert into private_work_cost_links (
          organization_id, project_id, private_work_id, source_kind, source_id, amount_net, currency
        ) values (
          ${org!.id}, ${project!.id}, ${workB!.id}, 'expense', ${expense!.id}, 60, 'ILS'
        )
      `;
    });
    const expenseResults = await Promise.allSettled([expenseFirst, expenseSecond]);
    expect(expenseResults.filter((result) => result.status === 'rejected')).toHaveLength(1);

    await sql`update expenses set net_amount = 40, gross_amount = 40 where id = ${expense!.id}`;
    const [linkedCost] = await sql<{ amount: string }[]>`
      select coalesce(sum(amount_net), 0)::text as amount
      from private_work_cost_links where source_id = ${expense!.id}
    `;
    expect(Number(linkedCost?.amount)).toBeGreaterThan(40);

    await sql`update time_entries set hours = 4 where id = ${entry!.id}`;
    const [sum] = await sql<{ hours: string }[]>`
      select coalesce(sum(hours), 0)::text as hours
      from private_work_labor_links where time_entry_id = ${entry!.id}
    `;
    expect(Number(sum?.hours)).toBeGreaterThan(4);
  });

  it('keeps a private bill and its receipt on the private identity', async () => {
    const [org] = await sql<{ id: string }[]>`
      insert into organizations (name) values ('identity-guard') returning id
    `;
    const [project] = await sql<{ id: string }[]>`
      insert into projects (organization_id, name, currency, client_id)
      values (${org!.id}, 'Identity', 'ILS', null) returning id
    `;
    const [work] = await sql<{ id: string }[]>`
      insert into private_works (organization_id, project_id, label, currency)
      values (${org!.id}, ${project!.id}, 'דירה 12', 'ILS') returning id
    `;
    await sql`
      insert into private_work_value_events (
        organization_id, project_id, private_work_id, event_kind, amount_net, currency, effective_date
      ) values (${org!.id}, ${project!.id}, ${work!.id}, 'original', 8000, 'ILS', current_date)
    `;
    const [privateBill] = await sql<{ id: string }[]>`
      insert into billing_records (
        organization_id, project_id, source_kind, source_id, kind, status, issue_date,
        subtotal_amount, tax_amount, total_amount, vat_mode, currency
      ) values (
        ${org!.id}, ${project!.id}, 'private_work', ${work!.id}, 'invoice', 'finalized', current_date,
        8000, 0, 8000, 'zero', 'ILS'
      ) returning id
    `;
    const [privatePayment] = await sql<{ id: string }[]>`
      insert into payments (
        organization_id, billing_record_id, amount, currency, payment_date, status, amount_basis
      ) values (
        ${org!.id}, ${privateBill!.id}, 8000, 'ILS', current_date, 'recorded', 'net'
      ) returning id
    `;
    const [clientBill] = await sql<{ id: string }[]>`
      insert into billing_records (
        organization_id, project_id, source_kind, kind, status, issue_date,
        subtotal_amount, tax_amount, total_amount, vat_mode, currency
      ) values (
        ${org!.id}, ${project!.id}, 'manual', 'invoice', 'finalized', current_date,
        1000, 0, 1000, 'zero', 'ILS'
      ) returning id
    `;
    await sql`
      insert into payments (
        organization_id, billing_record_id, amount, currency, payment_date, status, amount_basis
      ) values (
        ${org!.id}, ${clientBill!.id}, 1000, 'ILS', current_date, 'recorded', 'net'
      ) returning id
    `;

    await expect(
      sql`update billing_records set source_kind = 'manual', source_id = null where id = ${privateBill!.id}`,
    ).rejects.toThrow(/private_work_billing identity/);
    await expect(
      sql`update payments set billing_record_id = null where id = ${privatePayment!.id}`,
    ).rejects.toThrow(/private_work_payment identity|payment_economic_immutable/);
    const [client] = await sql<{ id: string }[]>`
      insert into clients (organization_id, name) values (${org!.id}, 'מזמין') returning id
    `;
    await sql`update projects set client_id = ${client!.id} where id = ${project!.id}`;
    const [openBill] = await sql<{ id: string }[]>`
      insert into billing_records (
        organization_id, project_id, source_kind, source_id, kind, status, issue_date,
        subtotal_amount, tax_amount, total_amount, vat_mode, currency
      ) values (
        ${org!.id}, ${project!.id}, 'private_work', ${work!.id}, 'invoice', 'finalized', current_date,
        100, 0, 100, 'zero', 'ILS'
      ) returning id
    `;
    const [openPayment] = await sql<{ id: string }[]>`
      insert into payments (
        organization_id, client_id, amount, currency, payment_date, status, amount_basis
      ) values (
        ${org!.id}, ${client!.id}, 100, 'ILS', current_date, 'recorded', 'net'
      ) returning id
    `;
    await expect(
      sql`
        insert into payment_applications (
          organization_id, payment_id, billing_record_id, applied_amount, currency
        ) values (
          ${org!.id}, ${openPayment!.id}, ${openBill!.id}, 100, 'ILS'
        )
      `,
    ).rejects.toThrow(/private_work_payment/);
    const [ownApplication] = await sql<{ id: string }[]>`
      select id from payment_applications where payment_id = ${privatePayment!.id}
    `;
    await expect(
      sql`update payment_applications set applied_amount = 1 where id = ${ownApplication!.id}`,
    ).rejects.toThrow(/updates are forbidden/);
    await expect(
      sql`delete from payment_applications where id = ${ownApplication!.id}`,
    ).rejects.toThrow(/deletes are forbidden/);
    await expect(
      sql`update private_works set currency = 'USD' where id = ${work!.id}`,
    ).rejects.toThrow(/private_work_identity|private_work_currency/);
    await expect(
      sql`
        insert into billing_records (
          organization_id, project_id, source_kind, source_id, kind, status, issue_date,
          subtotal_amount, total_amount, vat_mode, currency
        ) values (
          ${org!.id}, ${project!.id}, 'private_work', gen_random_uuid(), 'invoice', 'draft', current_date,
          1, 1, 'zero', 'ILS'
        )
      `,
    ).rejects.toThrow(/private_work_billing source missing/);

    const deleteWork = sql.begin(async (tx) => {
      await tx`delete from private_works where id = ${work!.id}`;
    });
    const insertDuringDelete = sql.begin(async (tx) => {
      await new Promise((resolve) => setTimeout(resolve, 30));
      await tx`
        insert into billing_records (
          organization_id, project_id, source_kind, source_id, kind, status, issue_date,
          subtotal_amount, total_amount, vat_mode, currency
        ) values (
          ${org!.id}, ${project!.id}, 'private_work', ${work!.id}, 'invoice', 'draft', current_date,
          1, 1, 'zero', 'ILS'
        )
      `;
    });
    const race = await Promise.allSettled([deleteWork, insertDuringDelete]);
    expect(race[0]?.status).toBe('rejected');
    const [stillThere] = await sql<{ id: string }[]>`
      select id from private_works where id = ${work!.id}
    `;
    expect(stillThere?.id).toBe(work!.id);

    await sql.begin(async (tx) => {
      await tx`select set_config('app.include_private_works', 'on', true)`;
    });
    const [pooled] = await sql<{ value: string | null }[]>`
      select current_setting('app.include_private_works', true) as value
    `;
    expect(pooled?.value ?? '').not.toBe('on');

    await sql`set role service_role`;
    const [asService] = await sql<{ id: string }[]>`
      select id from billing_records where id = ${privateBill!.id}
    `;
    expect(asService?.id).toBe(privateBill!.id);
    await sql`reset role`;
  });
});
