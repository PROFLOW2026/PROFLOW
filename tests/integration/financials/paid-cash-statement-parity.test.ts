import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { organizationMemberships, organizations, profiles } from '@drizzle/schema';
import { seedSystemData } from '@drizzle/seed/system';
import { composeProjectPaidCash, type ProjectPaidFact } from '@/modules/financials/domain/project-paid-cash';
import { loadProjectPaidCashFacts } from '@/modules/financials/data/project-paid-cash.repository';
import { assignRole, provisionOrganizationRoles } from '@/modules/rbac';
import { createTestDatabase, resultRows, type TestDatabase } from '../../setup/database';
import { ensureMaterialsCategory } from '../../setup/cost-category-fixtures';
import { loadLegacyProjectPaidCashFacts } from './paid-cash-legacy-statement';

function canon(value: string | null): string {
  if (value == null) return '';
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric.toFixed(6) : value;
}

function factSignature(row: ProjectPaidFact): string {
  return [
    row.kind,
    row.parentId,
    row.projectId ?? '',
    row.categoryKey ?? '',
    row.subcontractAgreementId ?? '',
    row.amountBasis ?? '',
    canon(row.parentNet),
    canon(row.parentGross),
    canon(row.paidGross),
    canon(row.lineAmount),
    canon(row.knownAmount),
    row.hasAllocation ? '1' : '0',
  ].join('|');
}

function signatures(rows: readonly ProjectPaidFact[]): string[] {
  return rows.map(factSignature).sort();
}

function totalsByProjectAndKind(rows: readonly ProjectPaidFact[]): string[] {
  const totals = new Map<string, { paid: number; line: number }>();
  for (const row of rows) {
    const key = `${row.projectId ?? 'none'}:${row.kind}`;
    const current = totals.get(key) ?? { paid: 0, line: 0 };
    current.paid += Number(row.paidGross);
    current.line += Number(row.lineAmount ?? 0);
    totals.set(key, current);
  }
  return [...totals.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}:${value.paid.toFixed(6)}:${value.line.toFixed(6)}`);
}

describe('paid cash statement parity', () => {
  let database: TestDatabase;
  let orgId: string;
  let otherOrgId: string;
  let ownerId: string;
  let managerId: string;
  let workerId: string;
  let primaryProjectId: string;
  let otherProjectId: string;

  beforeAll(async () => {
    database = await createTestDatabase();
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    await database.reset();
    orgId = randomUUID();
    otherOrgId = randomUUID();
    ownerId = randomUUID();
    managerId = randomUUID();
    workerId = randomUUID();
    primaryProjectId = randomUUID();
    otherProjectId = randomUUID();

    await database.asService(async (db) => {
      await db.execute(sql`SET ROLE service_role`);
      await seedSystemData(db);
      await db.insert(profiles).values([
        { id: ownerId, email: 'owner-paid@example.test', displayName: 'Owner' },
        { id: managerId, email: 'manager-paid@example.test', displayName: 'Manager' },
        { id: workerId, email: 'worker-paid@example.test', displayName: 'Worker' },
      ]);
      await db.insert(organizations).values([
        {
          id: orgId,
          name: 'Paid Cash Co',
          baseCurrency: 'ILS',
          timezone: 'Asia/Jerusalem',
          countryCode: 'IL',
          defaultLocale: 'he-IL',
        },
        {
          id: otherOrgId,
          name: 'Other Org',
          baseCurrency: 'ILS',
          timezone: 'Asia/Jerusalem',
          countryCode: 'IL',
          defaultLocale: 'he-IL',
        },
      ]);
      const ownerMembershipId = randomUUID();
      const managerMembershipId = randomUUID();
      const workerMembershipId = randomUUID();
      await db.insert(organizationMemberships).values([
        { id: ownerMembershipId, organizationId: orgId, userId: ownerId, status: 'active' },
        { id: managerMembershipId, organizationId: orgId, userId: managerId, status: 'active' },
        { id: workerMembershipId, organizationId: orgId, userId: workerId, status: 'active' },
      ]);
      const roles = await provisionOrganizationRoles(db, orgId);
      await assignRole(db, {
        organizationId: orgId,
        membershipId: ownerMembershipId,
        userId: ownerId,
        roleId: roles.owner,
      });
      await assignRole(db, {
        organizationId: orgId,
        membershipId: managerMembershipId,
        userId: managerId,
        roleId: roles.manager,
      });
      await assignRole(db, {
        organizationId: orgId,
        membershipId: workerMembershipId,
        userId: workerId,
        roleId: roles.worker,
      });

      const categoryId = await ensureMaterialsCategory(db, orgId);
      const otherCategoryId = await ensureMaterialsCategory(db, otherOrgId);
      const vendorId = randomUUID();
      const employeeTimeId = randomUUID();
      const employeeAllocatedId = randomUUID();
      const agreementId = randomUUID();

      await db.execute(sql`
        INSERT INTO projects (id, organization_id, name, status, currency) VALUES
          (${primaryProjectId}::uuid, ${orgId}::uuid, 'Primary', 'active', 'ILS'),
          (${otherProjectId}::uuid, ${orgId}::uuid, 'Other', 'active', 'ILS'),
          (${randomUUID()}::uuid, ${otherOrgId}::uuid, 'OTHER-ORG', 'active', 'ILS')
      `);
      await db.execute(sql`
        INSERT INTO vendors (id, organization_id, name)
        VALUES (${vendorId}::uuid, ${orgId}::uuid, 'Vendor')
      `);
      await db.execute(sql`
        INSERT INTO employees (id, organization_id, name, status) VALUES
          (${employeeTimeId}::uuid, ${orgId}::uuid, 'Time', 'active'),
          (${employeeAllocatedId}::uuid, ${orgId}::uuid, 'Allocated', 'active')
      `);

      const splitExpenseId = randomUUID();
      const plainExpenseId = randomUUID();
      const voidedExpenseId = randomUUID();
      const matchedExpenseId = randomUUID();
      const foreignExpenseId = randomUUID();
      await db.execute(sql`
        INSERT INTO expenses (
          id, organization_id, project_id, expense_date, net_amount, gross_amount, tax_amount,
          paid_gross_amount, currency, vat_mode, status, cost_family, cost_category_id,
          classification_status
        ) VALUES
          (${splitExpenseId}::uuid, ${orgId}::uuid, ${primaryProjectId}::uuid, '2026-01-15',
            1000, 1180, 180, 590, 'ILS', 'exclusive', 'finalized', 'direct_project',
            ${categoryId}::uuid, 'classified'),
          (${plainExpenseId}::uuid, ${orgId}::uuid, ${otherProjectId}::uuid, '2026-03-02',
            200, 200, 0, 200, 'ILS', 'zero', 'finalized', 'direct_project',
            ${categoryId}::uuid, 'classified'),
          (${voidedExpenseId}::uuid, ${orgId}::uuid, ${primaryProjectId}::uuid, '2026-04-01',
            50, 50, 0, 50, 'ILS', 'zero', 'finalized', 'direct_project',
            ${categoryId}::uuid, 'classified'),
          (${matchedExpenseId}::uuid, ${orgId}::uuid, ${primaryProjectId}::uuid, '2026-04-02',
            80, 80, 0, 80, 'ILS', 'zero', 'finalized', 'direct_project',
            ${categoryId}::uuid, 'classified'),
          (${foreignExpenseId}::uuid, ${orgId}::uuid, ${primaryProjectId}::uuid, '2026-04-03',
            40, 40, 0, 40, 'USD', 'zero', 'finalized', 'direct_project',
            ${categoryId}::uuid, 'classified'),
          (${randomUUID()}::uuid, ${otherOrgId}::uuid, NULL, '2026-04-04',
            999, 999, 0, 999, 'ILS', 'zero', 'finalized', 'direct_project',
            ${otherCategoryId}::uuid, 'classified')
      `);
      await db.execute(sql`
        INSERT INTO expenses (
          organization_id, project_id, expense_date, net_amount, gross_amount, tax_amount,
          currency, vat_mode, status, cost_family, cost_category_id, classification_status,
          voids_expense_id
        ) VALUES (
          ${orgId}::uuid, ${primaryProjectId}::uuid, '2026-04-01',
          -50, -50, 0, 'ILS', 'zero', 'finalized', 'direct_project',
          ${categoryId}::uuid, 'classified', ${voidedExpenseId}::uuid
        )
      `);
      await db.execute(sql`
        INSERT INTO expense_allocations (
          organization_id, expense_id, target_type, project_id, method, amount, currency, amount_basis
        ) VALUES
          (${orgId}::uuid, ${splitExpenseId}::uuid, 'project', ${primaryProjectId}::uuid,
            'manual_amount', 600, 'ILS', 'net'),
          (${orgId}::uuid, ${splitExpenseId}::uuid, 'project', ${otherProjectId}::uuid,
            'manual_amount', 400, 'ILS', 'net')
      `);

      const partialBillId = randomUUID();
      const matchedBillId = randomUUID();
      await db.execute(sql`
        INSERT INTO ap_bills (
          id, organization_id, vendor_id, project_id, status, currency,
          total_amount, net_amount, tax_amount, gross_amount, bill_date, due_date,
          subcontract_agreement_id
        ) VALUES
          (${partialBillId}::uuid, ${orgId}::uuid, ${vendorId}::uuid, ${primaryProjectId}::uuid,
            'draft', 'ILS', 1000, 1000, 0, 1000, '2026-02-01', '2026-03-01', NULL),
          (${matchedBillId}::uuid, ${orgId}::uuid, ${vendorId}::uuid, ${primaryProjectId}::uuid,
            'draft', 'ILS', 80, 80, 0, 80, '2026-02-02', '2026-03-02', NULL)
      `);
      await db.execute(sql`
        INSERT INTO ap_bill_lines (
          organization_id, ap_bill_id, description, quantity, unit_amount, line_total,
          net_amount, tax_amount, gross_amount, currency, classification_status,
          cost_category_id, sort_order
        ) VALUES
          (${orgId}::uuid, ${partialBillId}::uuid, 'Partial', 1, 1000, 1000, 1000, 0, 1000,
            'ILS', 'classified', ${categoryId}::uuid, 0),
          (${orgId}::uuid, ${matchedBillId}::uuid, 'Matched', 1, 80, 80, 80, 0, 80,
            'ILS', 'classified', ${categoryId}::uuid, 0)
      `);
      await db.execute(sql`
        UPDATE ap_bills SET status = 'open'
        WHERE id IN (${partialBillId}::uuid, ${matchedBillId}::uuid)
      `);
      await db.execute(sql`
        INSERT INTO ap_bill_project_allocations (
          organization_id, ap_bill_id, target_type, project_id, method, amount, currency, status
        ) VALUES
          (${orgId}::uuid, ${partialBillId}::uuid, 'project', ${primaryProjectId}::uuid,
            'manual_amount', 700, 'ILS', 'applied'),
          (${orgId}::uuid, ${partialBillId}::uuid, 'project', ${otherProjectId}::uuid,
            'manual_amount', 300, 'ILS', 'applied')
      `);
      const paymentId = randomUUID();
      await db.execute(sql`
        INSERT INTO ap_payments (
          id, organization_id, vendor_id, amount, currency, payment_date, status
        ) VALUES (${paymentId}::uuid, ${orgId}::uuid, ${vendorId}::uuid, 400, 'ILS', '2026-02-20', 'recorded')
      `);
      await db.execute(sql`
        INSERT INTO ap_payment_applications (
          organization_id, ap_payment_id, ap_bill_id, applied_amount, currency
        ) VALUES (${orgId}::uuid, ${paymentId}::uuid, ${partialBillId}::uuid, 400, 'ILS')
      `);
      await db.execute(sql`
        INSERT INTO ap_po_matches (
          organization_id, ap_bill_id, expense_id, matched_amount, currency, status
        ) VALUES (
          ${orgId}::uuid, ${matchedBillId}::uuid, ${matchedExpenseId}::uuid, 80, 'ILS', 'accepted'
        )
      `);

      await db.execute(sql`
        INSERT INTO time_entries (
          organization_id, employee_id, project_id, work_date, hours, kind, status,
          approval_status, cost_amount, cost_currency, excess_hours, excess_approval_status
        ) VALUES
          (${orgId}::uuid, ${employeeTimeId}::uuid, ${primaryProjectId}::uuid, '2026-01-10',
            8, 'project', 'recorded', 'approved', 800, 'ILS', 2, 'pending'),
          (${orgId}::uuid, ${employeeTimeId}::uuid, NULL, '2026-01-11',
            2, 'non_project', 'recorded', 'approved', 100, 'ILS', NULL, NULL),
          (${orgId}::uuid, ${employeeTimeId}::uuid, ${otherProjectId}::uuid, '2026-05-10',
            4, 'project', 'recorded', 'approved', 400, 'ILS', NULL, NULL)
      `);
      await db.execute(sql`
        INSERT INTO employee_month_costs (
          organization_id, employee_id, year_month, currency, estimated_amount,
          known_amount, known_quality, recognition_source, status, source
        ) VALUES (
          ${orgId}::uuid, ${employeeTimeId}::uuid, '2026-01', 'ILS', 900,
          900, 'estimated', 'time_snapshot', 'draft', 'manual'
        )
      `);
      await db.execute(sql`
        INSERT INTO employee_payroll_payments (
          organization_id, employee_id, year_month, currency, expected_amount, paid_amount,
          payment_status, due_date, paid_at, payment_confirmation_source, obligation_source
        ) VALUES
          (${orgId}::uuid, ${employeeTimeId}::uuid, '2026-01', 'ILS', 900, 900,
            'paid', '2026-01-31', '2026-02-01T00:00:00Z', 'manual', 'period_accrual'),
          (${orgId}::uuid, ${employeeTimeId}::uuid, '2026-05', 'ILS', 400, 400,
            'paid', '2026-05-31', '2026-06-01T00:00:00Z', 'manual', 'period_accrual')
      `);

      const allocatedMonthId = randomUUID();
      await db.execute(sql`
        INSERT INTO employee_month_costs (
          id, organization_id, employee_id, year_month, currency, estimated_amount,
          known_amount, known_quality, recognition_source, status, source
        ) VALUES (
          ${allocatedMonthId}::uuid, ${orgId}::uuid, ${employeeAllocatedId}::uuid, '2026-03',
          'ILS', 500, 500, 'estimated', 'time_snapshot', 'draft', 'manual'
        )
      `);
      const runId = randomUUID();
      await db.execute(sql`
        INSERT INTO labor_allocation_runs (
          id, organization_id, employee_month_cost_id, method, status,
          currency, allocated_amount, unallocated_amount
        ) VALUES (
          ${runId}::uuid, ${orgId}::uuid, ${allocatedMonthId}::uuid, 'manual_override', 'draft',
          'ILS', 0, 500
        )
      `);
      await db.execute(sql`
        INSERT INTO labor_allocation_run_lines (
          organization_id, labor_allocation_run_id, project_id, amount, currency
        ) VALUES
          (${orgId}::uuid, ${runId}::uuid, ${primaryProjectId}::uuid, 300, 'ILS'),
          (${orgId}::uuid, ${runId}::uuid, ${otherProjectId}::uuid, 200, 'ILS')
      `);
      await db.execute(sql`
        UPDATE labor_allocation_runs
        SET status = 'applied', allocated_amount = 500, unallocated_amount = 0
        WHERE id = ${runId}::uuid
      `);
      await db.execute(sql`
        UPDATE employee_month_costs
        SET status = 'applied', recognition_source = 'monthly_allocated'
        WHERE id = ${allocatedMonthId}::uuid
      `);
      await db.execute(sql`
        INSERT INTO employee_payroll_payments (
          organization_id, employee_id, year_month, currency, expected_amount, paid_amount,
          payment_status, due_date, paid_at, payment_confirmation_source, obligation_source
        ) VALUES (
          ${orgId}::uuid, ${employeeAllocatedId}::uuid, '2026-03', 'ILS', 500, 500,
          'paid', '2026-03-31', '2026-04-01T00:00:00Z', 'manual', 'period_accrual'
        )
      `);
      await db.execute(sql`
        INSERT INTO time_entries (
          organization_id, employee_id, project_id, work_date, hours, kind, status,
          approval_status, cost_amount, cost_currency
        ) VALUES (
          ${orgId}::uuid, ${employeeAllocatedId}::uuid, ${primaryProjectId}::uuid, '2026-03-12',
          5, 'project', 'recorded', 'approved', 500, 'ILS'
        )
      `);

      await db.execute(sql`
        INSERT INTO subcontract_agreements (
          id, organization_id, vendor_id, project_id, title, status, original_amount, currency
        ) VALUES (
          ${agreementId}::uuid, ${orgId}::uuid, ${vendorId}::uuid, ${primaryProjectId}::uuid,
          'Agreement', 'active', 20, 'ILS'
        )
      `);
      await db.execute(sql`
        INSERT INTO subcontract_advances (
          organization_id, subcontract_agreement_id, project_id, amount, currency, paid_date, status
        ) VALUES (
          ${orgId}::uuid, ${agreementId}::uuid, ${primaryProjectId}::uuid, 20, 'ILS', '2026-01-05', 'paid'
        )
      `);
    });
  });

  async function compareFor(userId: string | null) {
    const run = async (
      db: Parameters<typeof loadProjectPaidCashFacts>[0],
    ) => {
      const [legacy, next] = await Promise.all([
        loadLegacyProjectPaidCashFacts(db, orgId, 'ILS'),
        loadProjectPaidCashFacts(db, orgId, 'ILS'),
      ]);
      return { legacy, next };
    };
    const { legacy, next } = userId
      ? await database.asUser(userId, (tx) => run(tx))
      : await database.asService(async (db) => {
          await db.execute(sql`SET ROLE service_role`);
          return run(db);
        });

    expect(signatures(next)).toEqual(signatures(legacy));
    expect(totalsByProjectAndKind(next)).toEqual(totalsByProjectAndKind(legacy));
    const legacyCash = composeProjectPaidCash(legacy, 'ILS');
    const nextCash = composeProjectPaidCash(next, 'ILS');
    if (legacyCash == null || nextCash == null) {
      expect(nextCash).toBeNull();
      expect(legacyCash).toBeNull();
      return next;
    }
    expect(canon(nextCash.net.amount)).toBe(canon(legacyCash.net.amount));
    expect(canon(nextCash.gross.amount)).toBe(canon(legacyCash.gross.amount));
    expect(canon(nextCash.labor.net.amount)).toBe(canon(legacyCash.labor.net.amount));
    expect(canon(nextCash.suppliers.net.amount)).toBe(canon(legacyCash.suppliers.net.amount));
    expect(canon(nextCash.contractors.net.amount)).toBe(canon(legacyCash.contractors.net.amount));
    expect(
      nextCash.projects
        .map((row) => `${row.projectId}:${canon(row.net.amount)}:${canon(row.gross.amount)}`)
        .sort(),
    ).toEqual(
      legacyCash.projects
        .map((row) => `${row.projectId}:${canon(row.net.amount)}:${canon(row.gross.amount)}`)
        .sort(),
    );
    expect(next.some((row) => row.projectName === 'OTHER-ORG')).toBe(false);
    return next;
  }

  it('matches the previous statement for the owner, including project and source totals', async () => {
    const rows = await compareFor(ownerId);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((row) => row.kind === 'expense_line')).toBe(true);
    expect(rows.some((row) => row.kind === 'ap_line')).toBe(true);
    expect(rows.some((row) => row.kind === 'payroll_line')).toBe(true);
    expect(rows.some((row) => row.kind === 'advance')).toBe(true);
    expect(rows.some((row) => row.projectId === otherProjectId)).toBe(true);
    expect(rows.some((row) => row.projectId === primaryProjectId)).toBe(true);
  });

  it('matches the previous statement for a manager', async () => {
    const rows = await compareFor(managerId);
    expect(rows.length).toBeGreaterThan(0);
  });

  it('matches the previous statement for a limited worker', async () => {
    await compareFor(workerId);
  });

  it('matches the previous statement on the full tenant, including a second month', async () => {
    const rows = await compareFor(null);
    const payrollProjects = new Set(
      rows.filter((row) => row.kind === 'payroll_line').map((row) => row.projectId),
    );
    expect(payrollProjects.size).toBeGreaterThan(1);
  });
});
