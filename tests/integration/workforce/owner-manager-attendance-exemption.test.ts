import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import {
  employeeMonthCosts,
  laborAllocationRuns,
  organizationMemberships,
  organizations,
  profiles,
} from '@drizzle/schema';
import { seedSystemData } from '@drizzle/seed/system';
import { assignRole, provisionOrganizationRoles } from '@/modules/rbac';
import { resolveOrgContext } from '@/modules/tenancy';
import { OPTIONAL_MODULE_KEYS, type ModuleVisibility } from '@/modules/tenancy/domain/types';
import { businessDate, todayInTimeZone } from '@/shared/dates';
import { createEmployee } from '@/modules/workforce/application/employees';
import {
  getTodayAttendanceOverview,
  listEmployeesWithoutAttendanceToday,
} from '@/modules/workforce';
import { buildCollectContext, collectMissingAttendanceToday } from '@/modules/command-center/data/collect-sources';
import { createTestDatabase, type TestDatabase } from '../../setup/database';

/** Canonical org week is Sunday–Thursday. Counts elapsed workdays in the open month. */
function elapsedCanonicalWorkdays(yearMonth: string, today: string): number {
  const lastDay = today < `${yearMonth}-31` ? today : `${yearMonth}-31`;
  let count = 0;
  for (let day = 1; day <= 31; day += 1) {
    const date = `${yearMonth}-${String(day).padStart(2, '0')}`;
    if (date > lastDay) break;
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday >= 0 && weekday <= 4) count += 1;
  }
  return count;
}

describe('owner_manager attendance exemption', () => {
  let database: TestDatabase;
  let orgId: string;
  let userId: string;

  beforeAll(async () => {
    database = await createTestDatabase();
  });

  afterAll(async () => {
    await database.close();
  });

  beforeEach(async () => {
    await database.reset();
    orgId = randomUUID();
    userId = randomUUID();

    await database.asService(async (db) => {
      await db.execute(sql`SET ROLE service_role`);
      await seedSystemData(db);

      await db.insert(profiles).values({
        id: userId,
        email: 'owner@example.test',
        displayName: 'Owner',
      });

      await db.insert(organizations).values({
        id: orgId,
        name: 'Owner Attendance Co',
        baseCurrency: 'ILS',
        timezone: 'Asia/Jerusalem',
        countryCode: 'IL',
        defaultLocale: 'he-IL',
      });

      const membershipId = randomUUID();
      await db.insert(organizationMemberships).values({
        id: membershipId,
        organizationId: orgId,
        userId,
        status: 'active',
      });

      const roles = await provisionOrganizationRoles(db, orgId);
      await assignRole(db, {
        organizationId: orgId,
        membershipId,
        userId,
        roleId: roles.owner,
      });
    });
  });

  it('does not flag owner_manager in missing-attendance collectors (CASE 1/5)', async () => {
    const workDate = businessDate('2026-03-02'); // Monday

    await database.asUser(userId, async (tx) => {
      const context = await resolveOrgContext(tx, {
        userId,
        organizationId: orgId,
        locale: 'he-IL',
      });

      await createEmployee(context, {
        name: 'Owner Manager',
        rateUnit: 'monthly',
        baseRate: '18000',
        currency: 'ILS',
        burdenPercent: '50',
        hireDate: businessDate('2026-01-01'),
        workingDaysPerMonth: '22',
        compensationClass: 'owner_manager',
        defaultLaborAllocationIntent: 'company_only',
      });

      await createEmployee(context, {
        name: 'Regular Worker',
        rateUnit: 'hourly',
        baseRate: '120',
        hireDate: businessDate('2026-01-01'),
        compensationClass: 'standard',
      });

      const missing = await listEmployeesWithoutAttendanceToday(context, workDate);
      expect(missing.map((row) => row.employeeName)).toEqual(['Regular Worker']);

      const overview = await getTodayAttendanceOverview(context, workDate);
      expect(overview.missingCount).toBe(1);
      expect(overview.rows.find((row) => row.employeeName === 'Owner Manager')?.approvalStatus).toBe(
        'approved',
      );
      expect(
        overview.rows.find((row) => row.employeeName === 'Regular Worker')?.approvalStatus,
      ).toBe('missing');

      const modules = Object.fromEntries(
        OPTIONAL_MODULE_KEYS.map((key) => [key, true]),
      ) as ModuleVisibility;

      const collectCtx = await buildCollectContext({
        context,
        modules,
        today: workDate,
      });
      const alerts = await collectMissingAttendanceToday(collectCtx);
      expect(alerts).toHaveLength(1);
      expect(alerts[0]?.where).toBe('Regular Worker');
      expect(alerts.some((item) => item.where === 'Owner Manager')).toBe(false);
    });
  });

  it('recognizes monthly employer cost without attendance or timesheet (CASE 2)', async () => {
    const workDate = businessDate('2026-03-02');

    await database.asUser(userId, async (tx) => {
      const context = await resolveOrgContext(tx, {
        userId,
        organizationId: orgId,
        locale: 'he-IL',
      });

      const owner = await createEmployee(context, {
        name: 'Owner No Attendance',
        rateUnit: 'monthly',
        baseRate: '18000',
        currency: 'ILS',
        burdenPercent: '50',
        hireDate: businessDate('2026-01-01'),
        workingDaysPerMonth: '22',
        compensationClass: 'owner_manager',
        defaultLaborAllocationIntent: 'company_only',
      });

      const missing = await listEmployeesWithoutAttendanceToday(context, workDate);
      expect(missing.some((row) => row.employeeId === owner.id)).toBe(false);

      const monthRows = await tx
        .select({
          yearMonth: employeeMonthCosts.yearMonth,
          knownAmount: employeeMonthCosts.knownAmount,
          companyOnlyAmount: laborAllocationRuns.companyOnlyAmount,
        })
        .from(employeeMonthCosts)
        .leftJoin(
          laborAllocationRuns,
          and(
            eq(laborAllocationRuns.employeeMonthCostId, employeeMonthCosts.id),
            eq(laborAllocationRuns.status, 'applied'),
          ),
        )
        .where(eq(employeeMonthCosts.employeeId, owner.id));

      const today = todayInTimeZone('Asia/Jerusalem');
      const currentYearMonth = today.slice(0, 7);
      const elapsedOpenMonthWorkdays = elapsedCanonicalWorkdays(currentYearMonth, today);
      expect(monthRows.length).toBeGreaterThan(0);
      expect(monthRows.some((row) => row.yearMonth < currentYearMonth)).toBe(true);
      for (const row of monthRows) {
        expect(row.companyOnlyAmount).toBe(row.knownAmount);
        if (row.yearMonth < currentYearMonth || elapsedOpenMonthWorkdays > 0) {
          expect(Number(row.knownAmount)).toBeGreaterThan(0);
        } else {
          expect(Number(row.knownAmount)).toBe(0);
        }
      }
    });
  });

  it('exempts project_allocate owner_manager from attendance alerts (CASE 3)', async () => {
    const workDate = businessDate('2026-03-02');

    await database.asUser(userId, async (tx) => {
      const context = await resolveOrgContext(tx, {
        userId,
        organizationId: orgId,
        locale: 'he-IL',
      });

      await createEmployee(context, {
        name: 'Owner With Project Intent',
        rateUnit: 'monthly',
        baseRate: '18000',
        currency: 'ILS',
        burdenPercent: '50',
        hireDate: businessDate('2026-01-01'),
        compensationClass: 'owner_manager',
        defaultLaborAllocationIntent: 'project_allocate',
      });

      const missing = await listEmployeesWithoutAttendanceToday(context, workDate);
      expect(missing).toHaveLength(0);
    });
  });
});
