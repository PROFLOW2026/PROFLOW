import { and, desc, eq, exists, gte, ilike, inArray, isNull, lte, not, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import {
  apBills,
  apPoMatches,
  costCategories,
  expenseAllocations,
  expenseInstallmentPayments,
  expenses,
  phases,
  projects,
  recurringFinancialDraftRuns,
  recurringFinancialDrafts,
  vendors,
  workPackages,
} from '@drizzle/schema';
import type { BusinessDate } from '@/shared/dates';
import type { DbExecutor } from '@/shared/db/types';
import { fromNumericString, type MoneyValue } from '@/shared/money';
import { isAllocationIntentSchemaReady } from '@/modules/financials';
import { seedDefaultCostCategories } from '@/modules/tenancy';
import {
  parseStoredCashInstallmentSchedule,
  type StoredCashInstallmentSchedule,
} from '../domain/cash-installment-schedule';
import type { ExpenseAttentionFilter } from '../domain/expense-attention';
import type {
  AllocationMethod,
  AllocationScheduleMode,
  CategoryPeriodBehavior,
  ClassificationStatus,
  CostFamily,
  ExpenseDetail,
  ExpenseStatus,
  ExpenseSummary,
  ProjectOption,
  ResolvedAllocationLine,
  WorkPackageOption,
} from '../domain/types';
import { allocationFromPersisted } from '../domain/allocation';

function mapClassificationStatus(value: string | null | undefined): ClassificationStatus {
  return value === 'needs_classification' ? 'needs_classification' : 'classified';
}

export interface ExpenseListFilters {
  readonly dateFrom?: BusinessDate;
  readonly dateTo?: BusinessDate;
  /** `payment` filters cash-out date (`paid_at` or a paid installment). Default is expense date. */
  readonly dateBasis?: 'expense' | 'payment';
  readonly projectId?: string;
  readonly costFamily?: CostFamily;
  readonly costCategoryId?: string;
  readonly status?: ExpenseStatus;
  readonly limit?: number;
  readonly offset?: number;
  /** Finalized overhead with no project allocation lines. */
  readonly unallocatedOnly?: boolean;
  readonly attentionFilter?: ExpenseAttentionFilter;
  /** When set (non-null array), limit rows to these projects (direct or allocated). */
  readonly accessibleProjectIds?: readonly string[];
  /** Same expense rows that feed business cash outstanding (`open`) or paid (`paid`). */
  readonly cash?: 'open' | 'paid';
  /** Structured cost-category key: suppliers vs subcontractors. */
  readonly cashSource?: 'suppliers' | 'subcontractors';
  /** Org-scoped text search (description, supplier name, linked vendor name). */
  readonly search?: string;
  /** Filter by canonical vendor (includes linked parent_vendor_id aliases). */
  readonly vendorId?: string;
  readonly vendorIds?: readonly string[];
}

const EXPENSE_LIST_SEARCH_MAX_LEN = 120;

function appendExpenseTextSearchConditions(
  db: DbExecutor,
  organizationId: string,
  search: string | undefined,
  conditions: unknown[],
) {
  const trimmed = search?.trim();
  if (!trimmed) return;
  const term = `%${trimmed.slice(0, EXPENSE_LIST_SEARCH_MAX_LEN)}%`;
  conditions.push(
    or(
      ilike(expenses.description, term),
      ilike(expenses.supplierName, term),
      exists(
        db
          .select({ id: vendors.id })
          .from(vendors)
          .where(
            and(
              eq(vendors.id, expenses.vendorId),
              eq(vendors.organizationId, organizationId),
              ilike(vendors.name, term),
            ),
          ),
      ),
    )!,
  );
}

export interface ExpenseInsertRow {
  readonly expenseDate: BusinessDate;
  readonly description: string | null;
  readonly supplierName: string | null;
  readonly vendorId: string | null;
  readonly projectId: string | null;
  readonly workPackageId: string | null;
  readonly phaseId: string | null;
  readonly costFamily: CostFamily;
  readonly costCategoryId: string | null;
  readonly netAmount: string;
  readonly taxAmount: string | null;
  readonly grossAmount: string;
  readonly currency: string;
  readonly taxSnapshot: unknown | null;
  readonly vatMode?: string | null;
  readonly status: ExpenseStatus;
  readonly finalizedAt: BusinessDate | null;
  readonly paymentMethod: string | null;
  readonly paymentInstrumentId?: string | null;
  readonly notes: string | null;
  readonly voidsExpenseId: string | null;
  readonly adjustsExpenseId: string | null;
  readonly isRecurringTemplate: boolean;
  readonly recurrenceRule: string | null;
  readonly recurringTemplateId: string | null;
  readonly sourceRecurringDraftId?: string | null;
  readonly allocationPeriodStart?: string | null;
  readonly allocationPeriodEnd?: string | null;
  readonly allocationDriverMethod?: AllocationMethod | null;
  readonly allocationScheduleMode?: AllocationScheduleMode | null;
  readonly allocationIntent?: 'project_allocate' | 'auto_pool' | 'company_only';
  readonly installmentCount?: number;
  readonly installmentStartDate?: BusinessDate | null;
  readonly automaticInstallmentPayment?: boolean;
  readonly cashInstallmentSchedule?: StoredCashInstallmentSchedule | null;
  readonly paymentTermId?: string | null;
  readonly dueDate?: BusinessDate | null;
  readonly inventoryStockPurchase?: boolean;
  readonly inventoryItemId?: string | null;
  readonly inventoryPurchaseQty?: string | null;
  readonly classificationStatus?: ClassificationStatus;
  readonly createdByUserId: string | null;
}

export interface AllocationInsertRow {
  readonly targetType: 'project' | 'overhead';
  readonly projectId: string | null;
  readonly workPackageId: string | null;
  readonly costCategoryId: string | null;
  readonly method: AllocationMethod;
  readonly amount: string;
  readonly currency: string;
  readonly percent: string | null;
  readonly notes: string | null;
  readonly sortOrder: number;
  readonly amountBasis?: 'gross' | 'net';
}

function mapMoney(amount: string, currency: string): MoneyValue {
  return fromNumericString(amount, currency)!;
}

function mapSummary(row: {
  id: string;
  expenseDate: string;
  description: string | null;
  supplierName: string | null;
  vendorId: string | null;
  vendorName: string | null;
  projectId: string | null;
  projectName: string | null;
  workPackageId: string | null;
  costFamily: CostFamily;
  costCategoryId: string | null;
  classificationStatus?: string | null;
  netAmount: string;
  taxAmount: string | null;
  grossAmount: string;
  currency: string;
  status: ExpenseStatus;
  voidsExpenseId: string | null;
  adjustsExpenseId?: string | null;
  needsProjectAllocation?: boolean | null;
  hasActiveReversal?: boolean | null;
  recurringSourceTitle?: string | null;
}): ExpenseSummary {
  return {
    id: row.id,
    expenseDate: row.expenseDate as BusinessDate,
    description: row.description,
    supplierName: row.supplierName,
    vendorId: row.vendorId,
    vendorName: row.vendorName,
    projectId: row.projectId,
    projectName: row.projectName,
    workPackageId: row.workPackageId,
    costFamily: row.costFamily,
    costCategoryId: row.costCategoryId,
    classificationStatus: mapClassificationStatus(row.classificationStatus),
    grossAmount: mapMoney(row.grossAmount, row.currency),
    netAmount: mapMoney(row.netAmount, row.currency),
    taxAmount: row.taxAmount ? mapMoney(row.taxAmount, row.currency) : null,
    status: row.status,
    voidsExpenseId: row.voidsExpenseId,
    adjustsExpenseId: row.adjustsExpenseId ?? null,
    needsProjectAllocation: row.needsProjectAllocation === true,
    hasActiveReversal: row.hasActiveReversal === true,
    recurringSourceTitle: row.recurringSourceTitle ?? null,
  };
}

const expenseReversals = alias(expenses, 'expense_reversals');

function subcontractorCategoryExists(db: DbExecutor) {
  return exists(
    db
      .select({ id: costCategories.id })
      .from(costCategories)
      .where(
        and(
          eq(costCategories.id, expenses.costCategoryId),
          or(
            eq(costCategories.key, 'subcontractor'),
            eq(costCategories.key, 'external_manpower'),
            sql`${costCategories.key} like 'subcontractor\\_%'`,
          ),
        ),
      ),
  );
}

/** Rows that compose business-cash expense buckets. Excludes payroll keys and accepted AP matches. */
function appendExpenseCashBalanceConditions(
  db: DbExecutor,
  organizationId: string,
  filters: ExpenseListFilters,
  conditions: unknown[],
) {
  if (filters.cash !== 'open' && filters.cash !== 'paid') return;
  conditions.push(eq(expenses.status, 'finalized'));
  conditions.push(isNull(expenses.voidsExpenseId));
  conditions.push(sql`coalesce(${expenses.grossAmount}::numeric, 0) > 0`);
  conditions.push(not(hasActiveReversalExists(db, organizationId)));
  conditions.push(
    not(
      exists(
        db
          .select({ id: costCategories.id })
          .from(costCategories)
          .where(
            and(
              eq(costCategories.id, expenses.costCategoryId),
              eq(costCategories.key, 'internal_employee_payroll'),
            ),
          ),
      ),
    ),
  );
  conditions.push(
    not(
      exists(
        db
          .select({ id: apPoMatches.id })
          .from(apPoMatches)
          .innerJoin(
            apBills,
            and(eq(apBills.id, apPoMatches.apBillId), eq(apBills.organizationId, apPoMatches.organizationId)),
          )
          .where(
            and(
              eq(apPoMatches.organizationId, organizationId),
              eq(apPoMatches.expenseId, expenses.id),
              eq(apPoMatches.status, 'accepted'),
              inArray(apBills.status, ['open', 'partially_matched', 'matched']),
              isNull(apBills.archivedAt),
            ),
          ),
      ),
    ),
  );
  if (filters.cash === 'open') {
    conditions.push(
      sql`${expenses.grossAmount}::numeric > coalesce(${expenses.paidGrossAmount}::numeric, 0)`,
    );
  } else {
    conditions.push(sql`coalesce(${expenses.paidGrossAmount}::numeric, 0) > 0`);
  }
  if (filters.cashSource === 'subcontractors') {
    conditions.push(subcontractorCategoryExists(db));
  } else if (filters.cashSource === 'suppliers') {
    conditions.push(not(subcontractorCategoryExists(db)));
  }
}

function hasActiveReversalExists(db: DbExecutor, organizationId: string) {
  return exists(
    db
      .select({ id: expenseReversals.id })
      .from(expenseReversals)
      .where(
        and(
          eq(expenseReversals.voidsExpenseId, expenses.id),
          eq(expenseReversals.organizationId, organizationId),
          eq(expenseReversals.status, 'finalized'),
          isNull(expenseReversals.archivedAt),
        ),
      ),
  );
}

function hasActiveReversalSelect(db: DbExecutor, organizationId: string) {
  return sql<boolean>`${hasActiveReversalExists(db, organizationId)}`;
}

/** SQL mirror of `isExpenseAttentionEligible` (expense-attention.ts). */
function appendExpenseAttentionEligibilityConditions(
  db: DbExecutor,
  organizationId: string,
  conditions: unknown[],
) {
  conditions.push(not(eq(expenses.status, 'void')));
  conditions.push(isNull(expenses.voidsExpenseId));
  conditions.push(isNull(expenses.adjustsExpenseId));
  conditions.push(not(hasActiveReversalExists(db, organizationId)));
}

function appendActionableExpenseAttentionConditions(
  db: DbExecutor,
  organizationId: string,
  conditions: unknown[],
) {
  appendExpenseAttentionEligibilityConditions(db, organizationId, conditions);
}

async function needsProjectAllocationSelect(db: DbExecutor, organizationId: string) {
  const intentReady = await isAllocationIntentSchemaReady(db);
  if (intentReady) {
    return sql<boolean>`(
      ${expenses.projectId} is null
      and ${expenses.status} = 'finalized'
      and ${expenses.allocationIntent} = 'project_allocate'
      and ${expenses.costFamily} = 'shared'
      and coalesce(${expenses.inventoryStockPurchase}, false) = false
      and ${expenses.voidsExpenseId} is null
      and ${expenses.adjustsExpenseId} is null
      and not ${hasActiveReversalExists(db, organizationId)}
      and not exists (
        select 1
        from ${expenseAllocations}
        where ${expenseAllocations.expenseId} = ${expenses.id}
          and ${expenseAllocations.organizationId} = ${organizationId}
          and ${expenseAllocations.projectId} is not null
      )
    )`;
  }
  return sql<boolean>`(
    ${expenses.projectId} is null
    and ${expenses.status} = 'finalized'
    and ${expenses.costFamily} = 'shared'
    and coalesce(${expenses.inventoryStockPurchase}, false) = false
    and ${expenses.voidsExpenseId} is null
    and ${expenses.adjustsExpenseId} is null
    and not ${hasActiveReversalExists(db, organizationId)}
    and not exists (
      select 1
      from ${expenseAllocations}
      where ${expenseAllocations.expenseId} = ${expenses.id}
        and ${expenseAllocations.organizationId} = ${organizationId}
        and ${expenseAllocations.projectId} is not null
    )
  )`;
}

export async function insertExpense(
  db: DbExecutor,
  organizationId: string,
  row: ExpenseInsertRow,
): Promise<string> {
  const [inserted] = await db
    .insert(expenses)
    .values({
      organizationId,
      ...row,
      // Historical is_recurring_template rows stay readable. New rows are never templates.
      isRecurringTemplate: false,
    })
    .returning({ id: expenses.id });

  return inserted!.id;
}

/** Active (finalized) reversing row that voids the given expense, if any. */
export async function findActiveReversalForExpense(
  db: DbExecutor,
  organizationId: string,
  originalExpenseId: string,
): Promise<{ id: string } | null> {
  const [row] = await db
    .select({ id: expenses.id })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, organizationId),
        eq(expenses.voidsExpenseId, originalExpenseId),
        eq(expenses.status, 'finalized'),
        isNull(expenses.archivedAt),
      ),
    )
    .limit(1);

  return row ?? null;
}

/** Any reversing row (finalized or draft) linked to the original. */
export async function findReversalRowsForExpense(
  db: DbExecutor,
  organizationId: string,
  originalExpenseId: string,
): Promise<Array<{ id: string; status: ExpenseStatus }>> {
  return db
    .select({ id: expenses.id, status: expenses.status })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, organizationId),
        eq(expenses.voidsExpenseId, originalExpenseId),
        isNull(expenses.archivedAt),
      ),
    )
    .orderBy(expenses.createdAt);
}

export async function findAdjustmentRowsForExpense(
  db: DbExecutor,
  organizationId: string,
  originalExpenseId: string,
): Promise<Array<{ id: string; status: ExpenseStatus }>> {
  return db
    .select({ id: expenses.id, status: expenses.status })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, organizationId),
        eq(expenses.adjustsExpenseId, originalExpenseId),
        isNull(expenses.archivedAt),
      ),
    )
    .orderBy(expenses.createdAt);
}

export async function updateExpenseRow(
  db: DbExecutor,
  organizationId: string,
  expenseId: string,
  patch: Partial<ExpenseInsertRow>,
): Promise<void> {
  await db
    .update(expenses)
    .set(patch)
    .where(and(eq(expenses.id, expenseId), eq(expenses.organizationId, organizationId)));
}

export async function replaceExpenseAllocations(
  db: DbExecutor,
  organizationId: string,
  expenseId: string,
  lines: readonly AllocationInsertRow[],
): Promise<void> {
  await db
    .delete(expenseAllocations)
    .where(and(eq(expenseAllocations.expenseId, expenseId), eq(expenseAllocations.organizationId, organizationId)));

  if (lines.length === 0) return;

  await db.insert(expenseAllocations).values(
    lines.map((line) => ({
      organizationId,
      expenseId,
      ...line,
    })),
  );
}

export async function findExpenseById(
  db: DbExecutor,
  organizationId: string,
  expenseId: string,
  options?: { readonly includeArchived?: boolean },
): Promise<ExpenseDetail | null> {
  const intentReady = await isAllocationIntentSchemaReady(db);
  const [row] = await db
    .select({
      id: expenses.id,
      archivedAt: expenses.archivedAt,
      expenseDate: expenses.expenseDate,
      description: expenses.description,
      supplierName: expenses.supplierName,
      vendorId: expenses.vendorId,
      vendorName: vendors.name,
      projectId: expenses.projectId,
      projectName: projects.name,
      workPackageId: expenses.workPackageId,
      phaseId: expenses.phaseId,
      costFamily: expenses.costFamily,
      costCategoryId: expenses.costCategoryId,
      classificationStatus: expenses.classificationStatus,
      netAmount: expenses.netAmount,
      taxAmount: expenses.taxAmount,
      grossAmount: expenses.grossAmount,
      currency: expenses.currency,
      taxSnapshot: expenses.taxSnapshot,
      vatMode: expenses.vatMode,
      status: expenses.status,
      finalizedAt: expenses.finalizedAt,
      paymentMethod: expenses.paymentMethod,
      paymentInstrumentId: expenses.paymentInstrumentId,
      paymentTermId: expenses.paymentTermId,
      dueDate: expenses.dueDate,
      paymentStatus: expenses.paymentStatus,
      paidAt: expenses.paidAt,
      paymentConfirmationSource: expenses.paymentConfirmationSource,
      paidGrossAmount: expenses.paidGrossAmount,
      notes: expenses.notes,
      voidsExpenseId: expenses.voidsExpenseId,
      adjustsExpenseId: expenses.adjustsExpenseId,
      isRecurringTemplate: expenses.isRecurringTemplate,
      recurrenceRule: expenses.recurrenceRule,
      recurringTemplateId: expenses.recurringTemplateId,
      sourceRecurringDraftId: expenses.sourceRecurringDraftId,
      allocationPeriodStart: expenses.allocationPeriodStart,
      allocationPeriodEnd: expenses.allocationPeriodEnd,
      allocationDriverMethod: expenses.allocationDriverMethod,
      allocationScheduleMode: expenses.allocationScheduleMode,
      ...(intentReady ? { allocationIntent: expenses.allocationIntent } : {}),
      installmentCount: expenses.installmentCount,
      installmentStartDate: expenses.installmentStartDate,
      installmentsPaidCount: expenses.installmentsPaidCount,
      automaticInstallmentPayment: expenses.automaticInstallmentPayment,
      cashInstallmentSchedule: expenses.cashInstallmentSchedule,
      inventoryStockPurchase: expenses.inventoryStockPurchase,
      inventoryItemId: expenses.inventoryItemId,
      inventoryPurchaseQty: expenses.inventoryPurchaseQty,
      createdByUserId: expenses.createdByUserId,
      createdAt: expenses.createdAt,
      updatedAt: expenses.updatedAt,
      recurringSourceTitle: recurringFinancialDrafts.title,
    })
    .from(expenses)
    .leftJoin(projects, eq(expenses.projectId, projects.id))
    .leftJoin(vendors, eq(expenses.vendorId, vendors.id))
    .leftJoin(
      recurringFinancialDraftRuns,
      and(
        eq(recurringFinancialDraftRuns.generatedEntityId, expenses.id),
        eq(recurringFinancialDraftRuns.generatedEntityType, 'expense'),
        eq(recurringFinancialDraftRuns.organizationId, organizationId),
      ),
    )
    .leftJoin(
      recurringFinancialDrafts,
      and(
        eq(recurringFinancialDrafts.id, recurringFinancialDraftRuns.draftId),
        eq(recurringFinancialDrafts.organizationId, organizationId),
      ),
    )
    .where(
      and(
        eq(expenses.id, expenseId),
        eq(expenses.organizationId, organizationId),
        ...(options?.includeArchived ? [] : [isNull(expenses.archivedAt)]),
      ),
    )
    .limit(1);

  if (!row) return null;

  const allocationRows = await db
    .select({
      targetType: expenseAllocations.targetType,
      projectId: expenseAllocations.projectId,
      workPackageId: expenseAllocations.workPackageId,
      costCategoryId: expenseAllocations.costCategoryId,
      method: expenseAllocations.method,
      amount: expenseAllocations.amount,
      currency: expenseAllocations.currency,
      percent: expenseAllocations.percent,
      notes: expenseAllocations.notes,
      sortOrder: expenseAllocations.sortOrder,
      amountBasis: expenseAllocations.amountBasis,
    })
    .from(expenseAllocations)
    .where(and(eq(expenseAllocations.expenseId, expenseId), eq(expenseAllocations.organizationId, organizationId)))
    .orderBy(expenseAllocations.sortOrder);

  const allocations: ResolvedAllocationLine[] = allocationFromPersisted(
    allocationRows.map((line) => ({
      ...line,
      amountBasis: (line.amountBasis === 'net' ? 'net' : 'gross') as 'gross' | 'net',
    })),
  );

  return {
    ...mapSummary({ ...row, projectName: row.projectName }),
    archivedAt: row.archivedAt ?? null,
    phaseId: row.phaseId,
    taxSnapshot: row.taxSnapshot as ExpenseDetail['taxSnapshot'],
    vatMode: (row.vatMode as ExpenseDetail['vatMode']) ?? null,
    finalizedAt: row.finalizedAt as BusinessDate | null,
    paymentMethod: row.paymentMethod,
    paymentInstrumentId: row.paymentInstrumentId ?? null,
    paymentTermId: row.paymentTermId ?? null,
    dueDate: (row.dueDate as BusinessDate | null) ?? null,
    paymentStatus: row.paymentStatus ?? null,
    paidAt: (row.paidAt as BusinessDate | null) ?? null,
    paymentConfirmationSource: row.paymentConfirmationSource ?? null,
    paidGrossAmount: row.paidGrossAmount ?? null,
    notes: row.notes,
    adjustsExpenseId: row.adjustsExpenseId,
    isRecurringTemplate: row.isRecurringTemplate,
    recurrenceRule: row.recurrenceRule,
    recurringTemplateId: row.recurringTemplateId,
    sourceRecurringDraftId: row.sourceRecurringDraftId ?? null,
    createdByUserId: row.createdByUserId,
    allocationPeriodStart: (row.allocationPeriodStart as BusinessDate | null) ?? null,
    allocationPeriodEnd: (row.allocationPeriodEnd as BusinessDate | null) ?? null,
    allocationDriverMethod: row.allocationDriverMethod,
    allocationScheduleMode: row.allocationScheduleMode ?? null,
    allocationIntent:
      intentReady && 'allocationIntent' in row
        ? (row.allocationIntent ?? 'auto_pool')
        : 'auto_pool',
    installmentCount: row.installmentCount,
    installmentStartDate: (row.installmentStartDate as BusinessDate | null) ?? null,
    installmentsPaidCount: row.installmentsPaidCount ?? 0,
    automaticInstallmentPayment: row.automaticInstallmentPayment ?? false,
    cashInstallmentSchedule: parseStoredCashInstallmentSchedule(row.cashInstallmentSchedule),
    inventoryStockPurchase: row.inventoryStockPurchase ?? false,
    inventoryItemId: row.inventoryItemId ?? null,
    inventoryPurchaseQty: row.inventoryPurchaseQty ?? null,
    allocations,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listExpenses(
  db: DbExecutor,
  organizationId: string,
  filters: ExpenseListFilters = {},
): Promise<{ items: ExpenseSummary[]; total: number }> {
  const conditions = [eq(expenses.organizationId, organizationId), isNull(expenses.archivedAt)];

  if (filters.dateBasis === 'payment' && (filters.dateFrom || filters.dateTo)) {
    const paidBounds = [];
    const ledgerBounds = [
      eq(expenseInstallmentPayments.expenseId, expenses.id),
      eq(expenseInstallmentPayments.organizationId, organizationId),
      eq(expenseInstallmentPayments.status, 'paid'),
    ];
    if (filters.dateFrom) {
      paidBounds.push(gte(expenses.paidAt, filters.dateFrom));
      ledgerBounds.push(gte(expenseInstallmentPayments.actualPaidAt, filters.dateFrom));
    }
    if (filters.dateTo) {
      paidBounds.push(lte(expenses.paidAt, filters.dateTo));
      ledgerBounds.push(lte(expenseInstallmentPayments.actualPaidAt, filters.dateTo));
    }
    conditions.push(
      or(
        and(...paidBounds),
        exists(
          db
            .select({ id: expenseInstallmentPayments.id })
            .from(expenseInstallmentPayments)
            .where(and(...ledgerBounds)),
        ),
      )!,
    );
  } else {
    if (filters.dateFrom) conditions.push(gte(expenses.expenseDate, filters.dateFrom));
    if (filters.dateTo) conditions.push(lte(expenses.expenseDate, filters.dateTo));
  }
  if (filters.projectId) {
    // Include direct project expenses and overhead/shared expenses allocated to this project.
    conditions.push(
      or(
        eq(expenses.projectId, filters.projectId),
        exists(
          db
            .select({ id: expenseAllocations.id })
            .from(expenseAllocations)
            .where(
              and(
                eq(expenseAllocations.expenseId, expenses.id),
                eq(expenseAllocations.organizationId, organizationId),
                eq(expenseAllocations.projectId, filters.projectId),
              ),
            ),
        ),
      )!,
    );
  }
  if (filters.costFamily) conditions.push(eq(expenses.costFamily, filters.costFamily));
  if (filters.costCategoryId) conditions.push(eq(expenses.costCategoryId, filters.costCategoryId));
  if (filters.status) conditions.push(eq(expenses.status, filters.status));
  if (filters.vendorIds && filters.vendorIds.length > 0) {
    conditions.push(inArray(expenses.vendorId, [...filters.vendorIds]));
  } else if (filters.vendorId) {
    conditions.push(eq(expenses.vendorId, filters.vendorId));
  }

  if (filters.accessibleProjectIds !== undefined) {
    if (filters.accessibleProjectIds.length === 0) {
      conditions.push(sql`false`);
    } else {
      const allowedIds = [...filters.accessibleProjectIds];
      conditions.push(
        or(
          inArray(expenses.projectId, allowedIds),
          exists(
            db
              .select({ id: expenseAllocations.id })
              .from(expenseAllocations)
              .where(
                and(
                  eq(expenseAllocations.expenseId, expenses.id),
                  eq(expenseAllocations.organizationId, organizationId),
                  inArray(expenseAllocations.projectId, allowedIds),
                ),
              ),
          ),
        )!,
      );
    }
  }

  const projectAllocationAttention =
    filters.unallocatedOnly ||
    filters.attentionFilter === 'project_allocation' ||
    filters.attentionFilter === 'any';

  const projectAllocationCondition = projectAllocationAttention
    ? await needsProjectAllocationSelect(db, organizationId)
    : null;

  if (
    projectAllocationCondition &&
    (filters.unallocatedOnly || filters.attentionFilter === 'project_allocation')
  ) {
    // Canonical rule: only shared costs require project allocation (see expense-allocation-attention.ts).
    conditions.push(sql`${projectAllocationCondition}`);
  }

  if (filters.attentionFilter === 'any' && projectAllocationCondition) {
    appendActionableExpenseAttentionConditions(db, organizationId, conditions);
    conditions.push(
      or(
        eq(expenses.status, 'draft'),
        eq(expenses.classificationStatus, 'needs_classification'),
        sql`${projectAllocationCondition}`,
      )!,
    );
  }

  if (filters.attentionFilter === 'classification') {
    conditions.push(eq(expenses.classificationStatus, 'needs_classification'));
    appendActionableExpenseAttentionConditions(db, organizationId, conditions);
  }

  if (filters.attentionFilter === 'approval') {
    conditions.push(eq(expenses.status, 'draft'));
    appendActionableExpenseAttentionConditions(db, organizationId, conditions);
  }

  appendExpenseCashBalanceConditions(db, organizationId, filters, conditions);
  appendExpenseTextSearchConditions(db, organizationId, filters.search, conditions);

  const where = and(...conditions);

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(expenses)
    .where(where);

  const rows = await db
    .select({
      id: expenses.id,
      expenseDate: expenses.expenseDate,
      description: expenses.description,
      supplierName: expenses.supplierName,
      vendorId: expenses.vendorId,
      vendorName: vendors.name,
      projectId: expenses.projectId,
      projectName: projects.name,
      workPackageId: expenses.workPackageId,
      costFamily: expenses.costFamily,
      costCategoryId: expenses.costCategoryId,
      classificationStatus: expenses.classificationStatus,
      netAmount: expenses.netAmount,
      taxAmount: expenses.taxAmount,
      grossAmount: expenses.grossAmount,
      currency: expenses.currency,
      status: expenses.status,
      voidsExpenseId: expenses.voidsExpenseId,
      adjustsExpenseId: expenses.adjustsExpenseId,
      needsProjectAllocation: projectAllocationCondition ?? sql<boolean>`false`,
      hasActiveReversal: hasActiveReversalSelect(db, organizationId),
      recurringSourceTitle: recurringFinancialDrafts.title,
    })
    .from(expenses)
    .leftJoin(projects, eq(expenses.projectId, projects.id))
    .leftJoin(vendors, eq(expenses.vendorId, vendors.id))
    .leftJoin(
      recurringFinancialDraftRuns,
      and(
        eq(recurringFinancialDraftRuns.generatedEntityId, expenses.id),
        eq(recurringFinancialDraftRuns.generatedEntityType, 'expense'),
        eq(recurringFinancialDraftRuns.organizationId, organizationId),
      ),
    )
    .leftJoin(
      recurringFinancialDrafts,
      and(
        eq(recurringFinancialDrafts.id, recurringFinancialDraftRuns.draftId),
        eq(recurringFinancialDrafts.organizationId, organizationId),
      ),
    )
    .where(where)
    .orderBy(desc(expenses.expenseDate), desc(expenses.createdAt))
    .limit(filters.limit ?? 50)
    .offset(filters.offset ?? 0);

  return { items: rows.map(mapSummary), total: countRow?.count ?? 0 };
}

/** Org-wide actionable attention count — not limited by list pagination. */
export async function countExpensesNeedingAttentionForOrg(
  db: DbExecutor,
  organizationId: string,
  accessibleProjectIds?: readonly string[],
): Promise<number> {
  if (accessibleProjectIds !== undefined && accessibleProjectIds.length === 0) {
    return 0;
  }

  const intentReady = await isAllocationIntentSchemaReady(db);
  const sharedUnallocated = and(
    eq(expenses.status, 'finalized'),
    eq(expenses.costFamily, 'shared'),
    isNull(expenses.projectId),
    eq(expenses.inventoryStockPurchase, false),
    ...(intentReady ? [eq(expenses.allocationIntent, 'project_allocate')] : []),
    not(
      exists(
        db
          .select({ id: expenseAllocations.id })
          .from(expenseAllocations)
          .where(
            and(
              eq(expenseAllocations.expenseId, expenses.id),
              eq(expenseAllocations.organizationId, organizationId),
              sql`${expenseAllocations.projectId} is not null`,
            ),
          ),
      ),
    ),
  );

  const conditions = [
    eq(expenses.organizationId, organizationId),
    isNull(expenses.archivedAt),
    or(
      eq(expenses.status, 'draft'),
      eq(expenses.classificationStatus, 'needs_classification'),
      sharedUnallocated,
    ),
  ];
  appendExpenseAttentionEligibilityConditions(db, organizationId, conditions);

  if (accessibleProjectIds !== undefined) {
    conditions.push(
      or(
        inArray(expenses.projectId, [...accessibleProjectIds]),
        exists(
          db
            .select({ id: expenseAllocations.id })
            .from(expenseAllocations)
            .where(
              and(
                eq(expenseAllocations.expenseId, expenses.id),
                eq(expenseAllocations.organizationId, organizationId),
                inArray(expenseAllocations.projectId, [...accessibleProjectIds]),
              ),
            ),
        ),
      )!,
    );
  }

  const [countRow] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(expenses)
    .where(and(...conditions));

  return countRow?.count ?? 0;
}

export async function listProjectsForOrganization(
  db: DbExecutor,
  organizationId: string,
  options?: { readonly includeProjectId?: string | null },
): Promise<ProjectOption[]> {
  const includeProjectId = options?.includeProjectId?.trim() || null;
  return db
    .select({ id: projects.id, name: projects.name, currency: projects.currency })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        includeProjectId
          ? or(isNull(projects.archivedAt), eq(projects.id, includeProjectId))
          : isNull(projects.archivedAt),
      ),
    )
    .orderBy(projects.name);
}

export async function listWorkPackagesForProject(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<WorkPackageOption[]> {
  return db
    .select({
      id: workPackages.id,
      projectId: workPackages.projectId,
      name: workPackages.name,
      isDefault: workPackages.isDefault,
    })
    .from(workPackages)
    .where(
      and(
        eq(workPackages.organizationId, organizationId),
        eq(workPackages.projectId, projectId),
        isNull(workPackages.archivedAt),
      ),
    )
    .orderBy(workPackages.sortOrder);
}

export async function findDefaultWorkPackageId(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: workPackages.id })
    .from(workPackages)
    .where(
      and(
        eq(workPackages.organizationId, organizationId),
        eq(workPackages.projectId, projectId),
        eq(workPackages.isDefault, true),
        isNull(workPackages.archivedAt),
      ),
    )
    .limit(1);

  return row?.id ?? null;
}

export async function findProjectInOrganization(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  options?: { readonly includeArchived?: boolean },
): Promise<(ProjectOption & { readonly archivedAt: Date | null }) | null> {
  const [row] = await db
    .select({
      id: projects.id,
      name: projects.name,
      currency: projects.currency,
      archivedAt: projects.archivedAt,
    })
    .from(projects)
    .where(
      and(
        eq(projects.id, projectId),
        eq(projects.organizationId, organizationId),
        ...(options?.includeArchived ? [] : [isNull(projects.archivedAt)]),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function findVendorInOrganization(
  db: DbExecutor,
  organizationId: string,
  vendorId: string,
  options?: { readonly includeArchived?: boolean },
): Promise<{ id: string; name: string; archivedAt: Date | null } | null> {
  const [row] = await db
    .select({ id: vendors.id, name: vendors.name, archivedAt: vendors.archivedAt })
    .from(vendors)
    .where(
      and(
        eq(vendors.id, vendorId),
        eq(vendors.organizationId, organizationId),
        ...(options?.includeArchived ? [] : [isNull(vendors.archivedAt)]),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function findPhaseInOrganization(
  db: DbExecutor,
  organizationId: string,
  phaseId: string,
): Promise<{ id: string; projectId: string; workPackageId: string } | null> {
  const [row] = await db
    .select({ id: phases.id, projectId: phases.projectId, workPackageId: phases.workPackageId })
    .from(phases)
    .where(
      and(eq(phases.id, phaseId), eq(phases.organizationId, organizationId), isNull(phases.archivedAt)),
    )
    .limit(1);

  return row ?? null;
}

export async function findWorkPackageInProject(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  workPackageId: string,
): Promise<WorkPackageOption | null> {
  const [row] = await db
    .select({
      id: workPackages.id,
      projectId: workPackages.projectId,
      name: workPackages.name,
      isDefault: workPackages.isDefault,
    })
    .from(workPackages)
    .where(
      and(
        eq(workPackages.id, workPackageId),
        eq(workPackages.projectId, projectId),
        eq(workPackages.organizationId, organizationId),
        isNull(workPackages.archivedAt),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function findCostCategoryById(
  db: DbExecutor,
  organizationId: string,
  categoryId: string,
): Promise<{
  id: string;
  key: string;
  family: CostFamily;
  defaultAllocationMethod: AllocationMethod | null;
  defaultPeriodBehavior: CategoryPeriodBehavior | null;
} | null> {
  const [row] = await db
    .select({
      id: costCategories.id,
      key: costCategories.key,
      family: costCategories.family,
      defaultAllocationMethod: costCategories.defaultAllocationMethod,
      defaultPeriodBehavior: costCategories.defaultPeriodBehavior,
    })
    .from(costCategories)
    .where(
      and(
        eq(costCategories.id, categoryId),
        eq(costCategories.organizationId, organizationId),
        isNull(costCategories.archivedAt),
      ),
    )
    .limit(1);

  if (!row) return null;
  return {
    ...row,
    defaultPeriodBehavior: (row.defaultPeriodBehavior as CategoryPeriodBehavior | null) ?? null,
  };
}

export async function hasOverheadExpenses(db: DbExecutor, organizationId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: expenses.id })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, organizationId),
        eq(expenses.costFamily, 'business_overhead'),
        isNull(expenses.archivedAt),
      ),
    )
    .limit(1);

  return Boolean(row);
}

export interface SimilarExpenseRow {
  readonly id: string;
  readonly description: string | null;
  readonly expenseDate: string;
  readonly grossAmount: string;
}

export async function findSimilarExpenses(
  db: DbExecutor,
  organizationId: string,
  input: {
    readonly excludeExpenseId: string;
    readonly expenseDate: BusinessDate;
    readonly grossAmount: string;
    readonly vendorId: string | null;
  },
): Promise<SimilarExpenseRow[]> {
  const filters = [
    eq(expenses.organizationId, organizationId),
    not(eq(expenses.id, input.excludeExpenseId)),
    eq(expenses.expenseDate, input.expenseDate),
    eq(expenses.grossAmount, input.grossAmount),
    eq(expenses.status, 'finalized'),
  ];
  if (input.vendorId) {
    filters.push(eq(expenses.vendorId, input.vendorId));
  }

  return db
    .select({
      id: expenses.id,
      description: expenses.description,
      expenseDate: expenses.expenseDate,
      grossAmount: expenses.grossAmount,
    })
    .from(expenses)
    .where(and(...filters))
    .limit(8);
}

export async function listCostCategories(
  db: DbExecutor,
  organizationId: string,
  family?: CostFamily,
): Promise<
  {
    id: string;
    key: string;
    name: string;
    family: CostFamily;
    isSystem: boolean;
    sortOrder: number;
    defaultAllocationMethod: AllocationMethod | null;
    defaultPeriodBehavior: CategoryPeriodBehavior | null;
  }[]
> {
  await seedDefaultCostCategories(db, organizationId);

  const conditions = [eq(costCategories.organizationId, organizationId), isNull(costCategories.archivedAt)];
  if (family) conditions.push(eq(costCategories.family, family));

  const rows = await db
    .select({
      id: costCategories.id,
      key: costCategories.key,
      name: costCategories.name,
      family: costCategories.family,
      isSystem: costCategories.isSystem,
      sortOrder: costCategories.sortOrder,
      defaultAllocationMethod: costCategories.defaultAllocationMethod,
      defaultPeriodBehavior: costCategories.defaultPeriodBehavior,
    })
    .from(costCategories)
    .where(and(...conditions))
    .orderBy(costCategories.sortOrder);

  return rows.map((row) => ({
    ...row,
    defaultPeriodBehavior: (row.defaultPeriodBehavior as CategoryPeriodBehavior | null) ?? null,
  }));
}
