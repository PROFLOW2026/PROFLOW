import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '@drizzle/schema';
import { seedSystemData } from '@drizzle/seed/system';
import { createBillingRecord, recordPayment } from '@/modules/billing';
import { createExpense } from '@/modules/expenses/application/create-expense';
import { finalizeExpense } from '@/modules/expenses/application/finalize-expense';
import { createProject } from '@/modules/projects';
import { createOrganization } from '@/modules/tenancy/application/create-organization';
import { resolveOrgContext } from '@/modules/tenancy/application/resolve-org-context';
import { createEmployee, createTimeEntry } from '@/modules/workforce';
import { withUserContext } from '@/shared/db/client';
import type { DbExecutor } from '@/shared/db/types';
import { businessDate } from '@/shared/dates';
import { directProjectZeroVatFields } from '@tests/setup/cost-category-fixtures';
import { OWNER } from '../../e2e/harness/config';

const url = 'postgres://postgres:postgres@127.0.0.1:55433/private_works_test';
const mapped = execFileSync('docker', ['port', 'exlfy-private-works-test', '5432/tcp'], {
  encoding: 'utf8',
}).trim();
if (!mapped.includes('127.0.0.1:55433')) throw new Error(mapped);

const client = postgres(url, { max: 1 });
const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as DbExecutor;

const [database] = await client<{ name: string }[]>`select current_database() as name`;
if (database?.name !== 'private_works_test') throw new Error(database?.name ?? 'no database');

await seedSystemData(db);
const [existing] = await client<{ id: string }[]>`
  select id from profiles where email = ${OWNER.email}
`;
if (existing && existing.id !== OWNER.id) {
  throw new Error(`owner@e2e.test already belongs to ${existing.id}`);
}
if (!existing) {
  await client`
    insert into profiles (id, email, display_name)
    values (${OWNER.id}, ${OWNER.email}, ${OWNER.displayName})
  `;
}

const [membership] = await client<{ organization_id: string }[]>`
  select organization_id from organization_memberships
  where user_id = ${OWNER.id} and status = 'active'
  limit 1
`;
let orgId = membership?.organization_id ?? '';
if (!orgId) {
  const founded = await withUserContext(
    OWNER.id,
    (tx) => createOrganization(tx, OWNER.id, { name: 'עבודות פרטיות דפדפן', countryCode: 'IL' }),
    db,
  );
  orgId = founded.organization.id;
}

const [project] = await client<{ id: string }[]>`
  select id from projects
  where organization_id = ${orgId} and name = 'פרויקט דפדפן קבלה'
  limit 1
`;
mkdirSync(path.join(process.cwd(), 'docs/audits/private-works-acceptance'), { recursive: true });
let projectId = project?.id ?? '';
if (!projectId) {
  projectId = await withUserContext(
    OWNER.id,
    async (tx) => {
      const context = await resolveOrgContext(tx, {
        userId: OWNER.id,
        organizationId: orgId,
        locale: 'he-IL',
      });
      const created = await createProject(context, {
        name: 'פרויקט דפדפן קבלה',
        clientName: 'מזמין הדפדפן',
        contractValueAmount: '850000',
        contractValueCurrency: 'ILS',
      });
      const fields = await directProjectZeroVatFields(tx, orgId);
      const expense = await createExpense(context, {
        amount: '400000',
        currency: 'ILS',
        projectId: created.projectId,
        description: 'עלות הפרויקט',
        expenseDate: '2026-11-01',
        ...fields,
      });
      await finalizeExpense(context, expense.id);
      const bill = await createBillingRecord(context, {
        projectId: created.projectId,
        amount: '150000',
        issueDate: '2026-11-15',
        vatMode: 'zero',
        finalize: true,
      });
      await recordPayment(context, {
        billingRecordId: bill.id,
        amount: '100000',
        paymentDate: '2026-11-20',
      });
      const employee = await createEmployee(context, {
        name: 'עובד קיים',
        rateUnit: 'hourly',
        baseRate: '100',
        currency: 'ILS',
        validFrom: businessDate('2026-01-01'),
      });
      await createTimeEntry(context, {
        employeeId: employee.id,
        workDate: businessDate('2026-12-01'),
        hours: '8',
        kind: 'project',
        projectId: created.projectId,
      });
      const plain = await createProject(context, {
        name: 'פרויקט דפדפן בלי פרטי',
        clientName: 'מזמין רגיל',
        contractValueAmount: '100000',
        contractValueCurrency: 'ILS',
      });
      return { acceptanceId: created.projectId, plainId: plain.projectId };
    },
    db,
  ).then((row) => {
    writeFileSync(
      path.join(process.cwd(), 'docs/audits/private-works-acceptance/seed.json'),
      JSON.stringify({ organizationId: orgId, ...row }, null, 2),
    );
    return row.acceptanceId;
  });
}

if (!project) {
  // written inside the branch above
} else {
  writeFileSync(
    path.join(process.cwd(), 'docs/audits/private-works-acceptance/seed.json'),
    JSON.stringify({ organizationId: orgId, acceptanceId: projectId }, null, 2),
  );
}
console.log(JSON.stringify({ organizationId: orgId, projectId }));
await client.end();
