import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import * as schema from '@drizzle/schema';
import { seedSystemData } from '@drizzle/seed/system';
import { createProject } from '@/modules/projects';
import {
  adjustPrivateWorkValue,
  billPrivateWork,
  collectPrivateWork,
  createPrivateWork,
  recordPrivateReceipt,
} from '@/modules/private-works';
import { createOrganization } from '@/modules/tenancy/application/create-organization';
import { resolveOrgContext } from '@/modules/tenancy/application/resolve-org-context';
import { withUserContext } from '@/shared/db/client';
import type { DbExecutor } from '@/shared/db/types';
import { businessDate } from '@/shared/dates';
import { ensurePrivateWorkOperations } from './ensure-operation-table';

const url = 'postgres://postgres:postgres@127.0.0.1:55433/private_works_test';

function assertIsolated(): void {
  const mapped = execFileSync('docker', ['port', 'exlfy-private-works-test', '5432/tcp'], {
    encoding: 'utf8',
  }).trim();
  if (!mapped.includes('127.0.0.1:55433')) throw new Error(mapped);
}

describe('private work operation keys', () => {
  const client = postgres(url, { max: 4 });
  const db = drizzle(client, { schema, casing: 'snake_case' }) as unknown as DbExecutor;
  const ownerId = randomUUID();
  let orgId = '';
  let projectId = '';
  let workId = '';

  beforeAll(async () => {
    assertIsolated();
    const [database] = await client<{ name: string }[]>`select current_database() as name`;
    if (database?.name !== 'private_works_test') throw new Error(database?.name ?? 'no database');
    await ensurePrivateWorkOperations(client);
    await seedSystemData(db);
    await client`
      insert into profiles (id, email, display_name)
      values (${ownerId}, ${`idem-${ownerId.slice(0, 8)}@example.test`}, 'בעלים')
    `;
    const founded = await withUserContext(
      ownerId,
      (tx) => createOrganization(tx, ownerId, { name: `מפתח ${ownerId.slice(0, 8)}`, countryCode: 'IL' }),
      db,
    );
    orgId = founded.organization.id;
    const opened = await act((context) =>
      createProject(context, { name: 'מפתח', contractValueAmount: '1000', contractValueCurrency: 'ILS' }),
    );
    projectId = opened.projectId;
    workId = await act((context) =>
      createPrivateWork(context, {
        projectId,
        label: 'דירה',
        amount: '5000',
        vatMode: 'zero',
        operationKey: randomUUID(),
      }),
    );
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

  async function counts(sourceId: string): Promise<{ bills: number; payments: number }> {
    const [bills] = await client<{ n: string }[]>`
      select count(*)::text as n from billing_records
      where organization_id = ${orgId} and source_id = ${sourceId} and kind = 'invoice'
    `;
    const [payments] = await client<{ n: string }[]>`
      select count(*)::text as n from payments p
      join billing_records b on b.id = p.billing_record_id
      where b.organization_id = ${orgId} and b.source_id = ${sourceId}
    `;
    return { bills: Number(bills?.n), payments: Number(payments?.n) };
  }

  it('keeps one bill and one receipt when the same receipt key runs twice in parallel', async () => {
    const operationKey = randomUUID();
    const input = {
      workId,
      amount: '400',
      paymentDate: businessDate('2026-12-08'),
      operationKey,
    };
    const [first, second] = await Promise.all([
      act((context) => recordPrivateReceipt(context, input)),
      act((context) => recordPrivateReceipt(context, input)),
    ]);
    expect(first.billingRecordId).toBe(second.billingRecordId);
    expect(first.paymentId).toBe(second.paymentId);
    const again = await act((context) => recordPrivateReceipt(context, input));
    expect(again.paymentId).toBe(first.paymentId);
    expect(await counts(workId)).toEqual({ bills: 1, payments: 1 });
  });

  it('allows a second real receipt with the same amount and date when the key is new', async () => {
    const saved = await act((context) =>
      recordPrivateReceipt(context, {
        workId,
        amount: '400',
        paymentDate: businessDate('2026-12-08'),
        operationKey: randomUUID(),
      }),
    );
    expect(saved.paymentId).toBeTruthy();
    expect(await counts(workId)).toEqual({ bills: 2, payments: 2 });
  });

  it('rolls the claim back when the receipt fails, then the same key can succeed once', async () => {
    const operationKey = randomUUID();
    await expect(
      act((context) =>
        recordPrivateReceipt(context, {
          workId: randomUUID(),
          amount: '100',
          paymentDate: businessDate('2026-12-09'),
          operationKey,
        }),
      ),
    ).rejects.toThrow();
    const before = await counts(workId);
    const saved = await act((context) =>
      recordPrivateReceipt(context, {
        workId,
        amount: '100',
        paymentDate: businessDate('2026-12-09'),
        operationKey,
      }),
    );
    const after = await counts(workId);
    expect(after.bills).toBe(before.bills + 1);
    expect(after.payments).toBe(before.payments + 1);
    const replay = await act((context) =>
      recordPrivateReceipt(context, {
        workId,
        amount: '100',
        paymentDate: businessDate('2026-12-09'),
        operationKey,
      }),
    );
    expect(replay.billingRecordId).toBe(saved.billingRecordId);
    expect(await counts(workId)).toEqual(after);
  });

  it('claims a bill, a collection and an adjustment once each', async () => {
    const billKey = randomUUID();
    const [billA, billB] = await Promise.all([
      act((context) =>
        billPrivateWork(context, {
          workId,
          amount: '50',
          issueDate: businessDate('2026-12-10'),
          operationKey: billKey,
        }),
      ),
      act((context) =>
        billPrivateWork(context, {
          workId,
          amount: '50',
          issueDate: businessDate('2026-12-10'),
          operationKey: billKey,
        }),
      ),
    ]);
    expect(billA).toBe(billB);
    const payKey = randomUUID();
    const otherPayKey = randomUUID();
    const [payA, payB] = await Promise.all([
      act((context) =>
        collectPrivateWork(context, {
          billingRecordId: billA,
          amount: '20',
          paymentDate: businessDate('2026-12-10'),
          operationKey: payKey,
        }),
      ),
      act((context) =>
        collectPrivateWork(context, {
          billingRecordId: billA,
          amount: '20',
          paymentDate: businessDate('2026-12-10'),
          operationKey: payKey,
        }),
      ),
    ]);
    expect(payA.paymentId).toBe(payB.paymentId);
    const separate = await act((context) =>
      collectPrivateWork(context, {
        billingRecordId: billA,
        amount: '20',
        paymentDate: businessDate('2026-12-10'),
        operationKey: otherPayKey,
      }),
    );
    expect(separate.paymentId).not.toBe(payA.paymentId);
    const adjustKey = randomUUID();
    await Promise.all([
      act((context) =>
        adjustPrivateWorkValue(context, {
          workId,
          amountNet: '10',
          reason: 'אחת',
          effectiveDate: businessDate('2026-12-11'),
          operationKey: adjustKey,
        }),
      ),
      act((context) =>
        adjustPrivateWorkValue(context, {
          workId,
          amountNet: '10',
          reason: 'אחת',
          effectiveDate: businessDate('2026-12-11'),
          operationKey: adjustKey,
        }),
      ),
    ]);
    const [events] = await client<{ n: string }[]>`
      select count(*)::text as n from private_work_value_events
      where private_work_id = ${workId} and event_kind = 'adjustment' and reason = 'אחת'
    `;
    expect(Number(events?.n)).toBe(1);
  });
});
