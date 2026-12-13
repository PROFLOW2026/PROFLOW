import { and, desc, eq, gte, inArray, isNull, lte, ne, notInArray, or, sql } from 'drizzle-orm';
import {
  billingLines,
  billingRecords,
  changeOrders,
  clients,
  contracts,
  externalStatutoryDocuments,
  projects,
} from '@drizzle/schema';
import { businessDate, todayInTimeZone, type BusinessDate } from '@/shared/dates';
import type { DbExecutor } from '@/shared/db/types';
import { addMoney, fromNumericString, type MoneyValue } from '@/shared/money';
import { isCollectionFollowUpColumnSet } from '../domain/collection-follow-up';
import {
  billingListQueryLimit,
  billingListUsesPostCollectionFilter,
  finalizeBillingSummariesForListFilter,
} from '../domain/billing-list-filter';
import { signedBillingAmount } from '../domain/outstanding';
import {
  computeRecordRevenuePosition,
  deriveCollectionStatusFromOpen,
  type PaymentAmountInput,
} from '../domain/revenue-position';
import type {
  BillingKind,
  BillingLineRecord,
  BillingListFilters,
  BillingRecordDetail,
  BillingRecordStatus,
  BillingRecordSummary,
  BillingContractOption,
  PaymentRecordStatus,
  PaymentSummary,
  ProjectOption,
  CustomerSnapshot,
  TaxSnapshot,
  UnbilledChangeOrder,
} from '../domain/types';
import { listPaidAmountRowsByBillingRecordIds, listPaymentRowsForBillingRecord } from './payments.repository';

function mapMoney(amount: string, currency: string): MoneyValue {
  return fromNumericString(amount, currency)!;
}

function mapCustomerSnapshot(value: unknown): CustomerSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as CustomerSnapshot;
  if (typeof row.name !== 'string') return null;
  return row;
}

function mapTaxSnapshot(value: unknown): TaxSnapshot | null {
  if (!value || typeof value !== 'object') return null;
  const snapshot = value as TaxSnapshot;
  if (
    typeof snapshot.subtotalAmount !== 'string' ||
    typeof snapshot.totalAmount !== 'string' ||
    typeof snapshot.currency !== 'string'
  ) {
    return null;
  }
  return snapshot;
}

export interface BillingRecordInsertRow {
  readonly projectId: string;
  readonly clientId: string | null;
  readonly contractId?: string | null;
  readonly sourceKind?: string;
  readonly sourceId?: string | null;
  readonly kind: BillingKind;
  readonly reference: string | null;
  readonly issueDate: BusinessDate;
  readonly dueDate: BusinessDate | null;
  readonly paymentTermId?: string | null;
  readonly subtotalAmount: string;
  readonly taxAmount: string | null;
  readonly totalAmount: string;
  readonly vatMode?: string | null;
  readonly currency: string;
  readonly retentionAmount?: string;
  readonly retentionHeldRemaining?: string;
  readonly externalDocumentId: string | null;
  readonly notes: string | null;
  readonly voidsBillingRecordId: string | null;
  readonly createdByUserId: string | null;
  readonly customerSnapshot?: CustomerSnapshot | null;
}

export interface BillingLineInsertRow {
  readonly description: string;
  readonly lineTotal: string;
  readonly currency: string;
  readonly changeOrderId: string | null;
  readonly sortOrder: number;
}

export interface BillingRecordUpdateRow {
  readonly projectId?: string;
  readonly clientId?: string | null;
  readonly reference?: string | null;
  readonly issueDate?: BusinessDate;
  readonly dueDate?: BusinessDate | null;
  readonly subtotalAmount?: string;
  readonly taxAmount?: string | null;
  readonly totalAmount?: string;
  readonly vatMode?: string | null;
  readonly currency?: string;
  readonly retentionAmount?: string;
  readonly retentionHeldRemaining?: string;
  readonly externalDocumentId?: string | null;
  readonly notes?: string | null;
  readonly status?: BillingRecordStatus;
  readonly taxSnapshot?: TaxSnapshot | null;
  readonly customerSnapshot?: CustomerSnapshot | null;
  readonly finalizedAt?: Date | null;
  readonly voidedAt?: Date | null;
}

function mapPayment(row: {
  id: string;
  amount: string;
  currency: string;
  paymentDate: string;
  method: string | null;
  reference: string | null;
  status: PaymentRecordStatus;
  notes: string | null;
}): PaymentSummary {
  return {
    id: row.id,
    amount: mapMoney(row.amount, row.currency),
    paymentDate: row.paymentDate as BusinessDate,
    method: row.method,
    reference: row.reference,
    status: row.status,
    notes: row.notes,
  };
}

function buildSummary(
  row: {
    id: string;
    projectId: string | null;
    projectName: string | null;
    clientId: string | null;
    clientDirectoryName?: string | null;
    customerSnapshot?: unknown;
    contractId?: string | null;
    contractName?: string | null;
    reference: string | null;
    issueDate: string;
    dueDate: string | null;
    status: BillingRecordStatus;
    kind: BillingKind;
    totalAmount: string;
    currency: string;
    subtotalAmount?: string;
    taxAmount?: string | null;
    retentionAmount?: string;
    retentionHeldRemaining?: string;
  },
  payments: readonly PaymentAmountInput[],
  today: BusinessDate,
): BillingRecordSummary {
  const totalAmount = mapMoney(row.totalAmount, row.currency);
  const subtotalAmount = row.subtotalAmount
    ? mapMoney(row.subtotalAmount, row.currency)
    : totalAmount;
  const taxAmount =
    row.taxAmount != null && row.taxAmount !== ''
      ? mapMoney(row.taxAmount, row.currency)
      : null;
  const retentionHeldRemaining = row.retentionHeldRemaining
    ? mapMoney(row.retentionHeldRemaining, row.currency)
    : undefined;

  const position = computeRecordRevenuePosition(
    {
      kind: row.kind,
      status: row.status,
      totalAmount,
      subtotalAmount,
      taxAmount,
      payments,
      retentionHeldRemaining,
    },
    row.currency,
  );

  const paidAmount = position?.paid.net ?? mapMoney('0', row.currency);
  const paidGrossAmount = position?.paid.gross ?? mapMoney('0', row.currency);
  const outstandingAmount = position?.open.net ?? mapMoney('0', row.currency);
  const outstandingGrossAmount = position?.open.gross ?? mapMoney('0', row.currency);
  const collectionStatus = position
    ? deriveCollectionStatusFromOpen(
        position.open,
        position.paid,
        row.dueDate as BusinessDate | null,
        today,
        row.status,
      )
    : null;

  const snapshotName = mapCustomerSnapshot(row.customerSnapshot)?.name?.trim();
  const clientName =
    snapshotName || row.clientDirectoryName?.trim() || null;

  return {
    id: row.id,
    projectId: row.projectId,
    projectName: row.projectName,
    contractId: row.contractId ?? null,
    contractName: row.contractName ?? null,
    clientId: row.clientId,
    clientName,
    reference: row.reference,
    issueDate: row.issueDate as BusinessDate,
    dueDate: row.dueDate as BusinessDate | null,
    status: row.status,
    kind: row.kind,
    totalAmount,
    subtotalAmount,
    taxAmount,
    paidAmount,
    paidGrossAmount,
    outstandingAmount,
    outstandingGrossAmount,
    retentionAmount: row.retentionAmount
      ? mapMoney(row.retentionAmount, row.currency)
      : mapMoney('0', row.currency),
    retentionHeldRemaining: retentionHeldRemaining ?? mapMoney('0', row.currency),
    collectionStatus,
  };
}

export async function findProjectInOrganization(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<ProjectOption | null> {
  const [row] = await db
    .select({
      id: projects.id,
      name: projects.name,
      currency: projects.currency,
      clientId: projects.clientId,
    })
    .from(projects)
    .where(
      and(
        eq(projects.organizationId, organizationId),
        eq(projects.id, projectId),
        isNull(projects.archivedAt),
      ),
    )
    .limit(1);

  return row ?? null;
}

export async function listProjectOptions(
  db: DbExecutor,
  organizationId: string,
): Promise<ProjectOption[]> {
  return db
    .select({
      id: projects.id,
      name: projects.name,
      currency: projects.currency,
      clientId: projects.clientId,
    })
    .from(projects)
    .where(and(eq(projects.organizationId, organizationId), isNull(projects.archivedAt)))
    .orderBy(projects.name);
}

export async function listBillingContractOptions(
  db: DbExecutor,
  organizationId: string,
  projectId?: string,
): Promise<BillingContractOption[]> {
  return db
    .select({
      id: contracts.id,
      projectId: contracts.projectId,
      name: contracts.name,
      contractNumber: contracts.contractNumber,
      isPrimary: contracts.isPrimary,
    })
    .from(contracts)
    .where(
      and(
        eq(contracts.organizationId, organizationId),
        isNull(contracts.archivedAt),
        projectId ? eq(contracts.projectId, projectId) : undefined,
      ),
    )
    .orderBy(desc(contracts.isPrimary), contracts.createdAt);
}

export async function insertBillingRecord(
  db: DbExecutor,
  organizationId: string,
  row: BillingRecordInsertRow,
): Promise<string> {
  const [inserted] = await db
    .insert(billingRecords)
    .values({
      organizationId,
      status: 'draft',
      taxSnapshot: null,
      finalizedAt: null,
      voidedAt: null,
      ...row,
    })
    .returning({ id: billingRecords.id });

  return inserted!.id;
}

export async function replaceBillingLines(
  db: DbExecutor,
  organizationId: string,
  billingRecordId: string,
  lines: readonly BillingLineInsertRow[],
): Promise<void> {
  await db
    .delete(billingLines)
    .where(
      and(
        eq(billingLines.organizationId, organizationId),
        eq(billingLines.billingRecordId, billingRecordId),
      ),
    );

  if (lines.length === 0) return;

  await db.insert(billingLines).values(
    lines.map((line) => ({
      organizationId,
      billingRecordId,
      description: line.description,
      lineTotal: line.lineTotal,
      currency: line.currency,
      changeOrderId: line.changeOrderId,
      sortOrder: line.sortOrder,
      taxSnapshot: null,
    })),
  );
}

export async function updateBillingRecordRow(
  db: DbExecutor,
  organizationId: string,
  billingRecordId: string,
  patch: BillingRecordUpdateRow,
): Promise<void> {
  await db
    .update(billingRecords)
    .set(patch)
    .where(
      and(eq(billingRecords.organizationId, organizationId), eq(billingRecords.id, billingRecordId)),
    );
}

export interface BillingCollectionFollowUpRow {
  readonly collectionContactedAt: BusinessDate | null;
  readonly collectionNextFollowUpAt: BusinessDate | null;
  readonly collectionPromiseToPayDate: BusinessDate | null;
  readonly collectionNote: string | null;
}

const EMPTY_COLLECTION_FOLLOW_UP: BillingCollectionFollowUpRow = {
  collectionContactedAt: null,
  collectionNextFollowUpAt: null,
  collectionPromiseToPayDate: null,
  collectionNote: null,
};

/** True when migration 0130 has not added the collection columns yet. */
export function isMissingCollectionColumnError(error: unknown): boolean {
  const texts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (current instanceof Error) {
      texts.push(current.message);
      const code = (current as Error & { code?: string }).code;
      if (code) texts.push(code);
      current = current.cause;
      continue;
    }
    texts.push(String(current));
    break;
  }
  return texts.some((text) => {
    const lower = text.toLowerCase();
    return (
      lower.includes('42703') ||
      (lower.includes('collection_contacted_at') && lower.includes('does not exist'))
    );
  });
}

/**
 * Collection columns are additive (migration 0130). A missing column must not
 * abort the billing-detail transaction or hide the rest of the invoice.
 */
async function readBillingCollectionFollowUp(
  db: DbExecutor,
  organizationId: string,
  billingRecordId: string,
): Promise<BillingCollectionFollowUpRow> {
  await db.execute(sql`savepoint pf_collection_read`);
  try {
    const [row] = await db
      .select({
        collectionContactedAt: billingRecords.collectionContactedAt,
        collectionNextFollowUpAt: billingRecords.collectionNextFollowUpAt,
        collectionPromiseToPayDate: billingRecords.collectionPromiseToPayDate,
        collectionNote: billingRecords.collectionNote,
      })
      .from(billingRecords)
      .where(
        and(eq(billingRecords.organizationId, organizationId), eq(billingRecords.id, billingRecordId)),
      )
      .limit(1);
    await db.execute(sql`release savepoint pf_collection_read`);
    if (!row) return EMPTY_COLLECTION_FOLLOW_UP;
    return {
      collectionContactedAt: row.collectionContactedAt ? businessDate(row.collectionContactedAt) : null,
      collectionNextFollowUpAt: row.collectionNextFollowUpAt
        ? businessDate(row.collectionNextFollowUpAt)
        : null,
      collectionPromiseToPayDate: row.collectionPromiseToPayDate
        ? businessDate(row.collectionPromiseToPayDate)
        : null,
      collectionNote: row.collectionNote,
    };
  } catch (error) {
    await db.execute(sql`rollback to savepoint pf_collection_read`);
    await db.execute(sql`release savepoint pf_collection_read`);
    if (isMissingCollectionColumnError(error)) return EMPTY_COLLECTION_FOLLOW_UP;
    throw error;
  }
}

function collectionColumnAssignment(patch: BillingCollectionFollowUpRow) {
  const assignment = {
    collectionContactedAt: patch.collectionContactedAt,
    collectionNextFollowUpAt: patch.collectionNextFollowUpAt,
    collectionPromiseToPayDate: patch.collectionPromiseToPayDate,
    collectionNote: patch.collectionNote,
  };
  if (!isCollectionFollowUpColumnSet(Object.keys(assignment))) {
    throw new Error('Collection follow-up update must write only the four collection columns');
  }
  return assignment;
}

async function writeCollectionColumns(
  db: DbExecutor,
  organizationId: string,
  billingRecordId: string,
  patch: BillingCollectionFollowUpRow,
): Promise<void> {
  await db
    .update(billingRecords)
    .set(collectionColumnAssignment(patch))
    .where(
      and(eq(billingRecords.organizationId, organizationId), eq(billingRecords.id, billingRecordId)),
    );
}

export async function updateBillingCollectionFollowUpRow(
  db: DbExecutor,
  organizationId: string,
  billingRecordId: string,
  patch: BillingCollectionFollowUpRow,
): Promise<void> {
  await writeCollectionColumns(db, organizationId, billingRecordId, patch);
}

export async function findBillingRecordById(
  db: DbExecutor,
  organizationId: string,
  billingRecordId: string,
  timezone: string,
): Promise<BillingRecordDetail | null> {
  const today = todayInTimeZone(timezone);

  const [row] = await db
    .select({
      id: billingRecords.id,
      projectId: billingRecords.projectId,
      projectName: projects.name,
      clientId: billingRecords.clientId,
      projectClientId: projects.clientId,
      contractId: billingRecords.contractId,
      contractName: contracts.name,
      contractNumber: contracts.contractNumber,
      reference: billingRecords.reference,
      issueDate: billingRecords.issueDate,
      dueDate: billingRecords.dueDate,
      status: billingRecords.status,
      kind: billingRecords.kind,
      subtotalAmount: billingRecords.subtotalAmount,
      taxAmount: billingRecords.taxAmount,
      totalAmount: billingRecords.totalAmount,
      vatMode: billingRecords.vatMode,
      currency: billingRecords.currency,
      retentionAmount: billingRecords.retentionAmount,
      retentionHeldRemaining: billingRecords.retentionHeldRemaining,
      taxSnapshot: billingRecords.taxSnapshot,
      customerSnapshot: billingRecords.customerSnapshot,
      finalizedAt: billingRecords.finalizedAt,
      voidedAt: billingRecords.voidedAt,
      voidsBillingRecordId: billingRecords.voidsBillingRecordId,
      externalDocumentId: billingRecords.externalDocumentId,
      notes: billingRecords.notes,
      sourceKind: billingRecords.sourceKind,
      sourceId: billingRecords.sourceId,
    })
    .from(billingRecords)
    .leftJoin(projects, eq(projects.id, billingRecords.projectId))
    .leftJoin(contracts, eq(contracts.id, billingRecords.contractId))
    .where(
      and(eq(billingRecords.organizationId, organizationId), eq(billingRecords.id, billingRecordId)),
    )
    .limit(1);

  if (!row) return null;

  const paymentRows = await listPaymentRowsForBillingRecord(
    db,
    organizationId,
    billingRecordId,
  );

  const lineRows = await db
    .select({
      id: billingLines.id,
      description: billingLines.description,
      lineTotal: billingLines.lineTotal,
      currency: billingLines.currency,
      changeOrderId: billingLines.changeOrderId,
      sortOrder: billingLines.sortOrder,
    })
    .from(billingLines)
    .where(
      and(
        eq(billingLines.organizationId, organizationId),
        eq(billingLines.billingRecordId, billingRecordId),
      ),
    )
    .orderBy(billingLines.sortOrder);

  const appliedRows = await listPaidAmountRowsByBillingRecordIds(db, organizationId, [
    billingRecordId,
  ]);
  const paymentInputs: PaymentAmountInput[] = appliedRows.map((payment) => ({
    amount: mapMoney(payment.amount, payment.currency),
    amountBasis: payment.amountBasis,
    status: payment.status,
  }));

  const privateBill = row.sourceKind === 'private_work';
  const clientId = privateBill ? row.clientId : (row.clientId ?? row.projectClientId);
  const summary = buildSummary(
    {
      id: row.id,
      projectId: row.projectId,
      projectName: row.projectName,
      clientId,
      customerSnapshot: row.customerSnapshot,
      contractId: row.contractId,
      contractName: row.contractName ?? row.contractNumber,
      reference: row.reference,
      issueDate: row.issueDate,
      dueDate: row.dueDate,
      status: row.status,
      kind: row.kind,
      subtotalAmount: row.subtotalAmount,
      taxAmount: row.taxAmount,
      totalAmount: row.totalAmount,
      currency: row.currency,
      retentionAmount: row.retentionAmount,
      retentionHeldRemaining: row.retentionHeldRemaining,
    },
    paymentInputs,
    today,
  );

  const lines: BillingLineRecord[] = lineRows.map((line) => ({
    id: line.id,
    description: line.description,
    lineTotal: mapMoney(line.lineTotal, line.currency),
    changeOrderId: line.changeOrderId,
    sortOrder: line.sortOrder,
  }));

  const paymentSummaries = paymentRows.map(mapPayment);
  const followUp = await readBillingCollectionFollowUp(db, organizationId, billingRecordId);

  return {
    ...summary,
    clientId,
    sourceKind: row.sourceKind,
    sourceId: row.sourceId,
    subtotalAmount: mapMoney(row.subtotalAmount, row.currency),
    taxAmount: row.taxAmount ? mapMoney(row.taxAmount, row.currency) : null,
    vatMode: row.vatMode ?? null,
    taxSnapshot: mapTaxSnapshot(row.taxSnapshot),
    customerSnapshot: mapCustomerSnapshot(row.customerSnapshot),
    finalizedAt: row.finalizedAt,
    voidedAt: row.voidedAt,
    voidsBillingRecordId: row.voidsBillingRecordId,
    externalDocumentId: row.externalDocumentId,
    notes: row.notes,
    collectionContactedAt: followUp.collectionContactedAt,
    collectionNextFollowUpAt: followUp.collectionNextFollowUpAt,
    collectionPromiseToPayDate: followUp.collectionPromiseToPayDate,
    collectionNote: followUp.collectionNote,
    lines,
    payments: paymentSummaries,
  };
}

export async function listBillingRecords(
  db: DbExecutor,
  organizationId: string,
  filters: BillingListFilters,
  timezone: string,
): Promise<BillingRecordSummary[]> {
  const today = todayInTimeZone(timezone);
  const limit = filters.limit ?? 100;
  const offset = filters.offset ?? 0;
  const filter = filters.filter ?? 'all';
  const queryLimit = billingListQueryLimit(filter, limit);

  const rows = await db
    .select({
      id: billingRecords.id,
      projectId: billingRecords.projectId,
      projectName: projects.name,
      clientId: billingRecords.clientId,
      projectClientId: projects.clientId,
      clientDirectoryName: clients.name,
      customerSnapshot: billingRecords.customerSnapshot,
      contractId: billingRecords.contractId,
      contractName: contracts.name,
      contractNumber: contracts.contractNumber,
      reference: billingRecords.reference,
      issueDate: billingRecords.issueDate,
      dueDate: billingRecords.dueDate,
      status: billingRecords.status,
      kind: billingRecords.kind,
      subtotalAmount: billingRecords.subtotalAmount,
      taxAmount: billingRecords.taxAmount,
      totalAmount: billingRecords.totalAmount,
      currency: billingRecords.currency,
      retentionAmount: billingRecords.retentionAmount,
      retentionHeldRemaining: billingRecords.retentionHeldRemaining,
    })
    .from(billingRecords)
    .leftJoin(projects, eq(projects.id, billingRecords.projectId))
    .leftJoin(clients, eq(clients.id, billingRecords.clientId))
    .leftJoin(contracts, eq(contracts.id, billingRecords.contractId))
    .where(
      and(
        eq(billingRecords.organizationId, organizationId),
        isNull(billingRecords.archivedAt),
        ne(billingRecords.sourceKind, 'private_work'),
        filters.projectId ? eq(billingRecords.projectId, filters.projectId) : undefined,
        filters.contractId ? eq(billingRecords.contractId, filters.contractId) : undefined,
        filters.clientId
          ? or(
              eq(billingRecords.clientId, filters.clientId),
              eq(projects.clientId, filters.clientId),
            )
          : undefined,
        filters.fromDate ? gte(billingRecords.issueDate, filters.fromDate as BusinessDate) : undefined,
        filters.toDate ? lte(billingRecords.issueDate, filters.toDate as BusinessDate) : undefined,
      ),
    )
    .orderBy(desc(billingRecords.issueDate), desc(billingRecords.createdAt))
    .limit(queryLimit)
    .offset(billingListUsesPostCollectionFilter(filter) ? 0 : offset);

  const ids = rows.map((row) => row.id);
  if (ids.length === 0) return [];

  const paymentRows = await listPaidAmountRowsByBillingRecordIds(db, organizationId, ids);

  const paymentsByRecord = new Map<string, PaymentAmountInput[]>();
  for (const payment of paymentRows) {
    const amount = mapMoney(payment.amount, payment.currency);
    const list = paymentsByRecord.get(payment.billingRecordId) ?? [];
    list.push({ amount, amountBasis: payment.amountBasis, status: payment.status });
    paymentsByRecord.set(payment.billingRecordId, list);
  }

  const summaries = rows.map((row) =>
    buildSummary(
      {
        ...row,
        clientId: row.clientId ?? row.projectClientId,
        contractName: row.contractName ?? row.contractNumber,
      },
      paymentsByRecord.get(row.id) ?? [],
      today,
    ),
  );

  if (filter === 'mismatch') {
    const mismatchIds = await getMismatchBillingRecordIds(db, organizationId);
    return summaries.filter((summary) => mismatchIds.has(summary.id));
  }

  return finalizeBillingSummariesForListFilter(summaries, filter, limit);
}

export async function listBillingRecordsForProject(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  timezone: string,
  contractId?: string | null,
): Promise<BillingRecordSummary[]> {
  return listBillingRecords(
    db,
    organizationId,
    { projectId, filter: 'all', limit: 50, contractId: contractId ?? undefined },
    timezone,
  );
}

export async function listProjectBillingAmountRows(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<
  {
    kind: BillingKind;
    status: BillingRecordStatus;
    totalAmount: string;
    currency: string;
    payments: { amount: string; currency: string; status: PaymentRecordStatus }[];
  }[]
> {
  const rows = await db
    .select({
      id: billingRecords.id,
      kind: billingRecords.kind,
      status: billingRecords.status,
      totalAmount: billingRecords.totalAmount,
      currency: billingRecords.currency,
    })
    .from(billingRecords)
    .where(
      and(
        eq(billingRecords.organizationId, organizationId),
        eq(billingRecords.projectId, projectId),
        isNull(billingRecords.archivedAt),
        ne(billingRecords.sourceKind, 'private_work'),
      ),
    );

  if (rows.length === 0) return [];

  const ids = rows.map((row) => row.id);
  const paymentRows = await listPaidAmountRowsByBillingRecordIds(db, organizationId, ids);

  const paymentsByRecord = new Map<string, typeof paymentRows>();
  for (const payment of paymentRows) {
    const list = paymentsByRecord.get(payment.billingRecordId) ?? [];
    list.push(payment);
    paymentsByRecord.set(payment.billingRecordId, list);
  }

  return rows.map((row) => ({
    kind: row.kind,
    status: row.status,
    totalAmount: row.totalAmount,
    currency: row.currency,
    payments: (paymentsByRecord.get(row.id) ?? []).map((payment) => ({
      amount: payment.amount,
      currency: payment.currency,
      status: payment.status,
    })),
  }));
}

export async function listUnbilledChangeOrders(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<UnbilledChangeOrder[]> {
  const billedRows = await db
    .select({ changeOrderId: billingLines.changeOrderId })
    .from(billingLines)
    .innerJoin(billingRecords, eq(billingRecords.id, billingLines.billingRecordId))
    .where(
      and(
        eq(billingLines.organizationId, organizationId),
        eq(billingRecords.projectId, projectId),
        eq(billingRecords.status, 'finalized'),
      ),
    );

  const billedIds = billedRows
    .map((row) => row.changeOrderId)
    .filter((id): id is string => id !== null);

  const rows = await db
    .select({
      id: changeOrders.id,
      reference: changeOrders.reference,
      direction: changeOrders.direction,
      amount: changeOrders.amount,
      currency: changeOrders.currency,
      effectiveDate: changeOrders.effectiveDate,
    })
    .from(changeOrders)
    .where(
      and(
        eq(changeOrders.organizationId, organizationId),
        eq(changeOrders.projectId, projectId),
        billedIds.length > 0 ? notInArray(changeOrders.id, billedIds) : undefined,
      ),
    )
    .orderBy(desc(changeOrders.effectiveDate));

  return rows.map((row) => ({
    id: row.id,
    reference: row.reference,
    direction: row.direction,
    amount: mapMoney(row.amount, row.currency),
    effectiveDate: row.effectiveDate as BusinessDate,
  }));
}

export async function findChangeOrdersInProject(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  changeOrderIds: readonly string[],
): Promise<{ id: string; reference: string | null }[]> {
  if (changeOrderIds.length === 0) return [];

  const rows = await findChangeOrdersWithNetInProject(
    db,
    organizationId,
    projectId,
    changeOrderIds,
  );
  return rows.map(({ id, reference }) => ({ id, reference }));
}

export async function findChangeOrdersWithNetInProject(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  changeOrderIds: readonly string[],
): Promise<
  { id: string; reference: string | null; netAmount: MoneyValue }[]
> {
  if (changeOrderIds.length === 0) return [];

  const rows = await db
    .select({
      id: changeOrders.id,
      reference: changeOrders.reference,
      amount: changeOrders.amount,
      currency: changeOrders.currency,
    })
    .from(changeOrders)
    .where(
      and(
        eq(changeOrders.organizationId, organizationId),
        eq(changeOrders.projectId, projectId),
        inArray(changeOrders.id, [...changeOrderIds]),
      ),
    );

  const byId = new Map(
    rows.map((row) => [
      row.id,
      {
        id: row.id,
        reference: row.reference,
        netAmount: mapMoney(row.amount, row.currency),
      },
    ]),
  );

  return changeOrderIds
    .map((id) => byId.get(id))
    .filter((row): row is NonNullable<typeof row> => row != null);
}

export { signedBillingAmount };

// ─── Change Order Billing Status ─────────────────────────────────────────────

export interface ChangeOrderBilledTotal {
  /** Sum of billing_lines.line_total for non-void billing records referencing this change. */
  readonly totalBilledAmount: MoneyValue | null;
  /** Number of distinct billing records that have at least one line for this change. */
  readonly billedCount: number;
}

/**
 * Returns how much of a change order has already been captured on billing records
 * (via billing_lines.change_order_id). Only non-void records count.
 */
export async function getChangeOrderBilledTotal(
  db: DbExecutor,
  organizationId: string,
  changeOrderId: string,
): Promise<ChangeOrderBilledTotal> {
  const rows = await db
    .select({
      billingRecordId: billingLines.billingRecordId,
      lineTotal: billingLines.lineTotal,
      currency: billingLines.currency,
    })
    .from(billingLines)
    .innerJoin(billingRecords, eq(billingRecords.id, billingLines.billingRecordId))
    .where(
      and(
        eq(billingLines.organizationId, organizationId),
        eq(billingLines.changeOrderId, changeOrderId),
        isNull(billingRecords.archivedAt),
        sql`${billingRecords.status} != 'void'`,
      ),
    );

  if (rows.length === 0) return { totalBilledAmount: null, billedCount: 0 };

  const uniqueRecordIds = new Set(rows.map((row) => row.billingRecordId));

  let totalBilledAmount: MoneyValue | null = null;
  for (const row of rows) {
    const lineAmount = fromNumericString(row.lineTotal, row.currency);
    if (!lineAmount) continue;
    totalBilledAmount = totalBilledAmount ? addMoney(totalBilledAmount, lineAmount) : lineAmount;
  }

  return { totalBilledAmount, billedCount: uniqueRecordIds.size };
}

// ─── Reconciliation mismatch helpers (used by billing list filter) ────────────

/**
 * Returns the set of billing record IDs that have at least one external statutory
 * document in `reconciliation_status = 'mismatch'` for this organisation.
 *
 * Scoped to the organisation; optionally filtered to a specific project via the
 * provided billing-record id superset.
 */
export async function getMismatchBillingRecordIds(
  db: DbExecutor,
  organizationId: string,
): Promise<Set<string>> {
  const rows = await db
    .select({ billingRecordId: externalStatutoryDocuments.billingRecordId })
    .from(externalStatutoryDocuments)
    .where(
      and(
        eq(externalStatutoryDocuments.organizationId, organizationId),
        sql`${externalStatutoryDocuments.reconciliationStatus} = 'mismatch'`,
      ),
    );

  return new Set(rows.map((row) => row.billingRecordId));
}

const ISSUED_STATUTORY_DOCUMENT_STATUSES = ['issued', 'allocated', 'credited'] as const;

/** Local statutory rows only. Does not call the provider. */
export async function billingRecordHasIssuedStatutoryDocument(
  db: DbExecutor,
  organizationId: string,
  billingRecordId: string,
): Promise<boolean> {
  const rows = await db
    .select({ id: externalStatutoryDocuments.id })
    .from(externalStatutoryDocuments)
    .where(
      and(
        eq(externalStatutoryDocuments.organizationId, organizationId),
        eq(externalStatutoryDocuments.billingRecordId, billingRecordId),
        inArray(externalStatutoryDocuments.status, [...ISSUED_STATUTORY_DOCUMENT_STATUSES]),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export interface SimilarBillingRecordRow {
  readonly id: string;
  readonly reference: string | null;
  readonly issueDate: string;
  readonly subtotalAmount: string;
  readonly projectId: string | null;
  readonly clientId: string | null;
}

/** Heuristic duplicate warning — same issue date, net subtotal, and client/project when present. */
export async function findSimilarBillingRecords(
  db: DbExecutor,
  organizationId: string,
  input: {
    readonly excludeBillingRecordId: string;
    readonly issueDate: BusinessDate;
    readonly subtotalAmount: string;
    readonly projectId: string | null;
    readonly clientId: string | null;
  },
): Promise<SimilarBillingRecordRow[]> {
  const filters = [
    eq(billingRecords.organizationId, organizationId),
    ne(billingRecords.sourceKind, 'private_work'),
    ne(billingRecords.id, input.excludeBillingRecordId),
    eq(billingRecords.issueDate, input.issueDate),
    eq(billingRecords.subtotalAmount, input.subtotalAmount),
    notInArray(billingRecords.status, ['void']),
  ];
  if (input.projectId) {
    filters.push(eq(billingRecords.projectId, input.projectId));
  }
  if (input.clientId) {
    filters.push(eq(billingRecords.clientId, input.clientId));
  }

  return db
    .select({
      id: billingRecords.id,
      reference: billingRecords.reference,
      issueDate: billingRecords.issueDate,
      subtotalAmount: billingRecords.subtotalAmount,
      projectId: billingRecords.projectId,
      clientId: billingRecords.clientId,
    })
    .from(billingRecords)
    .where(and(...filters))
    .limit(8);
}
