import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  apBillLines,
  apBillProjectAllocations,
  apBills,
  billingRecords,
  clients,
  organizationMemberships,
  organizations,
  paymentApplications,
  payments,
  profiles,
  projects,
  vendors,
} from '@drizzle/schema';
import { seedSystemData } from '@drizzle/seed/system';
import { listBillingRecords } from '@/modules/billing';
import { assignRole, provisionOrganizationRoles } from '@/modules/rbac';
import { resolveOrgContext } from '@/modules/tenancy';
import { businessDate } from '@/shared/dates';
import { isZeroMoney, zeroMoney } from '@/shared/money';
import {
  invoicedAmountsFromLoadedRows,
  loadCollectionFactsInDateRange,
  loadOrganizationBillingRows,
  sumCollectionTripletsFromFacts,
  sumCollectionTripletsInDateRange,
  sumGrossInvoicedInDateRange,
  sumInvoicedInDateRange,
} from '@/modules/financials/data/billing.repository';
import {
  composeMonthCashFlowFromBundle,
  getMonthCashFlow,
  loadMonthCashFlowBundle,
} from '@/modules/financials/application/get-month-cash-flow';
import { loadAllPayrollCashSnapshots } from '@/modules/financials/data/month-cash-flow.repository';
import {
  getProjectCashFlowOutlook,
} from '@/modules/financials/application/get-project-cash-flow';
import { createTestDatabase, type TestDatabase } from '../../setup/database';
import { ensureMaterialsCategory } from '../../setup/cost-category-fixtures';

const MONTHS = [
  '2026-01',
  '2026-02',
  '2026-03',
  '2026-04',
  '2026-05',
  '2026-06',
  '2026-07',
  '2026-08',
  '2026-09',
  '2026-10',
  '2026-11',
  '2026-12',
] as const;

describe('dashboard read reuse keeps the original money', () => {
  let database: TestDatabase;
  let orgId: string;
  let userId: string;
  let projectId: string;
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
    userId = randomUUID();
    projectId = randomUUID();
    otherProjectId = randomUUID();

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
        name: 'Reuse Co',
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
      await db.insert(projects).values([
        {
          id: projectId,
          organizationId: orgId,
          name: 'Primary',
          status: 'active',
          currency: 'ILS',
        },
        {
          id: otherProjectId,
          organizationId: orgId,
          name: 'Other',
          status: 'active',
          currency: 'ILS',
        },
      ]);

      const clientId = randomUUID();
      await db.insert(clients).values({
        id: clientId,
        organizationId: orgId,
        name: 'Client',
      });

      const invoiceId = randomUUID();
      const partialId = randomUUID();
      const creditId = randomUUID();
      const usdId = randomUUID();
      await db.insert(billingRecords).values([
        {
          id: invoiceId,
          organizationId: orgId,
          projectId,
          clientId,
          kind: 'invoice',
          status: 'finalized',
          issueDate: '2026-01-15',
          dueDate: '2026-02-15',
          subtotalAmount: '1000.000000',
          taxAmount: '180.000000',
          totalAmount: '1180.000000',
          currency: 'ILS',
          finalizedAt: new Date('2026-01-15T00:00:00Z'),
          vatMode: 'exclusive',
        },
        {
          id: partialId,
          organizationId: orgId,
          projectId,
          clientId,
          kind: 'invoice',
          status: 'finalized',
          issueDate: '2026-02-10',
          dueDate: '2026-03-10',
          subtotalAmount: '500.000000',
          taxAmount: '90.000000',
          totalAmount: '590.000000',
          currency: 'ILS',
          finalizedAt: new Date('2026-02-10T00:00:00Z'),
          vatMode: 'exclusive',
        },
        {
          id: creditId,
          organizationId: orgId,
          projectId,
          clientId,
          kind: 'credit_note',
          status: 'finalized',
          issueDate: '2026-05-04',
          dueDate: '2026-05-04',
          subtotalAmount: '100.000000',
          taxAmount: '18.000000',
          totalAmount: '118.000000',
          currency: 'ILS',
          finalizedAt: new Date('2026-05-04T00:00:00Z'),
          vatMode: 'exclusive',
        },
        {
          id: usdId,
          organizationId: orgId,
          projectId,
          clientId,
          kind: 'invoice',
          status: 'finalized',
          issueDate: '2026-06-01',
          dueDate: '2026-06-20',
          subtotalAmount: '40.000000',
          taxAmount: '0.000000',
          totalAmount: '40.000000',
          currency: 'USD',
          finalizedAt: new Date('2026-06-01T00:00:00Z'),
          vatMode: 'zero',
        },
        {
          organizationId: orgId,
          projectId,
          clientId,
          kind: 'invoice',
          status: 'void',
          issueDate: '2026-07-01',
          dueDate: '2026-07-20',
          subtotalAmount: '999.000000',
          taxAmount: '0.000000',
          totalAmount: '999.000000',
          currency: 'ILS',
          vatMode: 'zero',
        },
      ]);

      const paidId = randomUUID();
      const partialPayId = randomUUID();
      const looseId = randomUUID();
      const voidId = randomUUID();
      const usdPayId = randomUUID();
      await db.insert(payments).values([
        {
          id: paidId,
          organizationId: orgId,
          clientId,
          amount: '1180.000000',
          amountBasis: 'gross',
          currency: 'ILS',
          paymentDate: '2026-01-20',
          status: 'recorded',
        },
        {
          id: partialPayId,
          organizationId: orgId,
          clientId,
          amount: '200.000000',
          amountBasis: 'net',
          currency: 'ILS',
          paymentDate: '2026-02-20',
          status: 'recorded',
        },
        {
          id: looseId,
          organizationId: orgId,
          clientId,
          amount: '50.000000',
          amountBasis: 'gross',
          currency: 'ILS',
          paymentDate: '2026-03-03',
          status: 'recorded',
        },
        {
          id: voidId,
          organizationId: orgId,
          clientId,
          amount: '1180.000000',
          amountBasis: 'gross',
          currency: 'ILS',
          paymentDate: '2026-04-02',
          status: 'void',
        },
        {
          id: usdPayId,
          organizationId: orgId,
          clientId,
          amount: '40.000000',
          amountBasis: 'gross',
          currency: 'USD',
          paymentDate: '2026-06-02',
          status: 'recorded',
        },
        {
          organizationId: orgId,
          clientId,
          amount: '15.000000',
          amountBasis: 'gross',
          currency: 'ILS',
          paymentDate: '2026-12-01',
          status: 'recorded',
        },
      ]);
      await db.insert(paymentApplications).values([
        {
          organizationId: orgId,
          paymentId: paidId,
          billingRecordId: invoiceId,
          appliedAmount: '1180.000000',
          currency: 'ILS',
        },
        {
          organizationId: orgId,
          paymentId: partialPayId,
          billingRecordId: partialId,
          appliedAmount: '200.000000',
          currency: 'ILS',
        },
        {
          organizationId: orgId,
          paymentId: usdPayId,
          billingRecordId: usdId,
          appliedAmount: '40.000000',
          currency: 'USD',
        },
      ]);

      const vendorId = randomUUID();
      await db.insert(vendors).values({
        id: vendorId,
        organizationId: orgId,
        name: 'Vendor',
      });
      const headerBillId = randomUUID();
      const sharedHeaderId = randomUUID();
      const otherHeaderId = randomUUID();
      await db.insert(apBills).values([
        {
          id: headerBillId,
          organizationId: orgId,
          vendorId,
          projectId,
          status: 'draft',
          billDate: '2026-12-01',
          dueDate: '2026-12-20',
          currency: 'ILS',
          totalAmount: '1000.000000',
          netAmount: '1000.000000',
          taxAmount: '0',
          grossAmount: '1000.000000',
          taxBasis: 'zero_exempt',
        },
        {
          id: sharedHeaderId,
          organizationId: orgId,
          vendorId,
          projectId,
          status: 'draft',
          billDate: '2026-12-01',
          dueDate: '2026-12-20',
          currency: 'ILS',
          totalAmount: '800.000000',
          netAmount: '800.000000',
          taxAmount: '0',
          grossAmount: '800.000000',
          taxBasis: 'zero_exempt',
        },
        {
          id: otherHeaderId,
          organizationId: orgId,
          vendorId,
          projectId: otherProjectId,
          status: 'draft',
          billDate: '2026-12-01',
          dueDate: '2026-12-20',
          currency: 'ILS',
          totalAmount: '500.000000',
          netAmount: '500.000000',
          taxAmount: '0',
          grossAmount: '500.000000',
          taxBasis: 'zero_exempt',
        },
      ]);
      const categoryId = await ensureMaterialsCategory(db, orgId);
      const line = (
        billId: string,
        amount: string,
      ) => ({
        organizationId: orgId,
        apBillId: billId,
        description: 'Line',
        unitAmount: amount,
        lineTotal: amount,
        netAmount: amount,
        taxAmount: '0',
        grossAmount: amount,
        currency: 'ILS',
        costCategoryId: categoryId,
        classificationStatus: 'classified' as const,
      });
      await db.insert(apBillLines).values([
        line(headerBillId, '1000.000000'),
        line(sharedHeaderId, '800.000000'),
        line(otherHeaderId, '500.000000'),
      ]);
      await db.execute(sql`
        update ap_bills
        set status = 'open'
        where organization_id = ${orgId}::uuid
      `);
      await db.insert(apBillProjectAllocations).values([
        {
          organizationId: orgId,
          apBillId: sharedHeaderId,
          targetType: 'project',
          projectId,
          method: 'manual_amount',
          amount: '300.000000',
          currency: 'ILS',
          status: 'applied',
        },
        {
          organizationId: orgId,
          apBillId: sharedHeaderId,
          targetType: 'project',
          projectId: otherProjectId,
          method: 'manual_amount',
          amount: '500.000000',
          currency: 'ILS',
          status: 'applied',
        },
        {
          organizationId: orgId,
          apBillId: otherHeaderId,
          targetType: 'project',
          projectId,
          method: 'manual_amount',
          amount: '200.000000',
          currency: 'ILS',
          status: 'applied',
        },
      ]);
    });
  });

  it('matches every month and the cash and project outlook on the same rows', async () => {
    await database.asUser(userId, async (tx) => {
      const context = await resolveOrgContext(tx, {
        userId,
        organizationId: orgId,
        locale: 'he-IL',
      });
      const currency = 'ILS';
      const facts = await loadCollectionFactsInDateRange(
        tx,
        orgId,
        currency,
        businessDate('2026-01-01'),
        businessDate('2026-12-31'),
      );

      for (const yearMonth of MONTHS) {
        const from = businessDate(`${yearMonth}-01`);
        const to = businessDate(yearMonth === '2026-12' ? '2026-12-06' : `${yearMonth}-28`);
        const fromSql = await sumCollectionTripletsInDateRange(tx, orgId, currency, from, to);
        const fromRows = sumCollectionTripletsFromFacts(facts, currency, from, to);
        expect(fromRows).toEqual(fromSql);
      }

      const januaryFrom = businessDate('2026-01-01');
      const januaryTo = businessDate('2026-01-31');
      const net = await sumInvoicedInDateRange(tx, orgId, currency, januaryFrom, januaryTo);
      const gross = await sumGrossInvoicedInDateRange(tx, orgId, currency, januaryFrom, januaryTo);
      const loaded = await loadOrganizationBillingRows(tx, orgId);
      const fromLoaded = invoicedAmountsFromLoadedRows(loaded, currency, januaryFrom, januaryTo);
      expect(fromLoaded.net).toEqual(net);
      expect(fromLoaded.gross).toEqual(gross);

      const mayFrom = businessDate('2026-05-01');
      const mayTo = businessDate('2026-05-31');
      const mayNet = await sumInvoicedInDateRange(tx, orgId, currency, mayFrom, mayTo);
      const mayGross = await sumGrossInvoicedInDateRange(tx, orgId, currency, mayFrom, mayTo);
      const mayLoaded = invoicedAmountsFromLoadedRows(loaded, currency, mayFrom, mayTo);
      expect(mayLoaded.net).toEqual(mayNet);
      expect(mayLoaded.gross).toEqual(mayGross);
      expect(mayNet.amount).not.toBe(mayGross.amount);

      const monthFrom = businessDate('2026-12-01');
      const monthTo = businessDate('2026-12-31');
      const direct = await getMonthCashFlow(context, {
        from: monthFrom,
        to: monthTo,
        collectionsActual: zeroMoney(currency),
      });
      const wide = await loadMonthCashFlowBundle(context, {
        from: businessDate('2026-01-01'),
        to: monthTo,
      });
      const composed = composeMonthCashFlowFromBundle(wide, {
        from: monthFrom,
        to: monthTo,
        collectionsActual: zeroMoney(currency),
      });
      expect(composed.paidActual).toEqual(direct.paidActual);
      expect(composed.expectedOutgoing).toEqual(direct.expectedOutgoing);
      expect(composed.netCash).toEqual(direct.netCash);
      expect(composed.paidLines.map((line) => line.id).sort()).toEqual(
        direct.paidLines.map((line) => line.id).sort(),
      );
      const allPayroll = await loadAllPayrollCashSnapshots(tx, orgId, currency);
      const withAllPayroll = await loadMonthCashFlowBundle(
        context,
        { from: businessDate('2026-01-01'), to: monthTo },
        { payrollSnapshots: allPayroll },
      );
      const composedAllPayroll = composeMonthCashFlowFromBundle(withAllPayroll, {
        from: monthFrom,
        to: monthTo,
        collectionsActual: zeroMoney(currency),
      });
      expect(composedAllPayroll.paidActual).toEqual(direct.paidActual);
      expect(composedAllPayroll.expectedOutgoing).toEqual(direct.expectedOutgoing);

      const outlook = await getProjectCashFlowOutlook(context, projectId);
      expect(outlook).not.toBeNull();
      const records = await listBillingRecords(context, {
        filter: 'all',
        projectId,
        limit: 5000,
      });
      const listedOutstanding = records.filter(
        (record) =>
          record.totalAmount.currency === currency && !isZeroMoney(record.outstandingAmount),
      );
      const forecastCount = outlook!.forecastBuckets.reduce((sum, bucket) => sum + bucket.count, 0);
      expect(forecastCount).toBe(listedOutstanding.length);

      expect(outlook!.outgoing.available).toBe(true);
      if (outlook!.outgoing.available) {
        const outgoing = outlook!.outgoing.forecastBuckets.reduce(
          (sum, bucket) => sum + Number(bucket.expectedOut.amount),
          0,
        );
        const count = outlook!.outgoing.forecastBuckets.reduce((sum, bucket) => sum + bucket.count, 0);
        expect(count).toBe(2);
        expect(outgoing).toBe(1800);
      }
    });
  });
});
