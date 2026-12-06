import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { organizationMemberships, organizations, profiles } from '@drizzle/schema';
import { seedSystemData } from '@drizzle/seed/system';
import { listApBills } from '@/modules/ap/data/ap.repository';
import { getOrgFinancialPolicies } from '@/modules/tenancy/application/org-financial-policies';
import { resolveOrgContext } from '@/modules/tenancy';
import { assignRole, provisionOrganizationRoles } from '@/modules/rbac';
import { createTestDatabase, type TestDatabase } from '../../setup/database';
import { insertRecognizedApBill } from '../../setup/cost-category-fixtures';

describe('request read share keeps list limits and drops duplicate reads', () => {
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
        email: 'share@example.test',
        displayName: 'Owner',
      });
      await db.insert(organizations).values({
        id: orgId,
        name: 'Share Co',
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
      const vendorId = randomUUID();
      await db.execute(sql`
        INSERT INTO vendors (id, organization_id, name)
        VALUES (${vendorId}::uuid, ${orgId}::uuid, 'Vendor')
      `);
      const billIds: string[] = [];
      for (let index = 0; index < 6; index += 1) {
        billIds.push(
          await insertRecognizedApBill(db, {
            orgId,
            vendorId,
            amount: 100 + index,
            billDate: `2026-01-${String(index + 1).padStart(2, '0')}`,
          }),
        );
      }
      for (let index = 0; index < billIds.length; index += 1) {
        await db.execute(sql`
          UPDATE ap_bills
          SET created_at = ${`2026-02-0${index + 1}T00:00:00Z`}::timestamptz
          WHERE id = ${billIds[index]!}::uuid
        `);
      }
    });
  });

  it('reuses a wider bill list for the 500 cap and still returns a wider list when 5000 is asked second', async () => {
    await database.asUser(userId, (tx) => listApBills(tx, orgId, { limit: 1 }));
    const once = await database.asUserCountingQueries(userId, (tx) =>
      listApBills(tx, orgId, { limit: 5 }),
    );
    const shared = await database.asUserCountingQueries(userId, async (tx) => {
      const wide = await listApBills(tx, orgId, { limit: 5_000 });
      const narrow = await listApBills(tx, orgId, { limit: 500 });
      return { wide, narrow };
    });
    expect(shared.queryCount).toBe(once.queryCount);
    expect(shared.result.narrow.map((row) => row.id)).toEqual(
      shared.result.wide.slice(0, 500).map((row) => row.id),
    );
    expect(shared.result.wide).toHaveLength(6);

    const upgraded = await database.asUser(userId, async (tx) => {
      const narrow = await listApBills(tx, orgId, { limit: 2 });
      const wide = await listApBills(tx, orgId, { limit: 5 });
      return { narrow, wide };
    });
    expect(upgraded.narrow).toHaveLength(2);
    expect(upgraded.wide).toHaveLength(5);
    expect(upgraded.wide.slice(0, 2).map((row) => row.id)).toEqual(
      upgraded.narrow.map((row) => row.id),
    );
  });

  it('reads financial policies once when the same keys are asked twice', async () => {
    const once = await database.asUserCountingQueries(userId, async (tx) => {
      const context = await resolveOrgContext(tx, {
        userId,
        organizationId: orgId,
        locale: 'en',
      });
      return getOrgFinancialPolicies(context);
    });
    const twice = await database.asUserCountingQueries(userId, async (tx) => {
      const context = await resolveOrgContext(tx, {
        userId,
        organizationId: orgId,
        locale: 'en',
      });
      const first = await getOrgFinancialPolicies(context);
      const second = await getOrgFinancialPolicies(context);
      return { first, second };
    });
    expect(twice.queryCount).toBeLessThanOrEqual(once.queryCount);
    expect(twice.result.second).toEqual(twice.result.first);
    expect(twice.result.first.salaryPaymentDay).toBe(once.result.salaryPaymentDay);
  });
});
