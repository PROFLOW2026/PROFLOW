import 'server-only';

import { and, eq, gte, lte, sql } from 'drizzle-orm';
import { apBills, apPoMatches, billingRecords, expenses, generalCostAllocationRevisions, generalCostMonths, projectActivityPeriods, projects, retentionReleases, timeEntries } from '@drizzle/schema';
import type { OrgContext } from '@/shared/auth/context';
import { businessDate, todayInTimeZone } from '@/shared/dates';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import {
  addMoney,
  fromNumericString,
  subtractMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';
import { listPaymentApplications, type PaymentApplicationRow } from '@/modules/billing';
import { computeAsOfBalancePosition, sumAsOfBalancePositions } from '@/modules/billing/domain/as-of-balances';
import { loadVendorBillPaymentFactsByIds } from '@/modules/ap';
import { listOrganizationRecognizedCostBreakdownInDateRange } from '../data/expenses.repository';
import { findLatestManagementSnapshot } from '../data/management-snapshots.repository';
import { resolveHomeLedgerStart } from './resolve-home-ledger-start';
import { resolveProjectPopulation, type ProjectPopulationRow } from '../domain/project-population';
import { loadFinancialYearBookData } from './load-financial-year-book-data';
import { getOrganizationProjectRollup } from './get-organization-project-rollup';
import {
  isMaterialEconomicCategoryKey,
  isSubcontractorEconomicCategoryKey,
} from '../domain/economic-classification';
import { loadCanonicalPayrollCashSnapshots, splitPayrollCashByClass } from './canonical-payroll-cash';
import { getOrgFinancialPolicies } from '@/modules/tenancy/application/org-financial-policies';

export interface YearSummaryMonthRow {
  readonly yearMonth: string;
  readonly recognizedCostNet: MoneyValue;
  readonly billedNet: MoneyValue | null;
  readonly collectedGross: MoneyValue | null;
  readonly cashPaidGross: MoneyValue | null;
  readonly employerCostNet: MoneyValue | null;
}

export interface YearSummaryReport {
  readonly year: number;
  readonly from: string;
  readonly to: string;
  readonly asOf: string;
  readonly recognizedCostNet: MoneyValue;
  readonly billedGross: MoneyValue;
  readonly collectedGross: MoneyValue;
  readonly creditNotesGross: MoneyValue;
  readonly clientOpeningDebt: MoneyValue;
  readonly clientTotalDebt: MoneyValue;
  readonly clientHeld: MoneyValue;
  readonly clientAvailable: MoneyValue;
  readonly clientDueNow: MoneyValue;
  readonly vendorOpeningDebt: MoneyValue;
  readonly vendorTotalDebt: MoneyValue;
  readonly vendorHeld: MoneyValue;
  readonly vendorAvailable: MoneyValue;
  readonly vendorDueNow: MoneyValue;
  readonly cashPaidGross: MoneyValue | null;
  readonly employerCostNet: MoneyValue | null;
  readonly contractProfitNet: MoneyValue | null;
  readonly privateWorksAgreedNet: MoneyValue | null;
  readonly materialsNet: MoneyValue;
  readonly laborHours: string;
  readonly laborDays: number;
  readonly advancesGross: MoneyValue;
  readonly purchasesNet: MoneyValue;
  readonly expectedCostNet: MoneyValue | null;
  readonly lifetimeRecognizedCostNet: MoneyValue;
  readonly incurredCostNet: MoneyValue;
  readonly liabilitiesNet: MoneyValue;
  readonly ownerSalaryNet: MoneyValue | null;
  readonly subcontractorsNet: MoneyValue;
  readonly generalExpensesNet: MoneyValue;
  readonly allocatedGeneralNet: MoneyValue | null;
  readonly cashFlowNet: MoneyValue | null;
  readonly clientRetentionReleased: MoneyValue;
  readonly vendorRetentionReleased: MoneyValue;
  readonly months: readonly YearSummaryMonthRow[];
  readonly startedProjectIds: readonly string[];
  readonly endedProjectIds: readonly string[];
  readonly continuingProjectIds: readonly string[];
  readonly continuingToNextYearProjectIds: readonly string[];
  readonly previousYearRecognizedCostNet: MoneyValue | null;
  readonly live: true;
  readonly snapshotSavedAt: string | null;
  readonly snapshotVersion: number | null;
  readonly snapshotChangedAfterCapture: boolean;
  readonly reconstructed: boolean;
}

function dayBefore(isoDate: string): string {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
}

async function loadRetentionReleases(context: OrgContext) {
  try {
    return await context.db
      .select({
        sourceType: retentionReleases.sourceType,
        sourceId: retentionReleases.sourceId,
        releasedOn: retentionReleases.releasedOn,
        amount: retentionReleases.amount,
        currency: retentionReleases.currency,
      })
      .from(retentionReleases)
      .where(eq(retentionReleases.organizationId, context.organizationId));
  } catch (error) {
    throw error;
  }
}

async function listAllPaymentApplications(context: OrgContext) {
  const pageSize = 500;
  const rows: PaymentApplicationRow[] = [];
  for (let offset = 0; offset < 20_000; offset += pageSize) {
    const page = await listPaymentApplications(context, { limit: pageSize, offset });
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
  throw new Error('Year summary payment applications exceeded the safe page limit');
}

async function clientBalancesAsOf(context: OrgContext, currency: string, asOf: string) {
  const canBill = hasPermission(context, PERMISSIONS.BILLING_READ);
  const billing = canBill
    ? await context.db
        .select({
          id: billingRecords.id,
          kind: billingRecords.kind,
          status: billingRecords.status,
          issueDate: billingRecords.issueDate,
          dueDate: billingRecords.dueDate,
          totalAmount: billingRecords.totalAmount,
          currency: billingRecords.currency,
          retentionAmount: billingRecords.retentionAmount,
          voidsBillingRecordId: billingRecords.voidsBillingRecordId,
        })
        .from(billingRecords)
        .where(eq(billingRecords.organizationId, context.organizationId))
    : [];
  const applications = canBill ? await listAllPaymentApplications(context) : [];
  const releases = await loadRetentionReleases(context);
  const creditsByInvoice = new Map<string, MoneyValue>();
  let creditNotesGross = zeroMoney(currency);
  for (const row of billing) {
    if (row.currency.toUpperCase() !== currency) continue;
    if (row.kind !== 'credit_note' || row.status === 'draft' || row.status === 'void') continue;
    if (row.issueDate > asOf) continue;
    const amount = fromNumericString(row.totalAmount, currency) ?? zeroMoney(currency);
    creditNotesGross = addMoney(creditNotesGross, amount);
    if (!row.voidsBillingRecordId) continue;
    creditsByInvoice.set(
      row.voidsBillingRecordId,
      addMoney(creditsByInvoice.get(row.voidsBillingRecordId) ?? zeroMoney(currency), amount),
    );
  }
  const positions = billing
    .filter((row) => row.currency.toUpperCase() === currency)
    .filter((row) => row.status !== 'draft' && row.status !== 'void')
    .filter((row) => row.kind !== 'credit_note' && row.kind !== 'retention_release')
    .filter((row) => row.issueDate <= asOf)
    .map((row) => {
      const paid = applications
        .filter(
          (payment) =>
            payment.billingRecordId === row.id &&
            payment.status !== 'void' &&
            payment.paymentDate <= asOf,
        )
        .reduce((sum, payment) => addMoney(sum, payment.amount), zeroMoney(currency));
      const released = releases
        .filter(
          (release) =>
            release.sourceType === 'billing_record' &&
            release.sourceId === row.id &&
            release.releasedOn <= asOf &&
            release.currency.toUpperCase() === currency,
        )
        .reduce(
          (sum, release) =>
            addMoney(sum, fromNumericString(release.amount, currency) ?? zeroMoney(currency)),
          zeroMoney(currency),
        );
      const originalHold = fromNumericString(row.retentionAmount, currency) ?? zeroMoney(currency);
      const heldRemainder = subtractMoney(originalHold, released);
      const heldNow = Number(heldRemainder.amount) > 0 ? heldRemainder : zeroMoney(currency);
      return computeAsOfBalancePosition({
        billedOrInvoiced: fromNumericString(row.totalAmount, currency) ?? zeroMoney(currency),
        credits: creditsByInvoice.get(row.id) ?? zeroMoney(currency),
        paymentsApplied: paid,
        retentionHeld: heldNow,
        dueDate: row.dueDate,
        asOf,
      });
    });
  const billedGross = billing
    .filter((row) => row.currency.toUpperCase() === currency)
    .filter((row) => row.status !== 'draft' && row.status !== 'void')
    .filter((row) => row.kind !== 'credit_note')
    .filter((row) => row.issueDate <= asOf)
    .reduce(
      (sum, row) => addMoney(sum, fromNumericString(row.totalAmount, currency) ?? zeroMoney(currency)),
      zeroMoney(currency),
    );
  const collectedGross = applications
    .filter((payment) => payment.status !== 'void' && payment.paymentDate <= asOf)
    .reduce((sum, payment) => addMoney(sum, payment.amount), zeroMoney(currency));
  return {
    balances: sumAsOfBalancePositions(positions, currency),
    billedGross,
    collectedGross,
    creditNotesGross,
  };
}

async function vendorBalancesAsOf(context: OrgContext, currency: string, asOf: string) {
  if (!hasPermission(context, PERMISSIONS.AP_READ)) {
    const zero = zeroMoney(currency);
    return { totalDebt: zero, held: zero, available: zero, dueNow: zero };
  }
  const bills = await context.db
    .select({
      id: apBills.id,
      billDate: apBills.billDate,
      dueDate: apBills.dueDate,
      totalAmount: apBills.totalAmount,
      currency: apBills.currency,
      status: apBills.status,
      retentionAmount: apBills.retentionAmount,
    })
    .from(apBills)
    .where(eq(apBills.organizationId, context.organizationId));
  const eligible = bills.filter(
    (bill) =>
      bill.currency.toUpperCase() === currency &&
      bill.status !== 'draft' &&
      bill.status !== 'void' &&
      bill.billDate != null &&
      bill.billDate <= asOf,
  );
  const facts = await loadVendorBillPaymentFactsByIds(
    context.db,
    context.organizationId,
    eligible.map((bill) => bill.id),
  );
  const releases = await loadRetentionReleases(context);
  const positions = eligible.map((bill) => {
    const fact = facts.get(bill.id);
    const paid = (fact?.payments ?? [])
      .filter((payment) => payment.paidAt <= asOf)
      .reduce((sum, payment) => addMoney(sum, payment.grossPaid), zeroMoney(currency));
    const credits = (fact?.credits ?? [])
      .filter((credit) => credit.creditDate <= asOf)
      .reduce((sum, credit) => addMoney(sum, credit.grossReduction), zeroMoney(currency));
    const released = releases
      .filter(
        (release) =>
          release.sourceType === 'vendor_bill' &&
          release.sourceId === bill.id &&
          release.releasedOn <= asOf &&
          release.currency.toUpperCase() === currency,
      )
      .reduce(
        (sum, release) =>
          addMoney(sum, fromNumericString(release.amount, currency) ?? zeroMoney(currency)),
        zeroMoney(currency),
      );
    const originalHold = fromNumericString(bill.retentionAmount, currency) ?? zeroMoney(currency);
    const heldRemainder = subtractMoney(originalHold, released);
    return computeAsOfBalancePosition({
      billedOrInvoiced: fromNumericString(bill.totalAmount, currency) ?? zeroMoney(currency),
      credits,
      paymentsApplied: paid,
      retentionHeld: Number(heldRemainder.amount) > 0 ? heldRemainder : zeroMoney(currency),
      dueDate: bill.dueDate,
      asOf,
    });
  });
  return sumAsOfBalancePositions(positions, currency);
}

async function sumAllocatedGeneralForYear(
  context: OrgContext,
  currency: string,
  from: string,
  yearEnd: string,
): Promise<MoneyValue> {
  const fromYm = from.slice(0, 7);
  const toYm = yearEnd.slice(0, 7);
  try {
    const revisions = await context.db
      .select({
        yearMonth: generalCostAllocationRevisions.yearMonth,
        revisionNumber: generalCostAllocationRevisions.revisionNumber,
        allocatedAmount: generalCostAllocationRevisions.allocatedAmount,
      })
      .from(generalCostAllocationRevisions)
      .where(
        and(
          eq(generalCostAllocationRevisions.organizationId, context.organizationId),
          eq(generalCostAllocationRevisions.currency, currency),
        ),
      );
    const latestByMonth = new Map<string, { revisionNumber: number; allocatedAmount: string }>();
    for (const row of revisions) {
      if (row.yearMonth < fromYm || row.yearMonth > toYm) continue;
      const current = latestByMonth.get(row.yearMonth);
      if (!current || row.revisionNumber > current.revisionNumber) {
        latestByMonth.set(row.yearMonth, {
          revisionNumber: row.revisionNumber,
          allocatedAmount: row.allocatedAmount,
        });
      }
    }
    if (latestByMonth.size > 0) {
      return [...latestByMonth.values()].reduce(
        (sum, row) => addMoney(sum, fromNumericString(row.allocatedAmount, currency) ?? zeroMoney(currency)),
        zeroMoney(currency),
      );
    }
  } catch (error) {
    const code = (error as { code?: string }).code;
    const message = String((error as { message?: string }).message ?? '');
    const missing =
      code === '42P01' ||
      code === '42703' ||
      /relation .+ does not exist/i.test(message) ||
      /column .+ does not exist/i.test(message);
    if (!missing) throw error;
  }

  const months = await context.db
    .select({
      yearMonth: generalCostMonths.yearMonth,
      allocatedAmount: generalCostMonths.allocatedAmount,
    })
    .from(generalCostMonths)
    .where(
      and(
        eq(generalCostMonths.organizationId, context.organizationId),
        eq(generalCostMonths.currency, currency),
      ),
    );
  return months
    .filter((row) => row.yearMonth >= fromYm && row.yearMonth <= toYm)
    .reduce(
      (sum, row) => addMoney(sum, fromNumericString(row.allocatedAmount, currency) ?? zeroMoney(currency)),
      zeroMoney(currency),
    );
}

export async function loadYearSummary(
  context: OrgContext,
  year: number,
  options?: { readonly from?: string; readonly to?: string },
): Promise<YearSummaryReport> {
  const currency = context.organization.baseCurrency.toUpperCase();
  const today = todayInTimeZone(context.organization.timezone);
  const { canManageWorkforceCost } = await import(
    '@/modules/workforce/application/workforce-cost-authz'
  );
  if (canManageWorkforceCost(context)) {
    const { ensureOpenCompanyLaborFreshForOrg } = await import(
      '@/modules/workforce/application/ensure-open-monthly-labor-fresh'
    );
    await ensureOpenCompanyLaborFreshForOrg(context);
  }
  const from = businessDate(options?.from ?? `${year}-01-01`);
  const yearEnd = businessDate(options?.to ?? `${year}-12-31`);
  const asOf = yearEnd < today ? yearEnd : today;
  const ledgerStart = await resolveHomeLedgerStart(context);
  const rangeFrom = from < ledgerStart ? ledgerStart : from;
  const openingAsOf = dayBefore(from);

  const costs = hasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ)
    ? await listOrganizationRecognizedCostBreakdownInDateRange(
        context.db,
        context.organizationId,
        currency,
        rangeFrom,
        asOf,
      )
    : [];
  const recognizedCostNet = costs.reduce((sum, row) => addMoney(sum, row.net), zeroMoney(currency));
  const materialsNet = costs
    .filter((row) => isMaterialEconomicCategoryKey(row.categoryKey))
    .reduce((sum, row) => addMoney(sum, row.net), zeroMoney(currency));
  const subcontractorsNet = costs
    .filter((row) => isSubcontractorEconomicCategoryKey(row.categoryKey))
    .reduce((sum, row) => addMoney(sum, row.net), zeroMoney(currency));
  const generalExpensesNet = costs
    .filter((row) => row.costFamily === 'business_overhead')
    .reduce((sum, row) => addMoney(sum, row.net), zeroMoney(currency));
  let purchasesNet = zeroMoney(currency);
  try {
    const expensePurchases = await context.db
      .select({
        netAmount: expenses.netAmount,
        currency: expenses.currency,
        expenseDate: expenses.expenseDate,
        status: expenses.status,
        archivedAt: expenses.archivedAt,
        inventoryStockPurchase: expenses.inventoryStockPurchase,
      })
      .from(expenses)
      .where(eq(expenses.organizationId, context.organizationId));
    purchasesNet = expensePurchases
      .filter(
        (row) =>
          row.status === 'finalized' &&
          row.archivedAt == null &&
          row.inventoryStockPurchase !== true &&
          row.currency.toUpperCase() === currency &&
          row.expenseDate >= rangeFrom &&
          row.expenseDate <= asOf,
      )
      .reduce(
        (sum, row) => addMoney(sum, fromNumericString(row.netAmount, currency) ?? zeroMoney(currency)),
        zeroMoney(currency),
      );
    const billPurchases = await context.db
      .select({
        id: apBills.id,
        netAmount: apBills.netAmount,
        totalAmount: apBills.totalAmount,
        currency: apBills.currency,
        billDate: apBills.billDate,
        status: apBills.status,
      })
      .from(apBills)
      .where(eq(apBills.organizationId, context.organizationId));
    const matchedBillIds = new Set(
      (
        await context.db
          .select({
            apBillId: apPoMatches.apBillId,
            expenseId: apPoMatches.expenseId,
            status: apPoMatches.status,
          })
          .from(apPoMatches)
          .where(eq(apPoMatches.organizationId, context.organizationId))
      )
        .filter((row) => row.expenseId && row.status === 'accepted')
        .map((row) => row.apBillId),
    );
    for (const bill of billPurchases) {
      if (bill.status === 'draft' || bill.status === 'void') continue;
      if (bill.currency.toUpperCase() !== currency) continue;
      if (!bill.billDate || bill.billDate < rangeFrom || bill.billDate > asOf) continue;
      if (matchedBillIds.has(bill.id)) continue;
      purchasesNet = addMoney(
        purchasesNet,
        fromNumericString(bill.netAmount ?? bill.totalAmount, currency) ?? zeroMoney(currency),
      );
    }
  } catch (error) {
    throw error;
  }

  const previousFrom = businessDate(`${year - 1}-01-01`);
  const previousTo = businessDate(`${year - 1}-12-31`);
  const previousCosts =
    hasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ) && previousTo >= ledgerStart
      ? await listOrganizationRecognizedCostBreakdownInDateRange(
          context.db,
          context.organizationId,
          currency,
          previousFrom < ledgerStart ? ledgerStart : previousFrom,
          previousTo,
        )
      : [];
  const previousYearRecognizedCostNet =
    previousCosts.length > 0
      ? previousCosts.reduce((sum, row) => addMoney(sum, row.net), zeroMoney(currency))
      : zeroMoney(currency);

  const closingClients = await clientBalancesAsOf(context, currency, asOf);
  const openingClients = await clientBalancesAsOf(context, currency, openingAsOf);
  const vendorClosing = await vendorBalancesAsOf(context, currency, asOf);
  const vendorOpening = await vendorBalancesAsOf(context, currency, openingAsOf);

  let cashPaidGross: MoneyValue | null = null;
  let employerCostNet: MoneyValue | null = null;
  const months: YearSummaryMonthRow[] = [];
  if (hasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ)) {
    try {
      const book = await loadFinancialYearBookData(context, year);
      let cash = zeroMoney(currency);
      let employer = zeroMoney(currency);
      let hasCash = false;
      let hasEmployer = false;
      for (const month of book.months) {
        months.push({
          yearMonth: month.period.yearMonth,
          recognizedCostNet: month.summary.recognizedCostNet ?? zeroMoney(currency),
          billedNet: month.summary.netInvoiced,
          collectedGross: month.summary.grossCollected,
          cashPaidGross: month.summary.cashPaidGross,
          employerCostNet: month.summary.employerCostNet,
        });
        if (month.summary.cashPaidGross) {
          cash = addMoney(cash, month.summary.cashPaidGross);
          hasCash = true;
        }
        if (month.summary.employerCostNet) {
          employer = addMoney(employer, month.summary.employerCostNet);
          hasEmployer = true;
        }
      }
      cashPaidGross = hasCash ? cash : zeroMoney(currency);
      employerCostNet = hasEmployer ? employer : zeroMoney(currency);
    } catch (error) {
      throw error;
    }
  }

  let contractProfitNet: MoneyValue | null = null;
  let privateWorksAgreedNet: MoneyValue | null = null;
  let expectedCostNet: MoneyValue | null = null;
  let allocatedGeneralNet: MoneyValue | null = null;
  if (hasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ)) {
    try {
      const rollup = await getOrganizationProjectRollup(context, {});
      const contract = rollup.eligibleRows.reduce(
        (sum, row) => (row.currentContract ? addMoney(sum, row.currentContract) : sum),
        zeroMoney(currency),
      );
      contractProfitNet = subtractMoney(contract, recognizedCostNet);
      expectedCostNet = rollup.eligibleRows.reduce(
        (sum, row) => (row.estimatedFinalCost ? addMoney(sum, row.estimatedFinalCost) : sum),
        zeroMoney(currency),
      );
      allocatedGeneralNet = await sumAllocatedGeneralForYear(context, currency, from, yearEnd);
      if (hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ)) {
        privateWorksAgreedNet = rollup.eligibleRows.reduce(
          (sum, row) => (row.privateAgreedNet ? addMoney(sum, row.privateAgreedNet) : sum),
          zeroMoney(currency),
        );
      }
    } catch (error) {
      throw error;
    }
  }

  let laborHours = '0';
  let laborDays = 0;
  if (hasPermission(context, PERMISSIONS.WORKFORCE_READ)) {
    try {
      const [labor] = await context.db
        .select({
          hours: sql<string>`coalesce(sum(${timeEntries.hours}), 0)::text`,
          days: sql<number>`count(distinct ${timeEntries.workDate})::int`,
        })
        .from(timeEntries)
        .where(
          and(
            eq(timeEntries.organizationId, context.organizationId),
            gte(timeEntries.workDate, rangeFrom),
            lte(timeEntries.workDate, asOf),
          ),
        );
      laborHours = labor?.hours ?? '0';
      laborDays = labor?.days ?? 0;
    } catch (error) {
      throw error;
    }
  }

  const advancesGross = hasPermission(context, PERMISSIONS.BILLING_READ)
    ? (
        await context.db
          .select({
            kind: billingRecords.kind,
            status: billingRecords.status,
            issueDate: billingRecords.issueDate,
            totalAmount: billingRecords.totalAmount,
            currency: billingRecords.currency,
          })
          .from(billingRecords)
          .where(eq(billingRecords.organizationId, context.organizationId))
      )
        .filter(
          (row) =>
            row.kind === 'advance' &&
            row.status !== 'draft' &&
            row.status !== 'void' &&
            row.currency.toUpperCase() === currency &&
            row.issueDate >= rangeFrom &&
            row.issueDate <= asOf,
        )
        .reduce(
          (sum, row) => addMoney(sum, fromNumericString(row.totalAmount, currency) ?? zeroMoney(currency)),
          zeroMoney(currency),
        )
    : zeroMoney(currency);

  const lifetimeCosts = hasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ)
    ? await listOrganizationRecognizedCostBreakdownInDateRange(
        context.db,
        context.organizationId,
        currency,
        ledgerStart,
        today,
      )
    : [];
  const lifetimeRecognizedCostNet = lifetimeCosts.reduce(
    (sum, row) => addMoney(sum, row.net),
    zeroMoney(currency),
  );

  const projectRows = await context.db
    .select({
      id: projects.id,
      status: projects.status,
      archivedAt: projects.archivedAt,
      startDate: projects.startDate,
      actualEndDate: projects.actualEndDate,
    })
    .from(projects)
    .where(eq(projects.organizationId, context.organizationId));

  const populationRows: ProjectPopulationRow[] = projectRows.map((row) => ({
    id: row.id,
    status: row.status,
    archivedAt: row.archivedAt,
    startDate: row.startDate,
    actualEndDate: row.actualEndDate,
    hasFinancialHistory: true,
  }));
  const resultIds = new Set(resolveProjectPopulation(populationRows, 'business_results'));
  let activityRows: {
    projectId: string;
    startedOn: string | null;
    executionCompletedOn: string | null;
    missingEndDate: boolean;
  }[] = [];
  try {
    activityRows = await context.db
      .select({
        projectId: projectActivityPeriods.projectId,
        startedOn: projectActivityPeriods.startedOn,
        executionCompletedOn: projectActivityPeriods.executionCompletedOn,
        missingEndDate: projectActivityPeriods.missingEndDate,
      })
      .from(projectActivityPeriods)
      .where(eq(projectActivityPeriods.organizationId, context.organizationId));
  } catch (error) {
    const code = (error as { code?: string }).code;
    const message = String((error as { message?: string }).message ?? '');
    const missing =
      code === '42P01' ||
      code === '42703' ||
      /relation .+ does not exist/i.test(message) ||
      /column .+ does not exist/i.test(message);
    if (!missing) throw error;
  }
  const cyclesByProject = new Map<string, typeof activityRows>();
  for (const row of activityRows) {
    const list = cyclesByProject.get(row.projectId) ?? [];
    list.push(row);
    cyclesByProject.set(row.projectId, list);
  }
  const cycleActiveAfterYear = (
    cycle: (typeof activityRows)[number],
    yearEndDate: string,
  ): boolean => {
    if (!cycle.startedOn || cycle.startedOn > yearEndDate) return false;
    if (cycle.missingEndDate || !cycle.executionCompletedOn) return true;
    return cycle.executionCompletedOn > yearEndDate;
  };

  const startedProjectIds = projectRows
    .filter((row) => {
      if (!resultIds.has(row.id)) return false;
      const cycles = cyclesByProject.get(row.id) ?? [];
      if (cycles.some((cycle) => cycle.startedOn && cycle.startedOn >= from && cycle.startedOn <= yearEnd)) {
        return true;
      }
      return Boolean(row.startDate && row.startDate >= from && row.startDate <= yearEnd);
    })
    .map((row) => row.id);
  const endedProjectIds = projectRows
    .filter((row) => {
      if (!resultIds.has(row.id)) return false;
      const cycles = cyclesByProject.get(row.id) ?? [];
      if (cycles.length > 0) {
        return cycles.some(
          (cycle) =>
            !cycle.missingEndDate &&
            cycle.executionCompletedOn &&
            cycle.executionCompletedOn >= from &&
            cycle.executionCompletedOn <= yearEnd,
        );
      }
      return Boolean(row.actualEndDate && row.actualEndDate >= from && row.actualEndDate <= yearEnd);
    })
    .map((row) => row.id);
  const continuingProjectIds = projectRows
    .filter((row) => {
      if (!resultIds.has(row.id)) return false;
      const cycles = cyclesByProject.get(row.id) ?? [];
      if (cycles.length > 0) {
        const startedBefore = cycles.some((cycle) => cycle.startedOn && cycle.startedOn < from);
        const activeAfterYear = cycles.some((cycle) => cycleActiveAfterYear(cycle, yearEnd));
        return startedBefore && activeAfterYear;
      }
      const startedBefore = !row.startDate || row.startDate < from;
      const endsAfter = !row.actualEndDate || row.actualEndDate > yearEnd;
      return startedBefore && endsAfter;
    })
    .map((row) => row.id);
  const continuingToNextYearProjectIds = projectRows
    .filter((row) => {
      if (!resultIds.has(row.id)) return false;
      const cycles = cyclesByProject.get(row.id) ?? [];
      if (cycles.length > 0) {
        return cycles.some((cycle) => cycleActiveAfterYear(cycle, yearEnd));
      }
      const startedByYearEnd = !row.startDate || row.startDate <= yearEnd;
      const openAfterYear = !row.actualEndDate || row.actualEndDate > yearEnd;
      return startedByYearEnd && openAfterYear;
    })
    .map((row) => row.id);

  const releases = await loadRetentionReleases(context);
  const clientRetentionReleased = releases
    .filter(
      (release) =>
        release.sourceType === 'billing_record' &&
        release.releasedOn >= rangeFrom &&
        release.releasedOn <= asOf &&
        release.currency.toUpperCase() === currency,
    )
    .reduce(
      (sum, release) =>
        addMoney(sum, fromNumericString(release.amount, currency) ?? zeroMoney(currency)),
      zeroMoney(currency),
    );
  const vendorRetentionReleased = releases
    .filter(
      (release) =>
        release.sourceType === 'vendor_bill' &&
        release.releasedOn >= rangeFrom &&
        release.releasedOn <= asOf &&
        release.currency.toUpperCase() === currency,
    )
    .reduce(
      (sum, release) =>
        addMoney(sum, fromNumericString(release.amount, currency) ?? zeroMoney(currency)),
      zeroMoney(currency),
    );

  let ownerSalaryNet: MoneyValue | null = null;
  if (hasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ)) {
    try {
      const policies = await getOrgFinancialPolicies(context);
      const snapshots = await loadCanonicalPayrollCashSnapshots(
        context.db,
        context.organizationId,
        currency,
        { salaryPaymentDay: policies.salaryPaymentDay, from: rangeFrom, to: asOf },
      );
      ownerSalaryNet = splitPayrollCashByClass(snapshots, currency).ownerPaid;
    } catch (error) {
      throw error;
    }
  }

  const cashFlowNet =
    cashPaidGross != null
      ? subtractMoney(closingClients.collectedGross, cashPaidGross)
      : null;

  const snapshot = await findLatestManagementSnapshot(
    context.db,
    context.organizationId,
    'year_summary',
    String(year),
    { canReadPrivateWorks: hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ) },
  );
  const snapshotSavedAt = snapshot?.capturedAt?.toISOString() ?? null;
  const rawSnapshotPayload = snapshot?.payload as
    | {
        recognizedCostNet?: { amount?: string };
        privateWorksAgreedNet?: unknown;
      }
    | undefined;
  const snapshotPayload =
    rawSnapshotPayload && !hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ)
      ? { ...rawSnapshotPayload, privateWorksAgreedNet: null }
      : rawSnapshotPayload;
  const snapshotChangedAfterCapture =
    snapshotSavedAt != null &&
    snapshotPayload?.recognizedCostNet?.amount != null &&
    snapshotPayload.recognizedCostNet.amount !== recognizedCostNet.amount;

  return {
    year,
    from: rangeFrom,
    to: asOf,
    asOf,
    recognizedCostNet,
    billedGross: closingClients.billedGross,
    collectedGross: closingClients.collectedGross,
    creditNotesGross: closingClients.creditNotesGross,
    clientOpeningDebt: openingClients.balances.totalDebt,
    clientTotalDebt: closingClients.balances.totalDebt,
    clientHeld: closingClients.balances.held,
    clientAvailable: closingClients.balances.available,
    clientDueNow: closingClients.balances.dueNow,
    vendorOpeningDebt: vendorOpening.totalDebt,
    vendorTotalDebt: vendorClosing.totalDebt,
    vendorHeld: vendorClosing.held,
    vendorAvailable: vendorClosing.available,
    vendorDueNow: vendorClosing.dueNow,
    cashPaidGross,
    employerCostNet,
    contractProfitNet,
    privateWorksAgreedNet,
    materialsNet,
    laborHours,
    laborDays,
    advancesGross,
    purchasesNet,
    expectedCostNet,
    lifetimeRecognizedCostNet,
    incurredCostNet: purchasesNet,
    liabilitiesNet: vendorClosing.totalDebt,
    ownerSalaryNet,
    subcontractorsNet,
    generalExpensesNet,
    allocatedGeneralNet,
    cashFlowNet,
    clientRetentionReleased,
    vendorRetentionReleased,
    months,
    startedProjectIds,
    endedProjectIds,
    continuingProjectIds,
    continuingToNextYearProjectIds,
    previousYearRecognizedCostNet,
    live: true,
    snapshotSavedAt,
    snapshotVersion: snapshot?.version ?? null,
    snapshotChangedAfterCapture,
    reconstructed: snapshotSavedAt == null,
  };
}
