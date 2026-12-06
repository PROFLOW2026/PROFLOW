import { and, desc, eq, gte, inArray, isNull, lte, notInArray, sql } from 'drizzle-orm';
import {
  apBillLines,
  apBills,
  apPoMatches,
  expenses,
  purchaseOrderLines,
  purchaseOrders,
  vendors,
} from '@drizzle/schema';
import {
  ORG_LIST_EXPORT_CAP,
  ORG_LIST_HARD_CAP,
  resolveListLimit,
  resolveListOffset,
} from '@/shared/db/list-limits';
import type { DbExecutor } from '@/shared/db/types';
import { cache } from 'react';
import {
  apBillSelectColumns,
  omitApBillInsertValues,
  omitApBillPatchValues,
  withApBillLegacyDefaults,
} from '@/modules/financials';
import type { ApBillStatus, ApMatchStatus } from '../domain/matching';

/**
 * AP repositories always filter by organizationId (app-layer tenancy).
 * RLS on ap_bills / ap_bill_lines / ap_po_matches is defense in depth only —
 * never rely on RLS alone for permission or cross-tenant FK integrity.
 */

export type ApBillRow = typeof apBills.$inferSelect;
export type ApBillLineRow = typeof apBillLines.$inferSelect;
export type ApPoMatchRow = typeof apPoMatches.$inferSelect;

export interface ApBillListItem extends ApBillRow {
  readonly vendorName: string | null;
}

function buildApBillListConditions(
  organizationId: string,
  options: {
    readonly fromDate?: string;
    readonly toDate?: string;
    readonly billIds?: readonly string[];
  },
) {
  const conditions = [eq(apBills.organizationId, organizationId), isNull(apBills.archivedAt)];
  if (options.fromDate) conditions.push(gte(apBills.billDate, options.fromDate));
  if (options.toDate) conditions.push(lte(apBills.billDate, options.toDate));
  if (options.billIds) {
    conditions.push(
      options.billIds.length === 0 ? sql`false` : inArray(apBills.id, [...options.billIds]),
    );
  }
  return conditions;
}

export async function countApBills(
  db: DbExecutor,
  organizationId: string,
  options: {
    readonly fromDate?: string;
    readonly toDate?: string;
    readonly billIds?: readonly string[];
  } = {},
): Promise<number> {
  const conditions = buildApBillListConditions(organizationId, options);
  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(apBills)
    .where(and(...conditions));

  return row?.count ?? 0;
}

const apBillListByTx = new WeakMap<
  object,
  Map<string, { limit: number; promise: Promise<ApBillListItem[]> }>
>();
const apBillListSlot = cache(
  () => new Map<string, { limit: number; promise: Promise<ApBillListItem[]> }>(),
);

function billListMap(
  store: Map<string, { limit: number; promise: Promise<ApBillListItem[]> }> | undefined,
  organizationId: string,
): { limit: number; promise: Promise<ApBillListItem[]> } | undefined {
  return store?.get(organizationId);
}

function rememberBillList(
  store: Map<string, { limit: number; promise: Promise<ApBillListItem[]> }> | undefined,
  organizationId: string,
  entry: { limit: number; promise: Promise<ApBillListItem[]> },
): void {
  if (!store) return;
  const current = store.get(organizationId);
  if (!current || current.limit < entry.limit) store.set(organizationId, entry);
}

function apBillListHardCap(limit: number | undefined): number {
  return limit != null && limit > ORG_LIST_HARD_CAP ? ORG_LIST_EXPORT_CAP : ORG_LIST_HARD_CAP;
}

async function queryApBillList(
  db: DbExecutor,
  organizationId: string,
  options: {
    readonly limit?: number;
    readonly offset?: number;
    readonly fromDate?: string;
    readonly toDate?: string;
    readonly billIds?: readonly string[];
  },
  resolvedLimit: number,
): Promise<ApBillListItem[]> {
  const conditions = buildApBillListConditions(organizationId, options);
  const billCols = await apBillSelectColumns(db);
  const rows = await db
    .select({
      ...billCols,
      vendorName: vendors.name,
    })
    .from(apBills)
    .leftJoin(vendors, eq(apBills.vendorId, vendors.id))
    .where(and(...conditions))
    .orderBy(desc(apBills.createdAt))
    .limit(resolvedLimit)
    .offset(resolveListOffset(options.offset));

  const billKeys = Object.keys(billCols);
  return rows.map((row) => {
    const bill = Object.fromEntries(billKeys.map((key) => [key, row[key as keyof typeof row]]));
    return {
      ...withApBillLegacyDefaults(bill as typeof apBills.$inferSelect),
      vendorName: row.vendorName,
    };
  });
}

export async function listApBills(
  db: DbExecutor,
  organizationId: string,
  options: {
    readonly limit?: number;
    readonly offset?: number;
    readonly fromDate?: string;
    readonly toDate?: string;
    readonly billIds?: readonly string[];
  } = {},
): Promise<ApBillListItem[]> {
  const hardCap = apBillListHardCap(options.limit);
  const resolvedLimit = resolveListLimit(options.limit, { hardCap });
  const shareable =
    options.fromDate == null &&
    options.toDate == null &&
    options.billIds == null &&
    resolveListOffset(options.offset) === 0;

  if (!shareable) {
    return queryApBillList(db, organizationId, options, resolvedLimit);
  }

  let requestMap: Map<string, { limit: number; promise: Promise<ApBillListItem[]> }> | undefined;
  try {
    requestMap = apBillListSlot();
  } catch {
    requestMap = undefined;
  }
  let txMap = apBillListByTx.get(db);
  if (!txMap) {
    txMap = new Map();
    apBillListByTx.set(db, txMap);
  }

  const existing = billListMap(txMap, organizationId) ?? billListMap(requestMap, organizationId);
  if (existing && existing.limit >= resolvedLimit) {
    rememberBillList(txMap, organizationId, existing);
    const rows = await existing.promise;
    return rows.slice(0, resolvedLimit);
  }

  let start!: () => void;
  const pending = new Promise<ApBillListItem[]>((resolve, reject) => {
    start = () => {
      queryApBillList(db, organizationId, options, resolvedLimit).then(resolve, (error: unknown) => {
        if (billListMap(txMap, organizationId)?.promise === pending) txMap.delete(organizationId);
        if (billListMap(requestMap, organizationId)?.promise === pending) {
          requestMap?.delete(organizationId);
        }
        reject(error);
      });
    };
  });
  const entry = { limit: resolvedLimit, promise: pending };
  rememberBillList(txMap, organizationId, entry);
  rememberBillList(requestMap, organizationId, entry);
  start();
  const rows = await pending;
  return rows.slice(0, resolvedLimit);
}

export async function findApBillById(
  db: DbExecutor,
  organizationId: string,
  id: string,
): Promise<ApBillRow | null> {
  const billCols = await apBillSelectColumns(db);
  const [row] = await db
    .select(billCols)
    .from(apBills)
    .where(and(eq(apBills.id, id), eq(apBills.organizationId, organizationId)))
    .limit(1);
  return row ? withApBillLegacyDefaults(row) : null;
}

export async function insertApBill(
  db: DbExecutor,
  values: typeof apBills.$inferInsert,
): Promise<ApBillRow> {
  const billCols = await apBillSelectColumns(db);
  const [row] = await db
    .insert(apBills)
    .values(await omitApBillInsertValues(db, values))
    .returning(billCols);
  if (!row) throw new Error('Failed to insert AP bill');
  return withApBillLegacyDefaults(row);
}

export async function insertApBillLines(
  db: DbExecutor,
  lines: (typeof apBillLines.$inferInsert)[],
): Promise<void> {
  if (lines.length === 0) return;
  await db.insert(apBillLines).values(lines);
}

export async function listApBillLines(
  db: DbExecutor,
  organizationId: string,
  apBillId: string,
): Promise<ApBillLineRow[]> {
  return db
    .select()
    .from(apBillLines)
    .where(and(eq(apBillLines.organizationId, organizationId), eq(apBillLines.apBillId, apBillId)))
    .orderBy(apBillLines.sortOrder);
}

export async function updateApBillStatus(
  db: DbExecutor,
  organizationId: string,
  id: string,
  status: ApBillStatus,
): Promise<ApBillRow | null> {
  const billCols = await apBillSelectColumns(db);
  const [row] = await db
    .update(apBills)
    .set({ status, updatedAt: new Date() })
    .where(and(eq(apBills.id, id), eq(apBills.organizationId, organizationId)))
    .returning(billCols);
  return row ? withApBillLegacyDefaults(row) : null;
}

export async function updateApBillFields(
  db: DbExecutor,
  organizationId: string,
  id: string,
  patch: Partial<Omit<typeof apBills.$inferInsert, 'id' | 'organizationId'>>,
): Promise<ApBillRow | null> {
  const billCols = await apBillSelectColumns(db);
  const [row] = await db
    .update(apBills)
    .set({ ...(await omitApBillPatchValues(db, patch)), updatedAt: new Date() })
    .where(and(eq(apBills.id, id), eq(apBills.organizationId, organizationId)))
    .returning(billCols);
  return row ? withApBillLegacyDefaults(row) : null;
}

export async function updateApBillLine(
  db: DbExecutor,
  organizationId: string,
  lineId: string,
  patch: Partial<typeof apBillLines.$inferInsert>,
): Promise<ApBillLineRow | null> {
  const [row] = await db
    .update(apBillLines)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(apBillLines.id, lineId), eq(apBillLines.organizationId, organizationId)))
    .returning();
  return row ?? null;
}

export async function deleteApBillLinesNotIn(
  db: DbExecutor,
  organizationId: string,
  apBillId: string,
  keepLineIds: readonly string[],
): Promise<void> {
  const conditions = [
    eq(apBillLines.organizationId, organizationId),
    eq(apBillLines.apBillId, apBillId),
  ];
  if (keepLineIds.length > 0) {
    conditions.push(notInArray(apBillLines.id, [...keepLineIds]));
  }
  await db.delete(apBillLines).where(and(...conditions));
}

export async function insertApPoMatch(
  db: DbExecutor,
  values: typeof apPoMatches.$inferInsert,
): Promise<ApPoMatchRow> {
  const [row] = await db.insert(apPoMatches).values(values).returning();
  if (!row) throw new Error('Failed to insert AP match');
  return row;
}

export async function findApPoMatchById(
  db: DbExecutor,
  organizationId: string,
  id: string,
): Promise<ApPoMatchRow | null> {
  const [row] = await db
    .select()
    .from(apPoMatches)
    .where(and(eq(apPoMatches.id, id), eq(apPoMatches.organizationId, organizationId)))
    .limit(1);
  return row ?? null;
}

export async function listApPoMatchesForBill(
  db: DbExecutor,
  organizationId: string,
  apBillId: string,
): Promise<ApPoMatchRow[]> {
  return db
    .select()
    .from(apPoMatches)
    .where(
      and(eq(apPoMatches.organizationId, organizationId), eq(apPoMatches.apBillId, apBillId)),
    )
    .orderBy(desc(apPoMatches.createdAt));
}

export async function updateApPoMatchStatus(
  db: DbExecutor,
  organizationId: string,
  id: string,
  status: ApMatchStatus,
): Promise<ApPoMatchRow | null> {
  const [row] = await db
    .update(apPoMatches)
    .set({ status, updatedAt: new Date() })
    .where(
      and(
        eq(apPoMatches.id, id),
        eq(apPoMatches.organizationId, organizationId),
        eq(apPoMatches.status, 'proposed'),
      ),
    )
    .returning();
  return row ?? null;
}

export async function listAcceptedMatchAmountsForBill(
  db: DbExecutor,
  organizationId: string,
  apBillId: string,
): Promise<string[]> {
  const rows = await db
    .select({ matchedAmount: apPoMatches.matchedAmount })
    .from(apPoMatches)
    .where(
      and(
        eq(apPoMatches.organizationId, organizationId),
        eq(apPoMatches.apBillId, apBillId),
        eq(apPoMatches.status, 'accepted'),
      ),
    );
  return rows.map((row) => row.matchedAmount);
}

/** Batch accepted match amounts keyed by bill id (cash-flow / rollups). */
export async function listAcceptedMatchAmountsForBills(
  db: DbExecutor,
  organizationId: string,
  apBillIds: readonly string[],
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (apBillIds.length === 0) return result;

  const rows = await db
    .select({
      apBillId: apPoMatches.apBillId,
      matchedAmount: apPoMatches.matchedAmount,
    })
    .from(apPoMatches)
    .where(
      and(
        eq(apPoMatches.organizationId, organizationId),
        inArray(apPoMatches.apBillId, [...apBillIds]),
        eq(apPoMatches.status, 'accepted'),
      ),
    );

  for (const row of rows) {
    const list = result.get(row.apBillId) ?? [];
    list.push(row.matchedAmount);
    result.set(row.apBillId, list);
  }
  return result;
}

/** Accepted + proposed amounts reserve capacity against the bill total. */
export async function listReservedMatchAmountsForBill(
  db: DbExecutor,
  organizationId: string,
  apBillId: string,
  options?: { readonly excludeMatchId?: string },
): Promise<string[]> {
  const filters = [
    eq(apPoMatches.organizationId, organizationId),
    eq(apPoMatches.apBillId, apBillId),
    inArray(apPoMatches.status, ['accepted', 'proposed']),
  ];

  const rows = await db
    .select({ id: apPoMatches.id, matchedAmount: apPoMatches.matchedAmount })
    .from(apPoMatches)
    .where(and(...filters));

  return rows
    .filter((row) => row.id !== options?.excludeMatchId)
    .map((row) => row.matchedAmount);
}

export async function listPurchaseOrderLinesForPo(
  db: DbExecutor,
  organizationId: string,
  purchaseOrderId: string,
): Promise<(typeof purchaseOrderLines.$inferSelect)[]> {
  return db
    .select()
    .from(purchaseOrderLines)
    .where(
      and(
        eq(purchaseOrderLines.organizationId, organizationId),
        eq(purchaseOrderLines.purchaseOrderId, purchaseOrderId),
      ),
    )
    .orderBy(purchaseOrderLines.sortOrder);
}

export async function findPurchaseOrderLineInOrg(
  db: DbExecutor,
  organizationId: string,
  lineId: string,
): Promise<(typeof purchaseOrderLines.$inferSelect) | null> {
  const [row] = await db
    .select()
    .from(purchaseOrderLines)
    .where(
      and(eq(purchaseOrderLines.id, lineId), eq(purchaseOrderLines.organizationId, organizationId)),
    )
    .limit(1);
  return row ?? null;
}

export async function assertVendorInOrganization(
  db: DbExecutor,
  organizationId: string,
  vendorId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: vendors.id })
    .from(vendors)
    .where(
      and(eq(vendors.id, vendorId), eq(vendors.organizationId, organizationId), isNull(vendors.archivedAt)),
    )
    .limit(1);
  return Boolean(row);
}

export async function findPurchaseOrderInOrg(
  db: DbExecutor,
  organizationId: string,
  purchaseOrderId: string,
): Promise<typeof purchaseOrders.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(purchaseOrders)
    .where(
      and(
        eq(purchaseOrders.id, purchaseOrderId),
        eq(purchaseOrders.organizationId, organizationId),
        isNull(purchaseOrders.archivedAt),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function findExpenseInOrg(
  db: DbExecutor,
  organizationId: string,
  expenseId: string,
): Promise<{ id: string; currency: string; grossAmount: string; vendorId: string | null } | null> {
  const [row] = await db
    .select({
      id: expenses.id,
      currency: expenses.currency,
      grossAmount: expenses.grossAmount,
      vendorId: expenses.vendorId,
      archivedAt: expenses.archivedAt,
    })
    .from(expenses)
    .where(and(eq(expenses.id, expenseId), eq(expenses.organizationId, organizationId)))
    .limit(1);

  if (!row || row.archivedAt) return null;
  return {
    id: row.id,
    currency: row.currency,
    grossAmount: row.grossAmount,
    vendorId: row.vendorId,
  };
}
