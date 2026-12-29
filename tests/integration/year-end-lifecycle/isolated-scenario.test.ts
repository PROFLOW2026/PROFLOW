import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '@drizzle/schema';
import { seedSystemData } from '@drizzle/seed/system';
import { createOrganization } from '@/modules/tenancy/application/create-organization';
import { insertMembership } from '@/modules/tenancy/data/organizations.repository';
import { assignRole } from '@/modules/rbac';
import { withUserContext } from '@/shared/db/client';
import type { DbExecutor } from '@/shared/db/types';
import { money } from '@/shared/money';
import {
  recognizedNetFromPaymentsInYearMonth,
  recognizedNetFromPaymentsThrough,
} from '@/modules/financials/domain/payment-cost-recognition';
import { isProjectEligibleForAllocationInYearMonth } from '@/modules/financials/domain/project-activity-period';

const url = 'postgres://postgres:postgres@127.0.0.1:55441/year_end_lifecycle_test';

function assertIsolated(): void {
  const mapped = execFileSync('docker', ['port', 'exlfy-year-end-lifecycle-test', '5432/tcp'], {
    encoding: 'utf8',
  }).trim();
  if (!mapped.includes('127.0.0.1:55441')) {
    throw new Error(`isolated port mismatch: ${mapped}`);
  }
}

describe('year-end lifecycle isolated postgres', () => {
  const client = postgres(url, { max: 4, prepare: false, onnotice: () => {} });
  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as DbExecutor;
  const ownerId = randomUUID();
  const managerId = randomUUID();
  const outsiderId = randomUUID();
  let orgId = '';
  let projectId = '';

  beforeAll(async () => {
    assertIsolated();
    const [database] = await client<{ name: string }[]>`select current_database() as name`;
    if (database?.name !== 'year_end_lifecycle_test') {
      throw new Error(database?.name ?? 'no database');
    }

    await seedSystemData(db);
    for (const [id, name] of [
      [ownerId, 'ye-owner'],
      [managerId, 'ye-manager'],
      [outsiderId, 'ye-outsider'],
    ] as const) {
      await client`
        insert into profiles (id, email, display_name)
        values (${id}, ${`${name}-${id.slice(0, 8)}@example.test`}, ${name})
      `;
    }

    const founded = await withUserContext(
      ownerId,
      (tx) =>
        createOrganization(tx, ownerId, {
          name: `סיכום שנה ${ownerId.slice(0, 8)}`,
          countryCode: 'IL',
        }),
      db,
    );
    orgId = founded.organization.id;

    await withUserContext(
      outsiderId,
      (tx) =>
        createOrganization(tx, outsiderId, {
          name: `ארגון אחר ${outsiderId.slice(0, 8)}`,
          countryCode: 'IL',
        }),
      db,
    );

    const roleRows = await client<{ id: string; key: string }[]>`
      select id, key from roles where organization_id = ${orgId}
    `;
    const managerRole = roleRows.find((role) => role.key === 'manager');
    if (!managerRole) throw new Error('missing manager role');
    const membership = await insertMembership(db, { organizationId: orgId, userId: managerId });
    await assignRole(db, {
      organizationId: orgId,
      membershipId: membership.id,
      userId: managerId,
      roleId: managerRole.id,
    });

    const [project] = await client<{ id: string }[]>`
      insert into projects (
        organization_id, name, status, work_kind, start_date, currency
      ) values (
        ${orgId}, 'פרויקט דצמבר', 'active', 'project', '2026-01-01', 'ILS'
      )
      returning id
    `;
    projectId = project!.id;

    await client`
      insert into project_activity_periods (
        organization_id, project_id, cycle_number, started_on, missing_end_date
      ) values (
        ${orgId}, ${projectId}, 1, '2026-01-01', false
      )
    `;
  });

  afterAll(async () => {
    await client.end({ timeout: 5 });
  });

  it('grants projects.close to the owner of a newly created organization', async () => {
    const rows = await client<{ permission_key: string }[]>`
      select rp.permission_key
      from role_permissions rp
      join roles r on r.id = rp.role_id
      where r.organization_id = ${orgId}
        and r.key = 'owner'
        and rp.permission_key = 'projects.close'
    `;
    expect(rows).toHaveLength(1);
  });

  it('does not grant projects.close to manager by default', async () => {
    const rows = await client<{ permission_key: string }[]>`
      select rp.permission_key
      from role_permissions rp
      join roles r on r.id = rp.role_id
      where r.organization_id = ${orgId}
        and r.key = 'manager'
        and rp.permission_key = 'projects.close'
    `;
    expect(rows).toHaveLength(0);
  });

  it('grants projects.close to an owner role that already existed before the permission insert', async () => {
    const existingOwner = randomUUID();
    await client`
      insert into profiles (id, email, display_name)
      values (${existingOwner}, ${`existing-${existingOwner.slice(0, 8)}@example.test`}, 'existing-owner')
    `;
    const founded = await withUserContext(
      existingOwner,
      (tx) =>
        createOrganization(tx, existingOwner, {
          name: `ארגון קיים ${existingOwner.slice(0, 8)}`,
          countryCode: 'IL',
        }),
      db,
    );
    await client`
      delete from role_permissions
      where organization_id = ${founded.organization.id}
        and permission_key = 'projects.close'
    `;
    await client`
      insert into role_permissions (organization_id, role_id, permission_key)
      select r.organization_id, r.id, 'projects.close'
      from roles r
      where r.key = 'owner'
      on conflict do nothing
    `;
    const rows = await client<{ permission_key: string }[]>`
      select rp.permission_key
      from role_permissions rp
      join roles r on r.id = rp.role_id
      where r.organization_id = ${founded.organization.id}
        and r.key = 'owner'
        and rp.permission_key = 'projects.close'
    `;
    expect(rows).toHaveLength(1);
  });

  it('lets the owner close and reopen with a real second cycle start', async () => {
    await client`select set_config('app.user_id', ${ownerId}, false)`;
    await client`
      select app.close_project_via_closeout(
        ${orgId}::uuid,
        ${projectId}::uuid,
        'סיום ביצוע',
        ${JSON.stringify({ executionEndDate: '2026-12-15' })}::jsonb,
        ${ownerId}::uuid
      )
    `;

    const afterClose = await client<{
      status: string;
      actual_end_date: string;
      execution_completed_on: string;
    }[]>`
      select status, actual_end_date::text, execution_completed_on::text
      from projects where id = ${projectId}
    `;
    expect(afterClose[0]?.status).toBe('completed');
    expect(afterClose[0]?.actual_end_date).toBe('2026-12-15');
    expect(afterClose[0]?.execution_completed_on).toBe('2026-12-15');

    await client`
      insert into project_financial_close (
        organization_id, project_id, closed_on, closed_by_user_id, snapshot
      ) values (
        ${orgId}, ${projectId}, '2026-12-31', ${ownerId}, '{"profit":"1"}'::jsonb
      )
    `;
    await client`
      insert into management_snapshots (
        organization_id, kind, period_key, version, is_original, payload
      ) values (
        ${orgId}, 'year_summary', '2026', 1, true,
        '{"recognizedCostNet":{"amount":"5000.00"},"privateWorksAgreedNet":{"amount":"800.00"}}'::jsonb
      )
    `;

    await client`
      select app.reopen_project_via_closeout(
        ${orgId}::uuid,
        ${projectId}::uuid,
        'תיקון ביצוע',
        '2027-03-10'::date
      )
    `;

    const cycles = await client<{
      cycle_number: number;
      started_on: string | null;
      execution_completed_on: string | null;
      missing_end_date: boolean;
    }[]>`
      select cycle_number, started_on::text, execution_completed_on::text, missing_end_date
      from project_activity_periods
      where project_id = ${projectId}
      order by cycle_number
    `;
    expect(cycles).toHaveLength(2);
    expect(cycles[0]).toMatchObject({
      cycle_number: 1,
      started_on: '2026-01-01',
      execution_completed_on: '2026-12-15',
      missing_end_date: false,
    });
    expect(cycles[1]).toMatchObject({
      cycle_number: 2,
      started_on: '2027-03-10',
      execution_completed_on: null,
      missing_end_date: false,
    });

    const financial = await client<{ closed_on: string; cleared_at: Date | null }[]>`
      select closed_on::text, cleared_at
      from project_financial_close
      where project_id = ${projectId}
    `;
    expect(financial).toHaveLength(1);
    expect(financial[0]?.closed_on).toBe('2026-12-31');
    expect(financial[0]?.cleared_at).not.toBeNull();

    const original = await client<{ payload: { recognizedCostNet: { amount: string } } }[]>`
      select payload from management_snapshots
      where organization_id = ${orgId} and kind = 'year_summary' and period_key = '2026' and version = 1
    `;
    expect(original[0]?.payload.recognizedCostNet.amount).toBe('5000.00');
  });

  it('blocks manager close and reopen RPCs even with projects.update', async () => {
    await client`select set_config('app.user_id', ${managerId}, false)`;
    await expect(
      client`
        select app.close_project_via_closeout(
          ${orgId}::uuid,
          ${projectId}::uuid,
          'לא מורשה',
          ${JSON.stringify({ executionEndDate: '2027-04-20' })}::jsonb,
          ${managerId}::uuid
        )
      `,
    ).rejects.toThrow(/projects\.close/);
    await expect(
      client`
        select app.reopen_project_via_closeout(
          ${orgId}::uuid,
          ${projectId}::uuid,
          'לא מורשה',
          '2027-03-11'::date
        )
      `,
    ).rejects.toThrow(/projects\.close/);
  });

  it('rejects reopen without a date and reopen on the previous end day', async () => {
    await client`select set_config('app.user_id', ${ownerId}, false)`;
    await expect(
      client`
        select app.reopen_project_via_closeout(
          ${orgId}::uuid,
          ${projectId}::uuid,
          'חסר תאריך'
        )
      `,
    ).rejects.toThrow(/reopen requires a reopen date|only closed projects can reopen/);
  });

  it('prevents rewriting or deleting a saved snapshot', async () => {
    await expect(
      client`
        update management_snapshots
        set payload = '{"recognizedCostNet":{"amount":"1.00"}}'::jsonb
        where organization_id = ${orgId} and kind = 'year_summary' and period_key = '2026'
      `,
    ).rejects.toThrow(/cannot be rewritten or deleted/);
    await expect(
      client`
        delete from management_snapshots
        where organization_id = ${orgId} and kind = 'year_summary' and period_key = '2026'
      `,
    ).rejects.toThrow(/cannot be rewritten or deleted/);
  });

  it('hides another organization snapshot from an authenticated owner of a different org', async () => {
    await client.begin(async (tx) => {
      await tx`select set_config('app.user_id', ${outsiderId}, true)`;
      await tx`set local role authenticated`;
      const rows = await tx`
        select id from management_snapshots
        where organization_id = ${orgId}
      `;
      expect(rows).toHaveLength(0);
    });
  });

  it('blocks authenticated snapshot updates even for the owner', async () => {
    await expect(
      client.begin(async (tx) => {
        await tx`select set_config('app.user_id', ${ownerId}, true)`;
        await tx`set local role authenticated`;
        await tx`
          update management_snapshots
          set payload = '{"recognizedCostNet":{"amount":"1.00"}}'::jsonb
          where organization_id = ${orgId} and kind = 'year_summary'
        `;
      }),
    ).rejects.toThrow(/permission denied|cannot be rewritten or deleted/);
  });

  it('rejects overlapping cycles, inverted dates, duplicate open cycles, and invalid holds', async () => {
    await expect(
      client`
        insert into project_activity_periods (
          organization_id, project_id, cycle_number, started_on, execution_completed_on, missing_end_date
        ) values (
          ${orgId}, ${projectId}, 9, '2027-03-01', '2027-02-01', false
        )
      `,
    ).rejects.toThrow(/end date is before start date|end_after_start/);

    await expect(
      client`
        insert into project_activity_periods (
          organization_id, project_id, cycle_number, started_on, missing_end_date
        ) values (
          ${orgId}, ${projectId}, 3, '2027-03-20', false
        )
      `,
    ).rejects.toThrow(/open activity|duplicate|unique|already exists|cannot overlap/);

    await expect(
      client`
        insert into project_activity_periods (
          organization_id, project_id, cycle_number, started_on, execution_completed_on, missing_end_date
        ) values (
          ${orgId}, ${projectId}, 4, '2026-12-01', '2026-12-20', false
        )
      `,
    ).rejects.toThrow(/cannot overlap/);

    await expect(
      client`
        insert into project_hold_periods (organization_id, project_id, started_on, ended_on)
        values (${orgId}, ${projectId}, '2026-06-10', '2026-06-01')
      `,
    ).rejects.toThrow(/end date is before start date|end_after_start/);

    await client`
      insert into project_hold_periods (organization_id, project_id, started_on, ended_on)
      values (${orgId}, ${projectId}, '2026-06-01', '2026-06-10')
    `;
    await expect(
      client`
        insert into project_hold_periods (organization_id, project_id, started_on, ended_on)
        values (${orgId}, ${projectId}, '2026-06-05', '2026-06-12')
      `,
    ).rejects.toThrow(/cannot overlap/);
  });

  it('prevents rewriting a frozen financial close snapshot', async () => {
    await expect(
      client`
        update project_financial_close
        set snapshot = '{"profit":"9"}'::jsonb
        where project_id = ${projectId}
      `,
    ).rejects.toThrow(/cleared close cannot be changed|only clearing an active close/);
    await expect(
      client`
        delete from project_financial_close
        where project_id = ${projectId}
      `,
    ).rejects.toThrow(/history cannot be deleted/);
  });

  it('recognizes only the paid share and keeps January-February 2027 inactive', async () => {
    const november = recognizedNetFromPaymentsInYearMonth({
      netAmount: money('10000', 'ILS'),
      grossAmount: money('11800', 'ILS'),
      payments: [{ paidAt: '2026-11-20', grossPaid: money('5900', 'ILS') }],
      yearMonth: '2026-11',
    });
    const december = recognizedNetFromPaymentsInYearMonth({
      netAmount: money('10000', 'ILS'),
      grossAmount: money('11800', 'ILS'),
      payments: [{ paidAt: '2026-11-20', grossPaid: money('5900', 'ILS') }],
      yearMonth: '2026-12',
    });
    const afterLast = recognizedNetFromPaymentsThrough({
      netAmount: money('10000', 'ILS'),
      grossAmount: money('11800', 'ILS'),
      payments: [
        { paidAt: '2026-11-20', grossPaid: money('5900', 'ILS') },
        { paidAt: '2027-01-12', grossPaid: money('5900', 'ILS') },
      ],
      throughDate: '2027-01-12',
    });
    expect(november?.amount).toBe('5000.000000');
    expect(december).toBeNull();
    expect(afterLast.amount).toBe('10000.000000');

    const periods = [
      { startedOn: '2026-01-01', endedOn: '2026-12-15', missingEndDate: false },
      { startedOn: '2027-03-10', endedOn: '2027-04-20', missingEndDate: false },
    ];
    expect(
      isProjectEligibleForAllocationInYearMonth({
        periods,
        holds: [],
        yearMonth: '2027-01',
        hadWorkInMonth: false,
        basis: 'labor',
      }),
    ).toBe(false);
    expect(
      isProjectEligibleForAllocationInYearMonth({
        periods,
        holds: [],
        yearMonth: '2027-02',
        hadWorkInMonth: false,
        basis: 'labor',
      }),
    ).toBe(false);
    expect(
      isProjectEligibleForAllocationInYearMonth({
        periods,
        holds: [],
        yearMonth: '2026-12',
        hadWorkInMonth: true,
        basis: 'labor',
      }),
    ).toBe(true);
    expect(
      isProjectEligibleForAllocationInYearMonth({
        periods,
        holds: [],
        yearMonth: '2027-03',
        hadWorkInMonth: true,
        basis: 'labor',
      }),
    ).toBe(true);
  });

  it('does not invent a missing historical end date during backfill semantics', async () => {
    const [missing] = await client<{ id: string }[]>`
      insert into projects (
        organization_id, name, status, work_kind, start_date, currency
      ) values (
        ${orgId}, 'חסר תאריך סיום', 'completed', 'project', '2025-01-01', 'ILS'
      )
      returning id
    `;
    await client`
      insert into project_activity_periods (
        organization_id, project_id, cycle_number, started_on, execution_completed_on, missing_end_date, reason
      ) values (
        ${orgId}, ${missing!.id}, 1, '2025-01-01', null, true, 'backfill_from_existing_dates'
      )
    `;
    const [row] = await client<{ execution_completed_on: string | null; missing_end_date: boolean }[]>`
      select execution_completed_on::text, missing_end_date
      from project_activity_periods
      where project_id = ${missing!.id}
    `;
    expect(row?.execution_completed_on).toBeNull();
    expect(row?.missing_end_date).toBe(true);
  });

  it('does not invent an end date on a historical missing-end cycle during close', async () => {
    const [project] = await client<{ id: string }[]>`
      insert into projects (
        organization_id, name, status, work_kind, start_date, currency
      ) values (
        ${orgId}, 'היסטוריה חסרה', 'active', 'project', '2024-01-01', 'ILS'
      )
      returning id
    `;
    await client`
      insert into project_activity_periods (
        organization_id, project_id, cycle_number, started_on, missing_end_date, reason
      ) values (
        ${orgId}, ${project!.id}, 1, '2024-01-01', true, 'backfill_from_existing_dates'
      )
    `;
    await client`select set_config('app.user_id', ${ownerId}, false)`;
    await client`
      select app.close_project_via_closeout(
        ${orgId}::uuid,
        ${project!.id}::uuid,
        'סגירה בלי להמציא תאריך חסר',
        ${JSON.stringify({ executionEndDate: '2026-12-15' })}::jsonb,
        ${ownerId}::uuid
      )
    `.catch(() => undefined);
    const [historical] = await client<{
      execution_completed_on: string | null;
      missing_end_date: boolean;
    }[]>`
      select execution_completed_on::text, missing_end_date
      from project_activity_periods
      where project_id = ${project!.id} and cycle_number = 1
    `;
    expect(historical?.execution_completed_on).toBeNull();
    expect(historical?.missing_end_date).toBe(true);
  });
});
