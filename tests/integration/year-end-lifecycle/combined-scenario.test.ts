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
import { recognizedNetFromPaymentsInYearMonth } from '@/modules/financials/domain/payment-cost-recognition';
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

describe('combined 2026-2027 year-end scenario', () => {
  const client = postgres(url, { max: 4, prepare: false, onnotice: () => {} });
  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as DbExecutor;
  const ownerId = randomUUID();
  const managerId = randomUUID();
  let orgId = '';
  let projectId = '';
  let clientId = '';
  let vendorId = '';
  let employeeId = '';
  let contractId = '';
  let billingId = '';
  let expenseId = '';
  let billId = '';
  let timeEntryId = '';
  let frozenMonthId = '';

  beforeAll(async () => {
    assertIsolated();
    await seedSystemData(db);
    await client`
      insert into profiles (id, email, display_name)
      values
        (${ownerId}, ${`combo-owner-${ownerId.slice(0, 8)}@example.test`}, 'combo-owner'),
        (${managerId}, ${`combo-manager-${managerId.slice(0, 8)}@example.test`}, 'combo-manager')
    `;
    const founded = await withUserContext(
      ownerId,
      (tx) =>
        createOrganization(tx, ownerId, {
          name: `תרחיש משולב ${ownerId.slice(0, 8)}`,
          countryCode: 'IL',
        }),
      db,
    );
    orgId = founded.organization.id;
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
      insert into projects (organization_id, name, status, work_kind, start_date, currency)
      values (${orgId}, 'פרויקט 2026', 'active', 'project', '2026-01-01', 'ILS')
      returning id
    `;
    projectId = project!.id;
    await client`
      insert into project_activity_periods (
        organization_id, project_id, cycle_number, started_on, missing_end_date
      ) values (${orgId}, ${projectId}, 1, '2026-01-01', false)
    `;

    const [clientRow] = await client<{ id: string }[]>`
      insert into clients (organization_id, name) values (${orgId}, 'לקוח בדיקה') returning id
    `;
    clientId = clientRow!.id;
    const [vendorRow] = await client<{ id: string }[]>`
      insert into vendors (organization_id, name) values (${orgId}, 'ספק בדיקה') returning id
    `;
    vendorId = vendorRow!.id;
    const [employeeRow] = await client<{ id: string }[]>`
      insert into employees (organization_id, name) values (${orgId}, 'עובד בדיקה') returning id
    `;
    employeeId = employeeRow!.id;
  });

  afterAll(async () => {
    await client.end({ timeout: 5 });
  });

  it('runs the required 2026 close, 2027 corrections, warranty, reopen and second close', async () => {
    await client`select set_config('app.user_id', ${ownerId}, false)`;

    const [contract] = await client<{ id: string }[]>`
      insert into contracts (
        organization_id, project_id, client_id, status, original_value_amount,
        original_tax_amount, original_gross_amount, entered_value_amount, currency, signed_date
      ) values (
        ${orgId}, ${projectId}, ${clientId}, 'active', '100000', '18000', '118000', '100000', 'ILS', '2026-01-05'
      )
      returning id
    `;
    contractId = contract!.id;
    await client`
      insert into contract_value_events (
        organization_id, contract_id, project_id, kind, amount, currency, effective_date
      ) values
        (${orgId}, ${contractId}, ${projectId}, 'original', '100000', 'ILS', '2026-01-05'),
        (${orgId}, ${contractId}, ${projectId}, 'change_order', '10000', 'ILS', '2026-06-01')
    `;

    await client`
      insert into change_orders (
        organization_id, project_id, contract_id, direction, amount, currency, effective_date
      ) values (
        ${orgId}, ${projectId}, ${contractId}, 'addition', '10000', 'ILS', '2026-06-01'
      )
    `;

    const [privateWork] = await client<{ id: string }[]>`
      insert into private_works (organization_id, project_id, label, currency, status)
      values (${orgId}, ${projectId}, 'עבודה פרטית', 'ILS', 'done')
      returning id
    `;
    await client`
      insert into private_work_value_events (
        organization_id, project_id, private_work_id, event_kind, amount_net, currency, effective_date
      ) values (
        ${orgId}, ${projectId}, ${privateWork!.id}, 'original', '8000', 'ILS', '2026-07-01'
      )
    `;

    const [billing] = await client<{ id: string }[]>`
      insert into billing_records (
        organization_id, project_id, client_id, contract_id, kind, status, issue_date,
        subtotal_amount, tax_amount, total_amount, vat_mode, currency, finalized_at
      ) values (
        ${orgId}, ${projectId}, ${clientId}, ${contractId}, 'invoice', 'finalized', '2026-11-01',
        '20000', '3600', '23600', 'exclusive', 'ILS', now()
      )
      returning id
    `;
    billingId = billing!.id;
    const [firstReceipt] = await client<{ id: string }[]>`
      insert into payments (
        organization_id, billing_record_id, client_id, amount, currency, payment_date, status
      ) values (
        ${orgId}, ${billingId}, ${clientId}, '11800', 'ILS', '2026-11-20', 'recorded'
      )
      returning id
    `;
    const existingFirstApply = await client<{ id: string }[]>`
      select id from payment_applications where payment_id = ${firstReceipt!.id}
    `;
    if (existingFirstApply.length === 0) {
      await client`
        insert into payment_applications (
          organization_id, payment_id, billing_record_id, applied_amount, currency
        ) values (
          ${orgId}, ${firstReceipt!.id}, ${billingId}, '11800', 'ILS'
        )
      `;
    }

    const [expense] = await client<{ id: string }[]>`
      insert into expenses (
        organization_id, project_id, vendor_id, expense_date, description,
        net_amount, tax_amount, gross_amount, currency, status, finalized_at, cost_family,
        installment_count, installment_start_date
      ) values (
        ${orgId}, ${projectId}, ${vendorId}, '2026-11-10', 'חומרים',
        '10000', '1800', '11800', 'ILS', 'finalized', '2026-11-10', 'direct_project',
        2, '2026-11-20'
      )
      returning id
    `;
    expenseId = expense!.id;
    await client`
      insert into expense_installment_payments (
        organization_id, expense_id, payment_sequence, installment_index, actual_paid_at, gross_paid, net_paid, vat_paid, status
      ) values (
        ${orgId}, ${expenseId}, 1, 0, '2026-11-20', '5900', '5000', '900', 'paid'
      )
    `;

    const [bill] = await client<{ id: string }[]>`
      insert into ap_bills (
        organization_id, vendor_id, project_id, status, bill_date, currency,
        total_amount, net_amount, tax_amount, gross_amount, tax_basis
      ) values (
        ${orgId}, ${vendorId}, ${projectId}, 'draft', '2026-11-12', 'ILS',
        '5900', '5000', '900', '5900', 'canonical'
      )
      returning id
    `;
    billId = bill!.id;
    const [category] = await client<{ id: string }[]>`
      select id from cost_categories where organization_id = ${orgId} limit 1
    `;
    if (category) {
      await client`
        insert into ap_bill_lines (
          organization_id, ap_bill_id, description, quantity, unit_amount, line_total,
          net_amount, tax_amount, gross_amount, currency, cost_family, cost_category_id,
          project_id, economic_target_type, classification_status
        ) values (
          ${orgId}, ${billId}, 'חשבונית ספק', '1', '5000', '5900',
          '5000', '900', '5900', 'ILS', 'direct_project', ${category.id},
          ${projectId}, 'project', 'classified'
        )
      `;
      await client`update ap_bills set status = 'open' where id = ${billId}`;
    }

    const [timeEntry] = await client<{ id: string }[]>`
      insert into time_entries (
        organization_id, employee_id, project_id, work_date, hours, kind, status, cost_amount, cost_currency
      ) values (
        ${orgId}, ${employeeId}, ${projectId}, '2026-11-18', '8', 'project', 'recorded', '800', 'ILS'
      )
      returning id
    `;
    timeEntryId = timeEntry!.id;

    const [frozen] = await client<{ id: string }[]>`
      insert into general_cost_months (
        organization_id, year_month, currency, pool_amount, allocated_amount, unallocatable_amount,
        status, basis_mode, frozen_at
      ) values (
        ${orgId}, '2026-11', 'ILS', '1000', '1000', '0', 'open', 'direct_actual_weight', null
      )
      returning id
    `;
    frozenMonthId = frozen!.id;
    await client`
      insert into general_cost_month_allocations (
        organization_id, general_cost_month_id, project_id, direct_actual_basis, weight_percent, amount, currency
      ) values (
        ${orgId}, ${frozenMonthId}, ${projectId}, '10000', '100', '1000', 'ILS'
      )
    `;
    await client`
      update general_cost_months
      set status = 'frozen', frozen_at = now()
      where id = ${frozenMonthId}
    `;
    await client`
      insert into general_cost_allocation_revisions (
        organization_id, year_month, currency, source_general_cost_month_id, revision_number,
        reason, pool_amount, allocated_amount, unallocatable_amount
      ) values (
        ${orgId}, '2026-11', 'ILS', ${frozenMonthId}, 1, 'frozen_original', '1000', '1000', '0'
      )
    `;

    await client`
      select app.close_project_via_closeout(
        ${orgId}::uuid,
        ${projectId}::uuid,
        'סיום ביצוע דצמבר',
        ${JSON.stringify({ executionEndDate: '2026-12-15' })}::jsonb,
        ${ownerId}::uuid
      )
    `;
    await client`
      update projects
      set handed_over_on = '2026-12-20'
      where id = ${projectId}
    `;
    await client`
      update project_activity_periods
      set handed_over_on = '2026-12-20'
      where project_id = ${projectId} and cycle_number = 1
    `;
    await client`
      insert into project_financial_close (
        organization_id, project_id, closed_on, closed_by_user_id, snapshot
      ) values (
        ${orgId}, ${projectId}, '2026-12-31', ${ownerId},
        '{"recognizedCostNet":"5000.00","contractNet":"110000.00"}'::jsonb
      )
    `;
    await client`
      insert into management_snapshots (
        organization_id, kind, period_key, version, is_original, payload
      ) values (
        ${orgId}, 'year_summary', '2026', 1, true,
        '{"recognizedCostNet":{"amount":"5000.00"},"privateWorksAgreedNet":{"amount":"8000.00"},"allocatedGeneralNet":{"amount":"1000.00"}}'::jsonb
      )
    `;

    const novemberRecognized = recognizedNetFromPaymentsInYearMonth({
      netAmount: money('10000', 'ILS'),
      grossAmount: money('11800', 'ILS'),
      payments: [{ paidAt: '2026-11-20', grossPaid: money('5900', 'ILS') }],
      yearMonth: '2026-11',
    });
    expect(novemberRecognized?.amount).toBe('5000.000000');

    await client`
      update expenses
      set net_amount = '12000', tax_amount = '2160', gross_amount = '14160'
      where id = ${expenseId}
    `;
    await client`
      update expense_installment_payments
      set gross_paid = '7080', net_paid = '6000', vat_paid = '1080'
      where expense_id = ${expenseId} and payment_sequence = 1
    `;
    await client`
      update time_entries
      set hours = '10', cost_amount = '1000'
      where id = ${timeEntryId}
    `;

    const [lateReceipt] = await client<{ id: string }[]>`
      insert into payments (
        organization_id, billing_record_id, client_id, amount, currency, payment_date, status
      ) values (
        ${orgId}, ${billingId}, ${clientId}, '11800', 'ILS', '2027-01-12', 'recorded'
      )
      returning id
    `;
    const existingLateApply = await client<{ id: string }[]>`
      select id from payment_applications where payment_id = ${lateReceipt!.id}
    `;
    if (existingLateApply.length === 0) {
      await client`
        insert into payment_applications (
          organization_id, payment_id, billing_record_id, applied_amount, currency
        ) values (
          ${orgId}, ${lateReceipt!.id}, ${billingId}, '11800', 'ILS'
        )
      `;
    }
    await client`
      insert into expense_installment_payments (
        organization_id, expense_id, payment_sequence, installment_index, actual_paid_at, gross_paid, net_paid, vat_paid, status
      ) values (
        ${orgId}, ${expenseId}, 2, 1, '2027-01-15', '7080', '6000', '1080', 'paid'
      )
    `;

    const afterCorrection = recognizedNetFromPaymentsInYearMonth({
      netAmount: money('12000', 'ILS'),
      grossAmount: money('14160', 'ILS'),
      payments: [
        { paidAt: '2026-11-20', grossPaid: money('7080', 'ILS') },
        { paidAt: '2027-01-15', grossPaid: money('7080', 'ILS') },
      ],
      yearMonth: '2026-11',
    });
    const januaryRecognized = recognizedNetFromPaymentsInYearMonth({
      netAmount: money('12000', 'ILS'),
      grossAmount: money('14160', 'ILS'),
      payments: [
        { paidAt: '2026-11-20', grossPaid: money('7080', 'ILS') },
        { paidAt: '2027-01-15', grossPaid: money('7080', 'ILS') },
      ],
      yearMonth: '2027-01',
    });
    expect(afterCorrection?.amount).toBe('6000.000000');
    expect(januaryRecognized?.amount).toBe('6000.000000');

    await client`
      insert into general_cost_allocation_revisions (
        organization_id, year_month, currency, source_general_cost_month_id, revision_number,
        reason, pool_amount, allocated_amount, unallocatable_amount
      ) values (
        ${orgId}, '2026-11', 'ILS', ${frozenMonthId}, 2, 'owner_correction_after_freeze', '1200', '1200', '0'
      )
    `;

    const originalSnapshot = await client<{
      version: number;
      payload: { recognizedCostNet: { amount: string }; allocatedGeneralNet: { amount: string } };
    }[]>`
      select version, payload
      from management_snapshots
      where organization_id = ${orgId} and kind = 'year_summary' and period_key = '2026' and version = 1
    `;
    expect(originalSnapshot[0]?.payload.recognizedCostNet.amount).toBe('5000.00');
    expect(originalSnapshot[0]?.payload.allocatedGeneralNet.amount).toBe('1000.00');

    await client`
      insert into management_snapshots (
        organization_id, kind, period_key, version, is_original, payload
      ) values (
        ${orgId}, 'year_summary', '2026', 2, false,
        '{"recognizedCostNet":{"amount":"6000.00"},"allocatedGeneralNet":{"amount":"1200.00"}}'::jsonb
      )
    `;

    const frozenOriginal = await client<{ amount: string; pool_amount: string }[]>`
      select a.amount::text, m.pool_amount::text
      from general_cost_month_allocations a
      join general_cost_months m on m.id = a.general_cost_month_id
      where m.id = ${frozenMonthId}
    `;
    expect(frozenOriginal[0]?.amount).toBe('1000.000000');
    expect(frozenOriginal[0]?.pool_amount).toBe('1000.000000');

    const revisions = await client<{ revision_number: number; allocated_amount: string }[]>`
      select revision_number, allocated_amount::text
      from general_cost_allocation_revisions
      where source_general_cost_month_id = ${frozenMonthId}
      order by revision_number
    `;
    expect(revisions.map((row) => row.revision_number)).toEqual([1, 2]);
    expect(revisions[0]?.allocated_amount).toBe('1000.000000');
    expect(revisions[1]?.allocated_amount).toBe('1200.000000');

    const projectAfterCorrection = await client<{ status: string }[]>`
      select status from projects where id = ${projectId}
    `;
    expect(projectAfterCorrection[0]?.status).toBe('completed');

    const [coverage] = await client<{ id: string }[]>`
      insert into warranty_coverages (
        organization_id, project_id, title, coverage_type, status, start_date, end_date
      ) values (
        ${orgId}, ${projectId}, 'אחריות ביצוע', 'workmanship', 'active', '2026-12-20', '2027-12-20'
      )
      returning id
    `;
    await client`
      insert into warranty_issues (
        organization_id, coverage_id, project_id, title, status
      ) values (
        ${orgId}, ${coverage!.id}, ${projectId}, 'קריאת אחריות ינואר', 'open'
      )
    `;

    await client`
      select app.reopen_project_via_closeout(
        ${orgId}::uuid,
        ${projectId}::uuid,
        'פתיחה מחדש לתיקון ביצוע',
        '2027-03-10'::date
      )
    `;
    await client`
      select app.close_project_via_closeout(
        ${orgId}::uuid,
        ${projectId}::uuid,
        'סיום נוסף',
        ${JSON.stringify({ executionEndDate: '2027-04-20' })}::jsonb,
        ${ownerId}::uuid
      )
    `;

    const cycles = await client<{
      cycle_number: number;
      started_on: string;
      execution_completed_on: string | null;
      handed_over_on: string | null;
    }[]>`
      select cycle_number, started_on::text, execution_completed_on::text, handed_over_on::text
      from project_activity_periods
      where project_id = ${projectId}
      order by cycle_number
    `;
    expect(cycles).toHaveLength(2);
    expect(cycles[0]).toMatchObject({
      cycle_number: 1,
      started_on: '2026-01-01',
      execution_completed_on: '2026-12-15',
      handed_over_on: '2026-12-20',
    });
    expect(cycles[1]).toMatchObject({
      cycle_number: 2,
      started_on: '2027-03-10',
      execution_completed_on: '2027-04-20',
    });

    const financial = await client<{ closed_on: string; snapshot: { recognizedCostNet: string } }[]>`
      select closed_on::text, snapshot
      from project_financial_close
      where project_id = ${projectId}
    `;
    expect(financial[0]?.closed_on).toBe('2026-12-31');
    expect(financial[0]?.snapshot.recognizedCostNet).toBe('5000.00');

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
        basis: 'other',
      }),
    ).toBe(false);
    expect(
      isProjectEligibleForAllocationInYearMonth({
        periods,
        holds: [],
        yearMonth: '2027-02',
        hadWorkInMonth: false,
        basis: 'other',
      }),
    ).toBe(false);

    const payments = await client<{ total: string }[]>`
      select coalesce(sum(applied_amount), 0)::text as total
      from payment_applications
      where billing_record_id = ${billingId}
    `;
    expect(payments[0]?.total).toBe('23600.000000');

    const paidExpense = await client<{ total: string }[]>`
      select coalesce(sum(net_paid), 0)::text as total
      from expense_installment_payments
      where expense_id = ${expenseId} and status = 'paid'
    `;
    expect(paidExpense[0]?.total).toBe('12000.000000');

    await client`select set_config('app.user_id', ${managerId}, false)`;
    await expect(
      client`
        select app.reopen_project_via_closeout(
          ${orgId}::uuid,
          ${projectId}::uuid,
          'מנהל לא מורשה',
          '2027-05-01'::date
        )
      `,
    ).rejects.toThrow(/projects\.close/);

    const liveExpense = await client<{ net_amount: string }[]>`
      select net_amount::text from expenses where id = ${expenseId}
    `;
    expect(liveExpense[0]?.net_amount).toBe('12000.000000');
    expect(billId).toBeTruthy();
  });
});
