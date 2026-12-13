import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '@drizzle/schema';
import { seedSystemData } from '@drizzle/seed/system';
import { createBillingRecord, recordPayment } from '@/modules/billing';
import { createExpense } from '@/modules/expenses/application/create-expense';
import { finalizeExpense } from '@/modules/expenses/application/finalize-expense';
import { getOrganizationCashFlowOutlook } from '@/modules/financials/application/get-organization-cash-flow';
import { getProjectCashFlowOutlook } from '@/modules/financials/application/get-project-cash-flow';
import { getProjectFinancials } from '@/modules/financials/application/get-project-financials';
import { collectionFactsIncludingPrivate } from '@/modules/financials/application/private-cash-flow';
import { sumCollectionTripletsFromFacts } from '@/modules/financials/data/billing.repository';
import { createProject } from '@/modules/projects';
import {
  billPrivateWork,
  collectPrivateWork,
  createPrivateWork,
  creditPrivateWork,
  linkPrivateWorkCost,
  recordPrivateReceipt,
  setPrivateWorkStatus,
} from '@/modules/private-works';
import { createOrganization } from '@/modules/tenancy/application/create-organization';
import { resolveOrgContext } from '@/modules/tenancy/application/resolve-org-context';
import { withUserContext } from '@/shared/db/client';
import type { DbExecutor } from '@/shared/db/types';
import { businessDate } from '@/shared/dates';
import { directProjectZeroVatFields } from '@tests/setup/cost-category-fixtures';
import { ensurePrivateWorkOperations } from './ensure-operation-table';

const url = 'postgres://postgres:postgres@127.0.0.1:55433/private_works_test';

function assertIsolated(): void {
  const mapped = execFileSync('docker', ['port', 'exlfy-private-works-test', '5432/tcp'], {
    encoding: 'utf8',
  }).trim();
  if (!mapped.includes('127.0.0.1:55433')) throw new Error(mapped);
}

function net(value: { amount: string } | null | undefined): string {
  return Number(value?.amount ?? Number.NaN).toFixed(2);
}

describe('private works acceptance through the financial engine', () => {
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
      values (${ownerId}, ${`accept-${ownerId.slice(0, 8)}@example.test`}, 'בעלים')
    `;
    const founded = await withUserContext(
      ownerId,
      (tx) => createOrganization(tx, ownerId, { name: `קבלה ${ownerId.slice(0, 8)}`, countryCode: 'IL' }),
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

  it('matches the NET acceptance table and leaves a project without private works unchanged', async () => {
    const seeded = await act(async (context) => {
      const acceptance = await createProject(context, {
        name: 'פרויקט קבלה',
        clientName: 'מזמין הקבלה',
        contractValueAmount: '850000',
        contractValueCurrency: 'ILS',
      });
      const plain = await createProject(context, {
        name: 'פרויקט בלי עבודה פרטית',
        clientName: 'מזמין רגיל',
        contractValueAmount: '100000',
        contractValueCurrency: 'ILS',
      });
      const fields = await directProjectZeroVatFields(context.db, orgId);
      const expense = await createExpense(context, {
        amount: '400000',
        currency: 'ILS',
        projectId: acceptance.projectId,
        description: 'עלות הפרויקט',
        expenseDate: '2026-11-01',
        ...fields,
      });
      await finalizeExpense(context, expense.id);
      const plainExpense = await createExpense(context, {
        amount: '20000',
        currency: 'ILS',
        projectId: plain.projectId,
        description: 'עלות רגילה',
        expenseDate: '2026-11-01',
        ...fields,
      });
      await finalizeExpense(context, plainExpense.id);
      const clientBill = await createBillingRecord(context, {
        projectId: acceptance.projectId,
        amount: '150000',
        issueDate: '2026-11-15',
        vatMode: 'zero',
        finalize: true,
      });
      await recordPayment(context, {
        billingRecordId: clientBill.id,
        amount: '100000',
        paymentDate: '2026-11-20',
      });
      const plainBill = await createBillingRecord(context, {
        projectId: plain.projectId,
        amount: '30000',
        issueDate: '2026-11-15',
        vatMode: 'zero',
        finalize: true,
      });
      await recordPayment(context, {
        billingRecordId: plainBill.id,
        amount: '10000',
        paymentDate: '2026-11-20',
      });
      const workId = await createPrivateWork(context, {
        projectId: acceptance.projectId,
        label: 'דירה 12',
        amount: '25000',
        vatMode: 'zero',
        operationKey: randomUUID(),
      });
      const privateBillId = await billPrivateWork(context, {
        workId,
        amount: '12000',
        issueDate: businessDate('2026-12-02'),
        operationKey: randomUUID(),
      });
      await collectPrivateWork(context, {
        billingRecordId: privateBillId,
        amount: '8000',
        paymentDate: businessDate('2026-12-02'),
        operationKey: randomUUID(),
      });
      return { acceptanceId: acceptance.projectId, plainId: plain.projectId, expenseId: expense.id, workId };
    });

    const before = await act((context) => getProjectFinancials(context, seeded.acceptanceId));
    const plain = await act((context) => getProjectFinancials(context, seeded.plainId));
    const split = before.privateWorks;
    expect(split).toBeDefined();
    expect(net(before.commercial?.currentContractValue)).toBe('850000.00');
    expect(net(split?.agreedNet)).toBe('25000.00');
    expect(net(split?.internalValueNet)).toBe('875000.00');
    expect(net(before.billing.netInvoiced)).toBe('150000.00');
    expect(net(split?.netInvoiced)).toBe('12000.00');
    expect(net(split?.totalNetInvoiced)).toBe('162000.00');
    expect(net(before.billing.netPaid)).toBe('100000.00');
    expect(net(split?.netPaid)).toBe('8000.00');
    expect(net(split?.totalNetPaid)).toBe('108000.00');
    expect(net(before.billing.netOutstanding)).toBe('50000.00');
    expect(net(split?.netOutstanding)).toBe('4000.00');
    expect(net(split?.totalNetOutstanding)).toBe('54000.00');
    expect(net(split?.unbilledNet)).toBe('13000.00');
    expect((Number(before.commercial?.currentContractValue.amount) - Number(before.billing.netInvoiced.amount)).toFixed(2)).toBe(
      '700000.00',
    );
    expect(net(before.cost.actualCostToDate)).toBe('400000.00');
    expect(net(split?.internalMarginNet)).toBe('475000.00');
    expect(net(before.profit?.actualProfit)).toBe('475000.00');

    expect(plain.privateWorks).toBeUndefined();
    expect(net(plain.commercial?.currentContractValue)).toBe('100000.00');
    expect(net(plain.billing.netInvoiced)).toBe('30000.00');
    expect(net(plain.billing.netPaid)).toBe('10000.00');
    expect(net(plain.cost.actualCostToDate)).toBe('20000.00');
    expect(net(plain.profit?.actualProfit)).toBe('80000.00');

    const collected = await act(async (context) => {
      const facts = await collectionFactsIncludingPrivate(
        context,
        'ILS',
        businessDate('2026-01-01'),
        businessDate('2026-12-31'),
      );
      return {
        november: sumCollectionTripletsFromFacts(facts, 'ILS', businessDate('2026-11-01'), businessDate('2026-11-30')),
        december: sumCollectionTripletsFromFacts(facts, 'ILS', businessDate('2026-12-01'), businessDate('2026-12-31')),
        year: sumCollectionTripletsFromFacts(facts, 'ILS', businessDate('2026-01-01'), businessDate('2026-12-31')),
      };
    });
    expect(net(collected.november.net)).toBe('110000.00');
    expect(net(collected.december.net)).toBe('8000.00');
    expect(net(collected.year.net)).toBe('118000.00');

    const projectCash = await act((context) => getProjectCashFlowOutlook(context, seeded.acceptanceId));
    const orgCash = await act((context) => getOrganizationCashFlowOutlook(context));
    expect(net(projectCash?.actual.collected)).toBe('8000.00');
    expect(Number(orgCash?.actual.collected.amount)).toBeGreaterThanOrEqual(8000);

    await act((context) =>
      linkPrivateWorkCost(context, {
        workId: seeded.workId,
        sourceKind: 'expense',
        sourceId: seeded.expenseId,
        amountNet: '1000',
      }),
    );
    const linked = await act((context) => getProjectFinancials(context, seeded.acceptanceId));
    expect(net(linked.privateWorks?.internalValueNet)).toBe('875000.00');
    expect(net(linked.privateWorks?.totalNetPaid)).toBe('108000.00');
    expect(net(linked.cost.actualCostToDate)).toBe('400000.00');
    expect(net(linked.profit?.actualProfit)).toBe('475000.00');
    const plainAfter = await act((context) => getProjectFinancials(context, seeded.plainId));
    expect(net(plainAfter.profit?.actualProfit)).toBe('80000.00');
    expect(plainAfter.privateWorks).toBeUndefined();
  }, 180_000);

  it('rolls a failed receipt back, keeps a later payment on the same bill, and credits the same work', async () => {
    await expect(
      act(async (context) => {
        const project = await createProject(context, {
          name: 'אטומי',
          contractValueAmount: '1000',
          contractValueCurrency: 'ILS',
        });
        const workId = await createPrivateWork(context, {
          projectId: project.projectId,
          label: 'כישלון',
          amount: '1000',
          vatMode: 'zero',
          operationKey: randomUUID(),
        });
        const billingId = await billPrivateWork(context, {
          workId,
          amount: '100',
          issueDate: businessDate('2026-12-03'),
          operationKey: randomUUID(),
        });
        await recordPayment(context, {
          billingRecordId: billingId,
          amount: '1000000',
          paymentDate: '2026-12-03',
        });
      }),
    ).rejects.toThrow();
    const [left] = await client<{ n: string }[]>`
      select count(*)::text as n from private_works where label = 'כישלון' and organization_id = ${orgId}
    `;
    expect(Number(left?.n)).toBe(0);

    const saved = await act(async (context) => {
      const project = await createProject(context, {
        name: 'תשלום אחד',
        contractValueAmount: '1000',
        contractValueCurrency: 'ILS',
      });
      const workId = await createPrivateWork(context, {
        projectId: project.projectId,
        label: 'דירה 7',
        amount: '5000',
        vatMode: 'zero',
        operationKey: randomUUID(),
      });
      const receipt = await recordPrivateReceipt(context, {
        workId,
        amount: '2000',
        paymentDate: businessDate('2026-12-04'),
        operationKey: randomUUID(),
      });
      return { workId, billingId: receipt.billingRecordId, projectId: project.projectId };
    });
    await expect(
      act((context) =>
        collectPrivateWork(context, {
          billingRecordId: saved.billingId,
          amount: '500',
          paymentDate: businessDate('2026-12-05'),
          operationKey: randomUUID(),
        }),
      ),
    ).rejects.toThrow();
    const credit = await act(async (context) => {
      const created = await creditPrivateWork(context, {
        billingRecordId: saved.billingId,
        amount: '200',
        issueDate: businessDate('2026-12-06'),
        notes: 'תיקון',
        operationKey: randomUUID(),
      });
      await setPrivateWorkStatus(context, { workId: saved.workId, status: 'done', confirmFinancialImpact: false });
      await setPrivateWorkStatus(context, {
        workId: saved.workId,
        status: 'cancelled',
        confirmFinancialImpact: true,
      });
      return created.id;
    });
    const [creditRow] = await client<{ source_kind: string; source_id: string; client_id: string | null }[]>`
      select source_kind, source_id, client_id from billing_records where id = ${credit}
    `;
    expect(creditRow?.source_kind).toBe('private_work');
    expect(creditRow?.source_id).toBe(saved.workId);
    expect(creditRow?.client_id).toBeNull();
    const [bills] = await client<{ n: string }[]>`
      select count(*)::text as n from billing_records
      where source_id = ${saved.workId} and kind = 'invoice'
    `;
    expect(Number(bills?.n)).toBe(1);
    const afterCancel = await act((context) => getProjectFinancials(context, saved.projectId));
    expect(afterCancel.privateWorks?.agreedNet.amount === undefined || Number(afterCancel.privateWorks.agreedNet.amount) === 0).toBe(
      true,
    );
  }, 180_000);

  it('records a VAT receipt as net so the bill and the payment commit together', async () => {
    const saved = await act(async (context) => {
      const project = await createProject(context, {
        name: 'מע״מ',
        contractValueAmount: '1000',
        contractValueCurrency: 'ILS',
      });
      const workId = await createPrivateWork(context, {
        projectId: project.projectId,
        label: 'כולל מע״מ',
        amount: '1000',
        vatMode: 'exclusive',
        operationKey: randomUUID(),
      });
      return recordPrivateReceipt(context, {
        workId,
        amount: '300',
        paymentDate: businessDate('2026-12-08'),
        operationKey: randomUUID(),
      });
    });
    const [bill] = await client<{ subtotal: string; total: string; payments: string }[]>`
      select b.subtotal_amount::text as subtotal, b.total_amount::text as total, count(p.id)::text as payments
      from billing_records b
      left join payments p on p.billing_record_id = b.id
      where b.id = ${saved.billingRecordId}
      group by b.subtotal_amount, b.total_amount
    `;
    expect(Number(bill?.subtotal).toFixed(2)).toBe('300.00');
    expect(Number(bill?.total)).toBeGreaterThan(300);
    expect(Number(bill?.payments)).toBe(1);
  });
});
