import { and, desc, eq, inArray } from 'drizzle-orm';
import { auditEvents, expenseInstallmentPayments } from '@drizzle/schema';
import { businessDate, type BusinessDate } from '@/shared/dates';
import {
  addMoney,
  fromNumericString,
  isPositiveMoney,
  money,
  roundMoney,
  subtractMoney,
  zeroMoney,
  type MoneyValue,
} from '@/shared/money';
import { AUDIT_ACTIONS, type AuditAction } from '@/shared/audit/actions';
import { redactSnapshot } from '@/shared/audit';
import { postgresSqlState } from '@/shared/db/postgres-sql-state';
import { logger } from '@/shared/observability';
import type { DbExecutor } from '@/shared/db/types';
import { withSavepointLock } from '@/shared/db/savepoint-lock';
import type { ExpensePaymentAuditRow } from '../domain/expense-installment-payment-evidence';
import {
  resolveInstallmentPaymentState,
  resolveVerifiedInstallmentPayments,
  type InstallmentPaymentResolution,
  type InstallmentPaymentSlice,
} from '../domain/expense-installment-payment-evidence';

const PAYMENT_ACTIONS = [
  AUDIT_ACTIONS.EXPENSE_PAYMENT_CONFIRMED,
  AUDIT_ACTIONS.EXPENSE_PAYMENT_CONFIRMATION_VOIDED,
] as const;

type TransactionCapableDb = DbExecutor & {
  transaction: <T>(fn: (tx: DbExecutor) => Promise<T>) => Promise<T>;
};

/** Nested Drizzle transaction → SAVEPOINT when already inside an outer RLS TX. */
function asTransactionCapable(db: DbExecutor): TransactionCapableDb {
  return db as TransactionCapableDb;
}

function postgresCauseMessage(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 8 && current && typeof current === 'object'; depth += 1) {
    const record = current as { message?: unknown; cause?: unknown };
    if (depth > 0 && typeof record.message === 'string' && record.message.length > 0) {
      return record.message;
    }
    current = record.cause;
  }
  return undefined;
}

/** Keep only the payment fields recognition reads, and coerce index text to a number. */
export function normalizePaymentAuditAfter(value: unknown): unknown {
  const parsed = typeof value === 'string'
    ? (() => {
        try {
          return JSON.parse(value) as unknown;
        } catch {
          return null;
        }
      })()
    : value;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return parsed ?? null;
  const record = { ...(parsed as Record<string, unknown>) };
  const rawIndex = record.installmentIndex ?? record.installment_index;
  if (typeof rawIndex === 'string' && /^-?\d+$/.test(rawIndex)) {
    record.installmentIndex = Number(rawIndex);
  }
  return record;
}

/**
 * Payment-confirmation audits for installment recognition.
 *
 * Uses Drizzle `inArray` (scalar binds) — never JS-array `::uuid[]` / `::text[]`
 * casts, which fail on the production pooler (`prepare: false`, SQLSTATE 42846).
 *
 * Soft-fail runs inside a nested Drizzle transaction (SAVEPOINT). Catching a
 * failed statement without a savepoint would leave the outer RLS TX aborted
 * (25P02) and previously poisoned attendance saves via broken manual SAVEPOINTs
 * (3B001). Callers must not invent verified payments from this miss.
 */
export async function loadExpensePaymentAuditsByExpenseIds(
  db: DbExecutor,
  organizationId: string,
  expenseIds: readonly string[],
): Promise<Map<string, readonly ExpensePaymentAuditRow[]>> {
  const map = new Map<string, ExpensePaymentAuditRow[]>();
  if (expenseIds.length === 0) return map;

  try {
    const rows = await withSavepointLock(db, () =>
      asTransactionCapable(db).transaction(async (tx) =>
        tx
          .select({
            entityId: auditEvents.entityId,
            action: auditEvents.action,
            createdAt: auditEvents.createdAt,
            after: auditEvents.after,
          })
          .from(auditEvents)
          .where(
            and(
              eq(auditEvents.organizationId, organizationId),
              eq(auditEvents.entityType, 'expense'),
              inArray(auditEvents.entityId, [...expenseIds]),
              inArray(auditEvents.action, [...PAYMENT_ACTIONS]),
            ),
          )
          .orderBy(auditEvents.createdAt),
      ),
    );

    for (const row of rows) {
      if (!row.entityId) continue;
      const createdAt =
        row.createdAt instanceof Date
          ? row.createdAt.toISOString()
          : new Date(row.createdAt).toISOString();
      const list = map.get(row.entityId) ?? [];
      list.push({
        action: row.action,
        createdAt,
        after: normalizePaymentAuditAfter(row.after),
      });
      map.set(row.entityId, list);
    }
    return map;
  } catch (error) {
    logger.error('expenses.payment_audit_read_failed', {
      sqlState: postgresSqlState(error) ?? null,
      message: error instanceof Error ? error.message : String(error),
      cause: postgresCauseMessage(error) ?? null,
    });
    // Nested TX / SAVEPOINT already rolled back. Callers must not invent
    // verified payments from this miss, and attendance saves must stay usable.
    return map;
  }
}

export type ExpenseInstallmentPaymentFields = {
  readonly id: string;
  readonly grossAmount: string;
  readonly currency: string;
  readonly installmentCount: number;
  readonly installmentStartDate: string | null;
  readonly expenseDate: string;
  readonly cashInstallmentSchedule: unknown;
  readonly installmentsPaidCount: number;
  readonly paidGrossAmount: string | null;
  readonly paidAt: string | null;
};

async function loadLedgerSlicesByExpenseIds(
  db: DbExecutor,
  organizationId: string,
  expenseIds: readonly string[],
  currencyByExpense: ReadonlyMap<string, string>,
): Promise<Map<string, InstallmentPaymentSlice[]>> {
  const byIndexByExpense = new Map<string, Map<number, InstallmentPaymentSlice>>();
  if (expenseIds.length === 0) return new Map();

  let rows;
  try {
    rows = await withSavepointLock(db, () =>
      asTransactionCapable(db).transaction(async (tx) =>
        tx
          .select({
            id: expenseInstallmentPayments.id,
            expenseId: expenseInstallmentPayments.expenseId,
            installmentIndex: expenseInstallmentPayments.installmentIndex,
            paymentSequence: expenseInstallmentPayments.paymentSequence,
            dueDate: expenseInstallmentPayments.dueDate,
            actualPaidAt: expenseInstallmentPayments.actualPaidAt,
            grossPaid: expenseInstallmentPayments.grossPaid,
            status: expenseInstallmentPayments.status,
            paymentReference: expenseInstallmentPayments.paymentReference,
            reversesPaymentId: expenseInstallmentPayments.reversesPaymentId,
          })
          .from(expenseInstallmentPayments)
          .where(
            and(
              eq(expenseInstallmentPayments.organizationId, organizationId),
              inArray(expenseInstallmentPayments.expenseId, [...expenseIds]),
              inArray(expenseInstallmentPayments.status, ['paid', 'voided', 'credited']),
            ),
          )
          .orderBy(expenseInstallmentPayments.installmentIndex, expenseInstallmentPayments.createdAt),
      ),
    );
  } catch (error) {
    throw error;
  }

  const reversedGrossByPaymentId = new Map<string, ReturnType<typeof zeroMoney>>();
  for (const row of rows) {
    if (row.status === 'paid' || !row.reversesPaymentId) continue;
    const currency = currencyByExpense.get(row.expenseId ?? '') ?? 'ILS';
    const reversal = fromNumericString(String(row.grossPaid), currency);
    if (!reversal) continue;
    const key = row.reversesPaymentId;
    const prior = reversedGrossByPaymentId.get(key) ?? zeroMoney(currency);
    reversedGrossByPaymentId.set(key, roundMoney(addMoney(prior, reversal)));
  }

  for (const row of rows) {
    if (row.status !== 'paid') continue;
    const resolvedIndex =
      row.installmentIndex ??
      (row.paymentSequence != null && row.paymentSequence > 0 ? row.paymentSequence - 1 : null);
    if (!row.expenseId || resolvedIndex == null || !row.actualPaidAt) continue;
    const currency = currencyByExpense.get(row.expenseId) ?? 'ILS';
    const gross = fromNumericString(String(row.grossPaid), currency);
    if (!gross) continue;
    const reversed = reversedGrossByPaymentId.get(row.id) ?? zeroMoney(currency);
    const effective = roundMoney(subtractMoney(gross, reversed));
    if (!isPositiveMoney(effective)) continue;
    const byIndex = byIndexByExpense.get(row.expenseId) ?? new Map<number, InstallmentPaymentSlice>();
    byIndex.set(resolvedIndex, {
      installmentIndex: resolvedIndex,
      dueDate: row.dueDate ? businessDate(String(row.dueDate)) : null,
      actualPaidAt: businessDate(String(row.actualPaidAt)),
      grossPaid: effective,
      verification: 'verified',
      source: 'ledger',
      paymentReference: row.paymentReference,
    });
    byIndexByExpense.set(row.expenseId, byIndex);
  }
  const slicesByExpense = new Map<string, InstallmentPaymentSlice[]>();
  for (const [expenseId, byIndex] of byIndexByExpense) {
    slicesByExpense.set(
      expenseId,
      [...byIndex.values()].sort((a, b) => a.installmentIndex - b.installmentIndex),
    );
  }
  return slicesByExpense;
}

function netAndVatFromPaymentGross(
  grossPaid: MoneyValue,
  expenseNetAmount: string,
  expenseGrossAmount: string,
): { readonly netPaid: MoneyValue; readonly vatPaid: MoneyValue } {
  const currency = grossPaid.currency;
  const netTotal = fromNumericString(expenseNetAmount, currency);
  const grossTotal = fromNumericString(expenseGrossAmount, currency);
  if (!netTotal || !grossTotal || !isPositiveMoney(grossTotal)) {
    return { netPaid: grossPaid, vatPaid: zeroMoney(currency) };
  }
  const ratio = Number(netTotal.amount) / Number(grossTotal.amount);
  const netPaid = roundMoney(money(String(Number(grossPaid.amount) * ratio), currency));
  const vatPaid = roundMoney(subtractMoney(grossPaid, netPaid));
  return { netPaid, vatPaid };
}

export async function writeExpensePaymentAuditEvent(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly actorUserId: string | null;
    readonly action: AuditAction;
    readonly entityId: string;
    readonly before?: unknown;
    readonly after?: unknown;
  },
): Promise<string> {
  const [row] = await db
    .insert(auditEvents)
    .values({
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      action: input.action,
      entityType: 'expense',
      entityId: input.entityId,
      before: input.before === undefined ? null : redactSnapshot(input.before),
      after: input.after === undefined ? null : redactSnapshot(input.after),
    })
    .returning({ id: auditEvents.id });
  return row!.id;
}

export type RecordInstallmentPaymentLedgerInput = {
  readonly organizationId: string;
  readonly expenseId: string;
  readonly installmentIndex: number | null;
  readonly dueDate: BusinessDate | null;
  readonly actualPaidAt: BusinessDate;
  readonly grossPaid: MoneyValue;
  readonly expenseNetAmount: string;
  readonly expenseGrossAmount: string;
  readonly paymentReference: string | null;
  readonly auditEventId: string;
};

/** Append paid row to expense_installment_payments (0180). Idempotent per audit event. */
export async function recordInstallmentPaymentPaidLedgerRow(
  db: DbExecutor,
  input: RecordInstallmentPaymentLedgerInput,
): Promise<void> {
  const { netPaid, vatPaid } = netAndVatFromPaymentGross(
    input.grossPaid,
    input.expenseNetAmount,
    input.expenseGrossAmount,
  );
  const indexKey = input.installmentIndex == null ? 'lump' : String(input.installmentIndex);
  const idempotencyKey = `expense:${input.expenseId}:inst:${indexKey}:${input.auditEventId}`;

  // ON CONFLICT DO NOTHING — never abort the outer RLS TX on duplicate keys.
  await db
    .insert(expenseInstallmentPayments)
    .values({
      organizationId: input.organizationId,
      expenseId: input.expenseId,
      installmentIndex: input.installmentIndex,
      dueDate: input.dueDate,
      actualPaidAt: input.actualPaidAt,
      grossPaid: input.grossPaid.amount,
      netPaid: netPaid.amount,
      vatPaid: vatPaid.amount,
      status: 'paid',
      paymentReference: input.paymentReference,
      auditEventId: input.auditEventId,
      idempotencyKey,
    })
    .onConflictDoNothing();
}

/**
 * Correct the latest paid ledger fact in place and keep every prior row.
 * The audit event stores the previous date and amount.
 */
export async function reviseLatestPaidLedgerForCorrection(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly expenseId: string;
    readonly paidAt: BusinessDate;
    readonly grossPaid: MoneyValue;
    readonly expenseNetAmount: string;
    readonly expenseGrossAmount: string;
    readonly replaceAmounts: boolean;
  },
): Promise<void> {
  try {
    const rows = await db
      .select({
        id: expenseInstallmentPayments.id,
        installmentIndex: expenseInstallmentPayments.installmentIndex,
      })
      .from(expenseInstallmentPayments)
      .where(
        and(
          eq(expenseInstallmentPayments.organizationId, input.organizationId),
          eq(expenseInstallmentPayments.expenseId, input.expenseId),
          eq(expenseInstallmentPayments.status, 'paid'),
        ),
      )
      .orderBy(desc(expenseInstallmentPayments.createdAt));
    const latest = rows[0];
    if (!latest) return;
    const replace =
      input.replaceAmounts && rows.length === 1 && latest.installmentIndex == null;
    const amounts = replace
      ? netAndVatFromPaymentGross(input.grossPaid, input.expenseNetAmount, input.expenseGrossAmount)
      : null;
    await db
      .update(expenseInstallmentPayments)
      .set({
        actualPaidAt: input.paidAt,
        ...(amounts
          ? {
              grossPaid: input.grossPaid.amount,
              netPaid: amounts.netPaid.amount,
              vatPaid: amounts.vatPaid.amount,
            }
          : {}),
      })
      .where(
        and(
          eq(expenseInstallmentPayments.id, latest.id),
          eq(expenseInstallmentPayments.organizationId, input.organizationId),
        ),
      );
  } catch (error) {
    throw error;
  }
}

/** Void every effective paid ledger row for an expense (full payment confirmation void). */
export async function voidInstallmentPaymentLedgerForExpense(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly expenseId: string;
    readonly auditEventId: string;
  },
): Promise<void> {
  let paidRows;
  try {
    paidRows = await asTransactionCapable(db).transaction(async (tx) =>
      tx
        .select({
          id: expenseInstallmentPayments.id,
          installmentIndex: expenseInstallmentPayments.installmentIndex,
          grossPaid: expenseInstallmentPayments.grossPaid,
          netPaid: expenseInstallmentPayments.netPaid,
          vatPaid: expenseInstallmentPayments.vatPaid,
        })
        .from(expenseInstallmentPayments)
        .where(
          and(
            eq(expenseInstallmentPayments.organizationId, input.organizationId),
            eq(expenseInstallmentPayments.expenseId, input.expenseId),
            eq(expenseInstallmentPayments.status, 'paid'),
          ),
        ),
    );
  } catch (error) {
    throw error;
  }

  for (const paid of paidRows) {
    const idempotencyKey = `void:${paid.id}:${input.auditEventId}`;
    await db
      .insert(expenseInstallmentPayments)
      .values({
        organizationId: input.organizationId,
        expenseId: input.expenseId,
        installmentIndex: paid.installmentIndex,
        grossPaid: paid.grossPaid,
        netPaid: paid.netPaid,
        vatPaid: paid.vatPaid,
        status: 'voided',
        reversesPaymentId: paid.id,
        auditEventId: input.auditEventId,
        idempotencyKey,
      })
      .onConflictDoNothing();
  }
}

function resolutionInput(
  row: ExpenseInstallmentPaymentFields,
  audits: readonly ExpensePaymentAuditRow[],
  ledgerSlices: readonly InstallmentPaymentSlice[],
) {
  return {
    grossAmount: row.grossAmount,
    currency: row.currency,
    installmentCount: row.installmentCount,
    installmentStartDate: row.installmentStartDate ?? row.expenseDate,
    expenseDate: row.expenseDate,
    cashInstallmentSchedule: row.cashInstallmentSchedule,
    installmentsPaidCount: row.installmentsPaidCount,
    paidGrossAmount: row.paidGrossAmount,
    paidAt: row.paidAt,
    audits,
    ledgerSlices,
  };
}

export async function loadInstallmentPaymentStateByExpenseIds(
  db: DbExecutor,
  organizationId: string,
  expenseRows: readonly ExpenseInstallmentPaymentFields[],
): Promise<Map<string, InstallmentPaymentResolution>> {
  const expenseIds = expenseRows.map((row) => row.id);
  const currencyByExpense = new Map(expenseRows.map((row) => [row.id, row.currency]));
  const auditsByExpense = await loadExpensePaymentAuditsByExpenseIds(db, organizationId, expenseIds);
  const ledgerByExpense = await loadLedgerSlicesByExpenseIds(
    db,
    organizationId,
    expenseIds,
    currencyByExpense,
  );

  const map = new Map<string, InstallmentPaymentResolution>();
  for (const row of expenseRows) {
    const audits = auditsByExpense.get(row.id) ?? [];
    const ledgerSlices = ledgerByExpense.get(row.id) ?? [];
    map.set(row.id, resolveInstallmentPaymentState(resolutionInput(row, audits, ledgerSlices)));
  }
  return map;
}

export async function loadVerifiedInstallmentPaymentsByExpenseIds(
  db: DbExecutor,
  organizationId: string,
  expenseRows: readonly ExpenseInstallmentPaymentFields[],
): Promise<Map<string, readonly InstallmentPaymentSlice[]>> {
  const expenseIds = expenseRows.map((row) => row.id);
  const currencyByExpense = new Map(expenseRows.map((row) => [row.id, row.currency]));
  const auditsByExpense = await loadExpensePaymentAuditsByExpenseIds(db, organizationId, expenseIds);
  const ledgerByExpense = await loadLedgerSlicesByExpenseIds(
    db,
    organizationId,
    expenseIds,
    currencyByExpense,
  );

  const map = new Map<string, readonly InstallmentPaymentSlice[]>();
  for (const row of expenseRows) {
    const audits = auditsByExpense.get(row.id) ?? [];
    const ledgerSlices = ledgerByExpense.get(row.id) ?? [];
    map.set(row.id, resolveVerifiedInstallmentPayments(resolutionInput(row, audits, ledgerSlices)));
  }
  return map;
}
