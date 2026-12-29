import { and, eq, inArray, isNull } from 'drizzle-orm';
import { apBillProjectAllocations, apBills } from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';
import { isAllocationIntentSchemaReady } from '@/modules/financials';
import { ValidationError } from '@/shared/errors';
import { isPositiveMoney, isZeroMoney, money, zeroMoney } from '@/shared/money';
import { loadVendorBillPaymentFactsByIds } from './vendor-bill-payment-recognition.repository';
import {
  recognizedVendorBillNetInYearMonth,
  recognizedVendorBillNetThrough,
  scaleAmountByRecognizedShare,
} from '../domain/vendor-bill-payment-recognition';
import { areApBillProjectAllocationsAvailable } from '../domain/vendor-bill-project-attribution';
import {
  apBillNotStockPurchaseSql,
  apBillStockLineNetSql,
  operatingSliceAfterStockLines,
} from '../domain/inventory-stock-purchase';
import { RECOGNIZED_VENDOR_BILL_STATUSES } from '../domain/vendor-cost-recognition';
import {
  billNetForGeneralRemainder,
  sumVendorBillGeneralRemainders,
  type VendorBillGeneralRemainderBuckets,
  type VendorBillGeneralRemainderInput,
} from '../domain/vendor-general-remainder';

const YEAR_MONTH_RE = /^([0-9]{4})-(0[1-9]|1[0-2])$/;

function yearMonthBillDateBounds(yearMonth: string): { startDate: string; endDate: string } {
  const trimmed = yearMonth.trim();
  if (!YEAR_MONTH_RE.test(trimmed)) {
    throw new ValidationError(
      [{ path: 'yearMonth', message: 'Expected YYYY-MM' }],
      'Invalid year-month',
    );
  }
  const [yearPart, monthPart] = trimmed.split('-');
  const lastDay = new Date(Date.UTC(Number(yearPart), Number(monthPart), 0)).getUTCDate();
  return {
    startDate: `${trimmed}-01`,
    endDate: `${trimmed}-${String(lastDay).padStart(2, '0')}`,
  };
}

function emptyBuckets(currency: string): VendorBillGeneralRemainderBuckets {
  const zero = zeroMoney(currency.toUpperCase());
  return {
    remainderFromUnderAllocatedBills: zero,
    remainderFromUnderAllocatedBillsCompanyOnly: zero,
    remainderFromNullProjectBills: zero,
    totalGeneralRemainder: zero,
  };
}

/**
 * Batch-load recognized AP general remainder for Company Actual.
 *
 * Excludes draft/void. Optional `yearMonth` filters `bill_date` (inclusive).
 * No N+1: bills, applied allocations, and credit reductions are each one query.
 */
export async function sumRecognizedApGeneralRemainders(
  db: DbExecutor,
  organizationId: string,
  currency: string,
  yearMonth?: string,
): Promise<VendorBillGeneralRemainderBuckets> {
  const normalized = currency.toUpperCase();
  if (yearMonth) yearMonthBillDateBounds(yearMonth);

  const schemaReady = await isAllocationIntentSchemaReady(db);
  const billRows = await db
    .select({
      id: apBills.id,
      projectId: apBills.projectId,
      netAmount: apBills.netAmount,
      grossAmount: apBills.grossAmount,
      totalAmount: apBills.totalAmount,
      currency: apBills.currency,
      stockLineNet: apBillStockLineNetSql(),
      ...(schemaReady ? { remainderAllocationIntent: apBills.remainderAllocationIntent } : {}),
    })
    .from(apBills)
    .where(
      and(
        eq(apBills.organizationId, organizationId),
        inArray(apBills.status, [...RECOGNIZED_VENDOR_BILL_STATUSES]),
        isNull(apBills.archivedAt),
        apBillNotStockPurchaseSql(),
        eq(apBills.currency, normalized),
      ),
    );

  if (billRows.length === 0) return emptyBuckets(normalized);

  const useAllocations = areApBillProjectAllocationsAvailable();
  const projectAmountsByBill = new Map<string, string[]>();
  const billsWithAnyApplied = new Set<string>();
  const billsWithProjectApplied = new Set<string>();

  if (useAllocations) {
    const allocationRows = await db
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
          eq(apBillProjectAllocations.organizationId, organizationId),
          inArray(
            apBillProjectAllocations.apBillId,
            billRows.map((row) => row.id),
          ),
          eq(apBillProjectAllocations.status, 'applied'),
        ),
      );

    for (const row of allocationRows) {
      if (row.currency.toUpperCase() !== normalized) continue;
      billsWithAnyApplied.add(row.apBillId);
      if (row.targetType === 'project' && row.projectId) {
        billsWithProjectApplied.add(row.apBillId);
        const list = projectAmountsByBill.get(row.apBillId) ?? [];
        list.push(row.amount);
        projectAmountsByBill.set(row.apBillId, list);
      }
    }
  }

  const paymentFacts = await loadVendorBillPaymentFactsByIds(
    db,
    organizationId,
    billRows.map((row) => row.id),
  );
  const throughDate = new Date().toISOString().slice(0, 10);

  const inputs: VendorBillGeneralRemainderInput[] = [];
  for (const row of billRows) {
    const facts = paymentFacts.get(row.id) ?? { payments: [], credits: [] };
    const recognized = yearMonth
      ? recognizedVendorBillNetInYearMonth(
          {
            netAmount: row.netAmount ?? row.totalAmount,
            grossAmount: row.grossAmount ?? row.netAmount ?? row.totalAmount,
            currency: row.currency,
            payments: facts.payments,
            credits: facts.credits,
          },
          yearMonth,
        )
      : recognizedVendorBillNetThrough(
          {
            netAmount: row.netAmount ?? row.totalAmount,
            grossAmount: row.grossAmount ?? row.netAmount ?? row.totalAmount,
            currency: row.currency,
            payments: facts.payments,
            credits: facts.credits,
          },
          throughDate,
        );
    const operating = operatingSliceAfterStockLines({
      sliceAmount: billNetForGeneralRemainder(row),
      billNetAmount: billNetForGeneralRemainder(row),
      stockLineNet: String(row.stockLineNet ?? '0'),
      currency: row.currency,
    }).amount;
    const scaled = scaleAmountByRecognizedShare(
      operating,
      row.netAmount ?? row.totalAmount,
      recognized,
    );
    const scaledMoney = money(scaled, row.currency);
    if (isZeroMoney(scaledMoney) || !isPositiveMoney(scaledMoney)) continue;
    inputs.push({
      currency: row.currency,
      projectId: row.projectId,
      billNetAmount: scaled,
      creditActualReductions: [],
      appliedProjectAllocationAmounts: (projectAmountsByBill.get(row.id) ?? []).map((amount) =>
        scaleAmountByRecognizedShare(amount, row.netAmount ?? row.totalAmount, recognized),
      ),
      hasAppliedAllocationLines: billsWithAnyApplied.has(row.id),
      hasAppliedProjectAllocationLines: billsWithProjectApplied.has(row.id),
      remainderAllocationIntent:
        ('remainderAllocationIntent' in row
          ? (row.remainderAllocationIntent as 'auto_pool' | 'company_only' | null)
          : null) ?? 'auto_pool',
    });
  }

  return sumVendorBillGeneralRemainders(inputs, normalized);
}

export async function sumRecognizedApGeneralRemaindersByYearMonth(
  db: DbExecutor,
  organizationId: string,
  currency: string,
  yearMonths: readonly string[],
): Promise<Map<string, VendorBillGeneralRemainderBuckets>> {
  const result = new Map<string, VendorBillGeneralRemainderBuckets>();
  if (yearMonths.length === 0) return result;
  for (const yearMonth of yearMonths) {
    yearMonthBillDateBounds(yearMonth);
    result.set(
      yearMonth,
      await sumRecognizedApGeneralRemainders(db, organizationId, currency, yearMonth),
    );
  }
  return result;
}

export type { VendorBillGeneralRemainderBuckets };
export type ApGeneralRemainderTotals = VendorBillGeneralRemainderBuckets;
