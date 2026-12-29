/**
 * Display-only VAT addons for dashboard recognized-cost cards.
 * Primary NET metrics stay unchanged. Salary/labor contributes zero VAT.
 */

import { and, eq, inArray, isNull } from 'drizzle-orm';
import { apBillProjectAllocations, apBills, expenseAllocations, expenses } from '@drizzle/schema';
import {
  areApBillProjectAllocationsAvailable,
  billNetForGeneralRemainder,
  creditActualReductionAmounts,
  listActiveCreditActualReductionsForBills,
  splitVendorBillGeneralRemainder,
} from '@/modules/ap';
import { RECOGNIZED_VENDOR_BILL_STATUSES } from '@/modules/ap/domain/vendor-cost-recognition';
import {
  recognizedExpenseGrossInYearMonth,
  recognizedExpenseNetInYearMonth,
} from '@/modules/expenses/domain/installment-payment-recognition';
import type { OrgContext } from '@/shared/auth/context';
import {
  addMoney,
  fromNumericString,
  isZeroMoney,
  roundMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';
import { loadRecognizedVendorBillsForProjects } from '../data/committed-costs.repository';
import {
  listUnallocatedExpenseContributionsForYearMonths,
  loadExpensePaymentRecognitionFieldsByIds,
} from '../data/expenses.repository';
import { isAllocationIntentSchemaReady } from '../data/allocation-intent-schema';
import { buildGeneralCostExpenseCorrectionFilters } from '../data/auto-pool-expense-eligibility';
import { listPersistedGeneralCostYearMonths } from '../data/general-cost-months.repository';
import { loadCachedExpenseContributionsForProjects } from './financials-request-load-cache';
import {
  applyLinkedExpenseDeductionsToContributions,
  applyPartialMatchPolicyToRecognizedVendorRollup,
} from '../domain/expense-ap-dedup';
import { shouldExcludeLaborExpenseForWorkforce } from '../domain/labor-expense-integrity';
import {
  grossFromNetShare,
  vatAddonFromNetGross,
} from '../domain/recognized-cost-gross';
import type { ProjectExpenseContribution } from '../domain/cost-aggregation';

export interface DashboardRecognizedVatAddon {
  readonly projectVat: MoneyValue;
  readonly overheadVat: MoneyValue;
  readonly generalVat: MoneyValue;
  readonly unallocatedVat: MoneyValue;
}

function addVat(
  total: MoneyValue,
  netAmount: string,
  grossAmount: string | null | undefined,
  currency: string,
): MoneyValue {
  const net = fromNumericString(netAmount, currency);
  if (!net) return total;
  const gross = fromNumericString(grossAmount ?? netAmount, currency) ?? net;
  return addMoney(total, vatAddonFromNetGross(net, gross));
}

function contributionIncludedInActual(line: ProjectExpenseContribution): boolean {
  return !shouldExcludeLaborExpenseForWorkforce({
    isLaborCategory: line.isLaborCategory ?? false,
    categoryKey: line.categoryKey,
    projectId: line.projectId ?? null,
    hasWorkforceData: false,
  });
}

async function sumProjectRecognizedVat(
  context: OrgContext,
  projectIds: readonly string[],
  currency: string,
  canReadExpenses: boolean,
  canReadAp: boolean,
): Promise<{ projectVat: MoneyValue; overheadVat: MoneyValue }> {
  let projectVat = zeroMoney(currency);
  let overheadVat = zeroMoney(currency);
  if (projectIds.length === 0) return { projectVat, overheadVat };

  const contributions = canReadExpenses
    ? await loadCachedExpenseContributionsForProjects(
        context.db,
        context.organizationId,
        projectIds,
      )
    : [];
  const vendorByProject = canReadAp
    ? await loadRecognizedVendorBillsForProjects(
        context.db,
        context.organizationId,
        projectIds,
        currency,
      )
    : new Map();

  const contributionsByProject = new Map<string, ProjectExpenseContribution[]>();
  for (const line of contributions) {
    if (!line.projectId) continue;
    const list = contributionsByProject.get(line.projectId) ?? [];
    list.push(line);
    contributionsByProject.set(line.projectId, list);
  }

  const recognizedBillIds = new Set<string>();
  for (const projectId of projectIds) {
    const rawVendor = vendorByProject.get(projectId) ?? null;
    const vendor = rawVendor
      ? applyPartialMatchPolicyToRecognizedVendorRollup(rawVendor, {
          currency,
          expenseContributions: contributionsByProject.get(projectId) ?? [],
        })
      : null;
    const expensesForActual = applyLinkedExpenseDeductionsToContributions(
      contributionsByProject.get(projectId) ?? [],
      vendor?.linkedExpenseDeductions ?? new Map(),
    );
    for (const line of expensesForActual) {
      if (line.currency.toUpperCase() !== currency.toUpperCase()) continue;
      if (!contributionIncludedInActual(line)) continue;
      projectVat = addVat(projectVat, line.amount, line.grossAmount, currency);
      if (line.costFamily === 'business_overhead' || line.costFamily === 'shared') {
        overheadVat = addVat(overheadVat, line.amount, line.grossAmount, currency);
      }
    }
    if (!vendor) continue;
    for (const billId of vendor.recognizedBillIds) recognizedBillIds.add(billId);
  }

  if (recognizedBillIds.size === 0) {
    return { projectVat: roundMoney(projectVat), overheadVat: roundMoney(overheadVat) };
  }

  const billRows = await context.db
    .select({
      id: apBills.id,
      netAmount: apBills.netAmount,
      grossAmount: apBills.grossAmount,
      currency: apBills.currency,
    })
    .from(apBills)
    .where(
      and(
        eq(apBills.organizationId, context.organizationId),
        inArray(apBills.id, [...recognizedBillIds]),
      ),
    );
  const billsById = new Map(billRows.map((row) => [row.id, row]));

  for (const projectId of projectIds) {
    const rawVendor = vendorByProject.get(projectId) ?? null;
    if (!rawVendor) continue;
    const vendor = applyPartialMatchPolicyToRecognizedVendorRollup(rawVendor, {
      currency,
      expenseContributions: contributionsByProject.get(projectId) ?? [],
    });
    for (let index = 0; index < vendor.recognizedBillIds.length; index += 1) {
      const billId = vendor.recognizedBillIds[index]!;
      const sliceNet = vendor.billAmounts[index];
      const bill = billsById.get(billId);
      if (!sliceNet || !bill || bill.currency.toUpperCase() !== currency.toUpperCase()) continue;
      const sliceGross = grossFromNetShare(sliceNet, bill.netAmount, bill.grossAmount, currency);
      projectVat = addVat(projectVat, sliceNet, sliceGross, currency);
    }
  }

  return { projectVat: roundMoney(projectVat), overheadVat: roundMoney(overheadVat) };
}

async function sumUnallocatedExpenseVat(
  context: OrgContext,
  currency: string,
  yearMonths: readonly string[],
): Promise<MoneyValue> {
  if (yearMonths.length === 0) return zeroMoney(currency);
  const rows = await listUnallocatedExpenseContributionsForYearMonths(
    context.db,
    context.organizationId,
    currency,
    yearMonths,
  );
  const fieldsById = await loadExpensePaymentRecognitionFieldsByIds(
    context.db,
    context.organizationId,
    [...new Set(rows.map((row) => row.expenseId))],
  );
  let vat = zeroMoney(currency);
  for (const row of rows) {
    if (shouldExcludeLaborExpenseForWorkforce({
      categoryKey: row.costCategoryKey,
      projectId: null,
      hasWorkforceData: false,
    })) {
      continue;
    }
    const fields = fieldsById.get(row.expenseId);
    const parentNet = fields?.netAmount ?? row.netContribution;
    const gross = grossFromNetShare(row.netContribution, parentNet, row.grossAmount, currency);
    vat = addVat(vat, row.netContribution, gross, currency);
  }
  return roundMoney(vat);
}

async function sumAutoPoolExpenseVat(
  context: OrgContext,
  currency: string,
  yearMonths: readonly string[],
): Promise<MoneyValue> {
  if (yearMonths.length === 0) return zeroMoney(currency);
  if (!(await isAllocationIntentSchemaReady(context.db))) return zeroMoney(currency);
  const rows = await context.db
    .select({
      expenseId: expenses.id,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, context.organizationId),
        eq(expenses.currency, currency),
        eq(expenses.status, 'finalized'),
        isNull(expenses.archivedAt),
        eq(expenses.inventoryStockPurchase, false),
        isNull(expenses.projectId),
        eq(expenses.allocationIntent, 'auto_pool'),
        ...buildGeneralCostExpenseCorrectionFilters(context.organizationId),
      ),
    );
  const fieldsById = await loadExpensePaymentRecognitionFieldsByIds(
    context.db,
    context.organizationId,
    rows.map((row) => row.expenseId),
  );
  let vat = zeroMoney(currency);
  for (const fields of fieldsById.values()) {
    for (const yearMonth of yearMonths) {
      const net = recognizedExpenseNetInYearMonth(fields, yearMonth);
      const gross = recognizedExpenseGrossInYearMonth(fields, yearMonth);
      if (!net || isZeroMoney(net)) continue;
      vat = addMoney(vat, vatAddonFromNetGross(net, gross ?? net));
    }
  }
  return roundMoney(vat);
}

async function sumCompanyOnlyExpenseVat(
  context: OrgContext,
  currency: string,
  yearMonths: readonly string[],
): Promise<MoneyValue> {
  if (yearMonths.length === 0) return zeroMoney(currency);
  if (!(await isAllocationIntentSchemaReady(context.db))) return zeroMoney(currency);
  const companyRows = await context.db
    .select({
      expenseId: expenses.id,
      netAmount: expenses.netAmount,
      grossAmount: expenses.grossAmount,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, context.organizationId),
        eq(expenses.currency, currency),
        eq(expenses.status, 'finalized'),
        isNull(expenses.archivedAt),
        eq(expenses.inventoryStockPurchase, false),
        isNull(expenses.projectId),
        eq(expenses.allocationIntent, 'company_only'),
        ...buildGeneralCostExpenseCorrectionFilters(context.organizationId),
      ),
    );
  const overheadRows = await context.db
    .select({
      expenseId: expenses.id,
      amount: expenseAllocations.amount,
      netAmount: expenses.netAmount,
      grossAmount: expenses.grossAmount,
    })
    .from(expenseAllocations)
    .innerJoin(expenses, eq(expenses.id, expenseAllocations.expenseId))
    .where(
      and(
        eq(expenseAllocations.organizationId, context.organizationId),
        eq(expenses.currency, currency),
        eq(expenses.status, 'finalized'),
        isNull(expenses.archivedAt),
        eq(expenseAllocations.targetType, 'overhead'),
        ...buildGeneralCostExpenseCorrectionFilters(context.organizationId),
      ),
    );

  const fieldsById = await loadExpensePaymentRecognitionFieldsByIds(
    context.db,
    context.organizationId,
    [
      ...new Set([
        ...companyRows.map((row) => row.expenseId),
        ...overheadRows.map((row) => row.expenseId),
      ]),
    ],
  );

  let vat = zeroMoney(currency);
  for (const row of companyRows) {
    const fields = fieldsById.get(row.expenseId);
    if (!fields) continue;
    for (const yearMonth of yearMonths) {
      const net = recognizedExpenseNetInYearMonth(fields, yearMonth);
      const gross = recognizedExpenseGrossInYearMonth(fields, yearMonth);
      if (!net || isZeroMoney(net)) continue;
      vat = addMoney(vat, vatAddonFromNetGross(net, gross ?? net));
    }
  }
  for (const row of overheadRows) {
    const fields = fieldsById.get(row.expenseId);
    if (!fields) continue;
    for (const yearMonth of yearMonths) {
      const monthNet = recognizedExpenseNetInYearMonth(fields, yearMonth);
      if (!monthNet) continue;
      const recognizedShareNet = grossFromNetShare(
        monthNet.amount,
        row.netAmount,
        row.amount,
        currency,
      );
      if (isZeroMoney(fromNumericString(recognizedShareNet, currency) ?? zeroMoney(currency))) {
        continue;
      }
      const recognizedShareGross = grossFromNetShare(
        recognizedShareNet,
        row.netAmount,
        row.grossAmount,
        currency,
      );
      vat = addVat(vat, recognizedShareNet, recognizedShareGross, currency);
    }
  }
  return roundMoney(vat);
}

async function sumApGeneralRemainderVat(
  context: OrgContext,
  currency: string,
): Promise<MoneyValue> {
  const billRows = await context.db
    .select({
      id: apBills.id,
      projectId: apBills.projectId,
      netAmount: apBills.netAmount,
      grossAmount: apBills.grossAmount,
      totalAmount: apBills.totalAmount,
      currency: apBills.currency,
    })
    .from(apBills)
    .where(
      and(
        eq(apBills.organizationId, context.organizationId),
        inArray(apBills.status, [...RECOGNIZED_VENDOR_BILL_STATUSES]),
        isNull(apBills.archivedAt),
        eq(apBills.currency, currency),
      ),
    );
  if (billRows.length === 0) return zeroMoney(currency);

  const useAllocations = areApBillProjectAllocationsAvailable();
  const projectAmountsByBill = new Map<string, string[]>();
  const billsWithAnyApplied = new Set<string>();
  const billsWithProjectApplied = new Set<string>();
  if (useAllocations) {
    const allocationRows = await context.db
      .select({
        apBillId: apBillProjectAllocations.apBillId,
        projectId: apBillProjectAllocations.projectId,
        amount: apBillProjectAllocations.amount,
        currency: apBillProjectAllocations.currency,
        targetType: apBillProjectAllocations.targetType,
      })
      .from(apBillProjectAllocations)
      .where(
        and(
          eq(apBillProjectAllocations.organizationId, context.organizationId),
          inArray(
            apBillProjectAllocations.apBillId,
            billRows.map((row) => row.id),
          ),
          eq(apBillProjectAllocations.status, 'applied'),
        ),
      );
    for (const row of allocationRows) {
      if (row.currency.toUpperCase() !== currency.toUpperCase()) continue;
      billsWithAnyApplied.add(row.apBillId);
      if (row.targetType === 'project' && row.projectId) {
        billsWithProjectApplied.add(row.apBillId);
        const list = projectAmountsByBill.get(row.apBillId) ?? [];
        list.push(row.amount);
        projectAmountsByBill.set(row.apBillId, list);
      }
    }
  }

  const creditsByBill = await listActiveCreditActualReductionsForBills(
    context.db,
    context.organizationId,
    billRows.map((row) => row.id),
  );

  let vat = zeroMoney(currency);
  for (const row of billRows) {
    const split = splitVendorBillGeneralRemainder({
      currency: row.currency,
      projectId: row.projectId,
      billNetAmount: billNetForGeneralRemainder(row),
      creditActualReductions: creditActualReductionAmounts(creditsByBill.get(row.id) ?? []),
      appliedProjectAllocationAmounts: projectAmountsByBill.get(row.id) ?? [],
      hasAppliedAllocationLines: billsWithAnyApplied.has(row.id),
      hasAppliedProjectAllocationLines: billsWithProjectApplied.has(row.id),
    });
    if (isZeroMoney(split.remainder)) continue;
    const remainderGross = grossFromNetShare(
      split.remainder.amount,
      row.netAmount,
      row.grossAmount,
      currency,
    );
    vat = addVat(vat, split.remainder.amount, remainderGross, currency);
  }
  return roundMoney(vat);
}

export async function loadDashboardRecognizedVatAddon(
  context: OrgContext,
  input: {
    readonly projectIds: readonly string[];
    readonly currency: string;
    readonly canReadExpenses: boolean;
    readonly canReadAp: boolean;
    readonly includeGeneral: boolean;
  },
): Promise<DashboardRecognizedVatAddon> {
  const currency = input.currency.toUpperCase();
  const project = await sumProjectRecognizedVat(
    context,
    input.projectIds,
    currency,
    input.canReadExpenses,
    input.canReadAp,
  );

  let generalVat = zeroMoney(currency);
  let unallocatedVat = zeroMoney(currency);
  if (input.includeGeneral) {
    const yearMonths = await listPersistedGeneralCostYearMonths(
      context.db,
      context.organizationId,
      currency,
    );
    if (input.canReadExpenses) {
      unallocatedVat = await sumUnallocatedExpenseVat(context, currency, yearMonths);
      generalVat = addMoney(generalVat, await sumAutoPoolExpenseVat(context, currency, yearMonths));
      generalVat = addMoney(
        generalVat,
        await sumCompanyOnlyExpenseVat(context, currency, yearMonths),
      );
    }
    if (input.canReadAp) {
      generalVat = addMoney(generalVat, await sumApGeneralRemainderVat(context, currency));
    }
  }

  return {
    projectVat: project.projectVat,
    overheadVat: project.overheadVat,
    generalVat: roundMoney(generalVat),
    unallocatedVat,
  };
}

export async function sumApOutstandingNet(
  context: OrgContext,
  bills: readonly { billId: string; outstanding: string; currency: string }[],
  currency: string,
): Promise<MoneyValue | null> {
  if (bills.length === 0) return null;
  const rows = await context.db
    .select({
      id: apBills.id,
      netAmount: apBills.netAmount,
      grossAmount: apBills.grossAmount,
    })
    .from(apBills)
    .where(
      and(
        eq(apBills.organizationId, context.organizationId),
        inArray(
          apBills.id,
          bills.map((bill) => bill.billId),
        ),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  let total = zeroMoney(currency);
  for (const bill of bills) {
    if (bill.currency.toUpperCase() !== currency.toUpperCase()) continue;
    const stored = byId.get(bill.billId);
    const outstandingNet = stored
      ? grossFromNetShare(bill.outstanding, stored.grossAmount, stored.netAmount, currency)
      : bill.outstanding;
    const amount = fromNumericString(outstandingNet, currency);
    if (amount) total = addMoney(total, amount);
  }
  return roundMoney(total);
}
