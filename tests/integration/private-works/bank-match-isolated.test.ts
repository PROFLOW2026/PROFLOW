import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import * as schema from '@drizzle/schema';
import { bankAccounts, bankTransactions } from '@drizzle/schema';
import { seedSystemData } from '@drizzle/seed/system';
import { decideBankMatch } from '@/modules/banking/application/decide-match';
import { assertBankMatchTargetInOrganization } from '@/modules/banking/data/match-target-guard';
import { createProject } from '@/modules/projects';
import { createPrivateWork, recordPrivateReceipt } from '@/modules/private-works';
import { createOrganization } from '@/modules/tenancy/application/create-organization';
import { resolveOrgContext } from '@/modules/tenancy/application/resolve-org-context';
import { withUserContext } from '@/shared/db/client';
import type { DbExecutor } from '@/shared/db/types';
import { businessDate } from '@/shared/dates';
import { DomainRuleError } from '@/shared/errors';
import { ensurePrivateWorkOperations } from './ensure-operation-table';

const url = 'postgres://postgres:postgres@127.0.0.1:55433/private_works_test';

function assertIsolated(): void {
  const mapped = execFileSync('docker', ['port', 'exlfy-private-works-test', '5432/tcp'], {
    encoding: 'utf8',
  }).trim();
  if (!mapped.includes('127.0.0.1:55433')) throw new Error(mapped);
}

describe('synthetic bank match of a private receipt', () => {
  const client = postgres(url, { max: 4 });
  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as DbExecutor;
  const ownerId = randomUUID();
  let orgId = '';

  beforeAll(async () => {
    assertIsolated();
    const [database] = await client<{ name: string }[]>`select current_database() as name`;
    if (database?.name !== 'private_works_test') throw new Error(database?.name ?? 'no database');
    await ensurePrivateWorkOperations(client);
    await seedSystemData(db);
    await client`
      insert into profiles (id, email, display_name)
      values (${ownerId}, ${`bank-${ownerId.slice(0, 8)}@example.test`}, 'בעלים')
    `;
    const founded = await withUserContext(
      ownerId,
      (tx) => createOrganization(tx, ownerId, { name: `בנק ${ownerId.slice(0, 8)}`, countryCode: 'IL' }),
      db,
    );
    orgId = founded.organization.id;
  }, 180_000);

  afterAll(async () => {
    await client.end();
  });

  async function act<T>(fn: (context: Awaited<ReturnType<typeof resolveOrgContext>>) => Promise<T>): Promise<T> {
    return withUserContext(
      ownerId,
      (tx) =>
        resolveOrgContext(tx, { userId: ownerId, organizationId: orgId, locale: 'he-IL' }).then((context) =>
          fn(context),
        ),
      db,
    );
  }

  it('matches the existing receipt and does not create another one', async () => {
    const receipt = await act(async (context) => {
      const project = await createProject(context, {
        name: 'התאמה',
        contractValueAmount: '1000',
        contractValueCurrency: 'ILS',
      });
      const workId = await createPrivateWork(context, {
        projectId: project.projectId,
        label: 'דירה 3',
        amount: '800',
        vatMode: 'zero',
        operationKey: randomUUID(),
      });
      const saved = await recordPrivateReceipt(context, {
        workId,
        amount: '250',
        paymentDate: businessDate('2026-12-08'),
        operationKey: randomUUID(),
      });
      return { ...saved, workId, projectId: project.projectId };
    });

    const [account] = await db
      .insert(bankAccounts)
      .values({ organizationId: orgId, name: 'סינתטי', currency: 'ILS', status: 'active' })
      .returning({ id: bankAccounts.id });
    const [txn] = await db
      .insert(bankTransactions)
      .values({
        organizationId: orgId,
        bankAccountId: account!.id,
        date: '2026-12-08',
        description: 'תקבול פרטי סינתטי',
        amount: '250.000000',
        currency: 'ILS',
        direction: 'credit',
        source: 'csv_import',
        fingerprint: randomUUID(),
        matchStatus: 'unmatched',
      })
      .returning({ id: bankTransactions.id });

    const [before] = await client<{ n: string; paid: string }[]>`
      select count(*)::text as n, coalesce(sum(amount), 0)::text as paid
      from payments where organization_id = ${orgId}
    `;

    await expect(
      act((context) =>
        assertBankMatchTargetInOrganization(context.db, orgId, 'customer_payment', receipt.paymentId),
      ),
    ).rejects.toBeInstanceOf(DomainRuleError);

    await act((context) =>
      assertBankMatchTargetInOrganization(context.db, orgId, 'customer_payment', receipt.paymentId, {
        includePrivateWorks: true,
      }),
    );

    const matched = await act((context) =>
      decideBankMatch(context, {
        bankTransactionId: txn!.id,
        decision: 'approve',
        targetKind: 'customer_payment',
        targetId: receipt.paymentId,
        appliedAmount: '250',
        currency: 'ILS',
      }),
    );
    expect(matched.financialMutationPerformed).toBe(false);
    expect(matched.transaction.matchStatus).toBe('matched');

    const ignored = await act((context) =>
      decideBankMatch(context, {
        bankTransactionId: txn!.id,
        decision: 'ignore',
        notes: 'ביטול התאמה',
      }),
    );
    expect(ignored.financialMutationPerformed).toBe(false);
    expect(ignored.transaction.matchStatus).toBe('ignored');

    const [after] = await client<{ n: string; paid: string }[]>`
      select count(*)::text as n, coalesce(sum(amount), 0)::text as paid
      from payments where organization_id = ${orgId}
    `;
    expect(after?.n).toBe(before?.n);
    expect(Number(after?.paid).toFixed(2)).toBe(Number(before?.paid).toFixed(2));

    const [payment] = await client<{ billing_record_id: string; client_id: string | null }[]>`
      select billing_record_id, client_id from payments where id = ${receipt.paymentId}
    `;
    expect(payment?.billing_record_id).toBe(receipt.billingRecordId);
    expect(payment?.client_id).toBeNull();
    const [bill] = await client<{ source_kind: string; source_id: string; client_id: string | null }[]>`
      select source_kind, source_id, client_id from billing_records where id = ${receipt.billingRecordId}
    `;
    expect(bill?.source_kind).toBe('private_work');
    expect(bill?.source_id).toBe(receipt.workId);
    expect(bill?.client_id).toBeNull();
  });
});
