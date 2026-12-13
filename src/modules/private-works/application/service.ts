import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import {
  apBills,
  apPoMatches,
  billingRecords,
  employees,
  expenses,
  payments,
  privateWorkCostLinks,
  privateWorkLaborLinks,
  privateWorkValueEvents,
  privateWorks,
  timeEntries,
} from '@drizzle/schema';
import {
  createBillingAdjustment,
  finalizeBillingRecord,
  getBillingRecord,
  insertPrivateWorkInvoiceDraft,
  recordPayment,
} from '@/modules/billing';
import { claimPrivateWorkOperation, finishPrivateWorkOperation } from './operation';
import { findProjectById } from '@/modules/projects/application/get-project-detail';
import { withPrivateBillingVisible } from '@/modules/billing/application/private-billing-session';
import type { CustomerSnapshot } from '@/modules/billing/domain/types';
import {
  assertBillingVatExplicitForFinalize,
  resolveTaxAmounts,
  taxAmountForStorage,
} from '@/modules/billing/domain/tax';
import type { BillingVatMode } from '@/modules/billing/domain/tax';
import { resolveApplicableDefaultTax } from '@/modules/tax';
import { recordAuditEvent } from '@/shared/audit';
import { AUDIT_ACTIONS } from '@/shared/audit/actions';
import type { OrgContext } from '@/shared/auth/context';
import { assertClosedMonthSourceEdit } from '@/shared/business-change/assert-owner-retroactive';
import { todayInTimeZone, type BusinessDate } from '@/shared/dates';
import { DomainRuleError, NotFoundError } from '@/shared/errors';
import {
  addMoney,
  money,
  subtractMoney,
  toNumericString,
  zeroMoney,
} from '@/shared/money';
import { yearMonthFromBusinessDate } from '@/modules/month-close';
import { assertPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import {
  agreedNetForStatus,
  analyticalLaborCost,
  capLinkedShares,
  isPrivateWorkBillingSource,
  linkWithinCap,
  PRIVATE_WORK_BILLING_SOURCE,
  statusCountsInInternalValue,
  unbilledRemainder,
  type PrivateWorkStatus,
} from '../domain/money';
import type { PrivateWorkCard, PrivateWorksScreen } from '../domain/view';

const STATUSES = new Set<PrivateWorkStatus>(['open', 'in_progress', 'done', 'cancelled']);
const VAT_MODES = new Set<BillingVatMode>(['exclusive', 'inclusive', 'zero']);

function missingTable(error: unknown): boolean {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    parts.push(current.message);
    const code = (current as Error & { code?: string }).code;
    if (code) parts.push(code);
    current = current.cause;
  }
  const lower = parts.join(' ').toLowerCase();
  return lower.includes('42p01') || (lower.includes('private_work') && lower.includes('does not exist'));
}

function asStatus(value: string): PrivateWorkStatus {
  if (STATUSES.has(value as PrivateWorkStatus)) return value as PrivateWorkStatus;
  return 'open';
}

function asVat(value: string): BillingVatMode {
  if (VAT_MODES.has(value as BillingVatMode)) return value as BillingVatMode;
  return 'exclusive';
}

function payerSnapshot(label: string, phone: string | null, email: string | null): CustomerSnapshot {
  return {
    name: label,
    companyNumber: null,
    externalIdentifier: null,
    email,
    phone,
    address: null,
    city: null,
    postalCode: null,
    noVat: false,
  };
}

function rethrowCap(error: unknown): never {
  const text = error instanceof Error ? error.message : String(error);
  if (text.includes('private_work_link_cap')) {
    throw new DomainRuleError('The link is above the recorded source', 'privateWorks.errors.overCap');
  }
  throw error;
}

async function requireWork(context: OrgContext, workId: string) {
  const [work] = await context.db
    .select()
    .from(privateWorks)
    .where(
      and(
        eq(privateWorks.id, workId),
        eq(privateWorks.organizationId, context.organizationId),
        isNull(privateWorks.archivedAt),
      ),
    )
    .limit(1);
  if (!work) throw new NotFoundError('Private work');
  return work;
}

export async function loadPrivateWorksScreen(
  context: OrgContext,
  projectId: string,
  focusWorkId: string | null,
): Promise<PrivateWorksScreen> {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_READ);
  const project = await findProjectById(context.db, context.organizationId, projectId);
  if (!project) throw new NotFoundError('Project');
  if (!project.currency) throw new DomainRuleError('The project has no currency', 'privateWorks.errors.amountRequired');
  const currency = project.currency.trim().toUpperCase();
  const canManage = context.permissions.has(PERMISSIONS.PRIVATE_WORKS_MANAGE);

  try {
    const works = await context.db
      .select()
      .from(privateWorks)
      .where(
        and(
          eq(privateWorks.organizationId, context.organizationId),
          eq(privateWorks.projectId, projectId),
          isNull(privateWorks.archivedAt),
        ),
      );
    if (works.length === 0) {
      return { unavailable: false, currency, canManage, works: [] };
    }
    const workIds = works.map((work) => work.id);
    const events = await context.db
      .select()
      .from(privateWorkValueEvents)
      .where(
        and(
          eq(privateWorkValueEvents.organizationId, context.organizationId),
          inArray(privateWorkValueEvents.privateWorkId, workIds),
        ),
      );

    const bills = await withPrivateBillingVisible(context.db, true, async () =>
      context.db
        .select()
        .from(billingRecords)
        .where(
          and(
            eq(billingRecords.organizationId, context.organizationId),
            eq(billingRecords.sourceKind, PRIVATE_WORK_BILLING_SOURCE),
            inArray(billingRecords.sourceId, workIds),
            isNull(billingRecords.archivedAt),
          ),
        ),
    );
    const billIds = bills.map((bill) => bill.id);
    const paymentRows =
      billIds.length === 0
        ? []
        : await withPrivateBillingVisible(context.db, true, async () =>
            context.db
              .select({
                billingRecordId: payments.billingRecordId,
                amount: payments.amount,
                currency: payments.currency,
                status: payments.status,
              })
              .from(payments)
              .where(
                and(
                  eq(payments.organizationId, context.organizationId),
                  inArray(payments.billingRecordId, billIds),
                ),
              ),
          );

    const laborRows = await context.db
      .select({
        linkId: privateWorkLaborLinks.id,
        timeEntryId: privateWorkLaborLinks.timeEntryId,
        workId: privateWorkLaborLinks.privateWorkId,
        hours: privateWorkLaborLinks.hours,
        entryHours: timeEntries.hours,
        costAmount: timeEntries.costAmount,
        status: timeEntries.status,
        workDate: timeEntries.workDate,
        employeeName: employees.name,
      })
      .from(privateWorkLaborLinks)
      .innerJoin(timeEntries, eq(timeEntries.id, privateWorkLaborLinks.timeEntryId))
      .innerJoin(employees, eq(employees.id, privateWorkLaborLinks.employeeId))
      .where(
        and(
          eq(privateWorkLaborLinks.organizationId, context.organizationId),
          inArray(privateWorkLaborLinks.privateWorkId, workIds),
        ),
      );

    const entryHoursById = new Map(laborRows.map((row) => [row.timeEntryId, row.entryHours]));
    const laborCaps = capLinkedShares(
      laborRows.map((row) => ({ id: row.linkId, sourceId: row.timeEntryId, amount: row.hours })),
      (sourceId) => entryHoursById.get(sourceId) ?? null,
    );

    const costRows = await context.db
      .select()
      .from(privateWorkCostLinks)
      .where(
        and(
          eq(privateWorkCostLinks.organizationId, context.organizationId),
          inArray(privateWorkCostLinks.privateWorkId, workIds),
        ),
      );
    const expenseIds = costRows.filter((row) => row.sourceKind === 'expense').map((row) => row.sourceId);
    const apIds = costRows.filter((row) => row.sourceKind === 'ap_bill').map((row) => row.sourceId);
    const sourceNet = new Map<string, string>();
    if (expenseIds.length > 0) {
      const sources = await context.db
        .select({ id: expenses.id, netAmount: expenses.netAmount })
        .from(expenses)
        .where(and(eq(expenses.organizationId, context.organizationId), inArray(expenses.id, expenseIds)));
      for (const source of sources) sourceNet.set(`expense:${source.id}`, source.netAmount);
    }
    if (apIds.length > 0) {
      const sources = await context.db
        .select({ id: apBills.id, netAmount: apBills.netAmount })
        .from(apBills)
        .where(and(eq(apBills.organizationId, context.organizationId), inArray(apBills.id, apIds)));
      for (const source of sources) sourceNet.set(`ap_bill:${source.id}`, source.netAmount);
    }
    const costCaps = capLinkedShares(
      costRows.map((row) => ({
        id: row.id,
        sourceId: `${row.sourceKind}:${row.sourceId}`,
        amount: row.amountNet,
      })),
      (sourceId) => sourceNet.get(sourceId) ?? null,
    );
    const replaced = new Set<string>();
    if (expenseIds.length > 0) {
      const matches = await context.db
        .select({ expenseId: apPoMatches.expenseId })
        .from(apPoMatches)
        .where(
          and(
            eq(apPoMatches.organizationId, context.organizationId),
            eq(apPoMatches.status, 'accepted'),
            inArray(apPoMatches.expenseId, expenseIds),
          ),
        );
      for (const match of matches) {
        if (match.expenseId) replaced.add(match.expenseId);
      }
    }

    const focus = focusWorkId && workIds.includes(focusWorkId) ? focusWorkId : null;
    const laborCandidates = focus && canManage ? await loadLaborCandidates(context, projectId) : [];
    const costCandidates = focus && canManage ? await loadCostCandidates(context, projectId, currency) : [];

    const cards: PrivateWorkCard[] = works.map((work) => {
      const status = asStatus(work.status);
      const workCurrency = work.currency.trim().toUpperCase();
      const agreed = agreedNetForStatus(
        status,
        events.filter((event) => event.privateWorkId === work.id).map((event) => ({ amountNet: event.amountNet })),
        workCurrency,
      );
      const workBills = bills.filter((bill) => bill.sourceId === work.id);
      let billed = zeroMoney(workCurrency);
      let collected = zeroMoney(workCurrency);
      const billViews = workBills.map((bill) => {
        const net = money(bill.subtotalAmount, bill.currency.trim());
        const paid = paymentRows
          .filter((payment) => payment.billingRecordId === bill.id && payment.status === 'recorded')
          .reduce(
            (sum, payment) => addMoney(sum, money(payment.amount, payment.currency.trim())),
            zeroMoney(bill.currency.trim()),
          );
        if (bill.status === 'finalized') {
          billed = bill.kind === 'credit_note' ? subtractMoney(billed, net) : addMoney(billed, net);
          if (bill.kind !== 'credit_note') collected = addMoney(collected, paid);
        }
        const open = bill.kind === 'credit_note' ? zeroMoney(net.currency) : subtractMoney(net, paid);
        return {
          id: bill.id,
          reference: bill.reference,
          issueDate: bill.issueDate,
          status: bill.status,
          kind: bill.kind,
          net,
          open,
        };
      });
      const open = subtractMoney(billed, collected);
      return {
        id: work.id,
        label: work.label,
        status,
        phone: work.phone,
        email: work.email,
        notes: work.notes,
        currency: workCurrency,
        vatMode: asVat(work.vatMode),
        agreed,
        billed,
        collected,
        open,
        unbilled: unbilledRemainder(agreed, billed, status),
        countsInInternalValue: statusCountsInInternalValue(status),
        bills: billViews,
        labor: laborRows
          .filter((row) => row.workId === work.id)
          .map((row) => {
            const inactive = row.status !== 'recorded';
            const analytical = analyticalLaborCost({
              entryHours: row.entryHours,
              linkedHours: laborCaps.get(row.linkId) ?? row.hours,
              costAmount: inactive ? null : row.costAmount,
              currency: workCurrency,
            });
            return {
              linkId: row.linkId,
              employeeName: row.employeeName,
              workDate: row.workDate,
              linkedHours: laborCaps.get(row.linkId) ?? row.hours,
              costAvailable: !inactive && analytical.costAvailable,
              cost: inactive ? null : analytical.cost,
              inactiveReason: inactive ? 'inactive-entry' : null,
            };
          }),
        laborCandidates: focus === work.id ? laborCandidates : [],
        costs: costRows
          .filter((row) => row.privateWorkId === work.id)
          .map((row) => {
            const superseded = row.sourceKind === 'expense' && replaced.has(row.sourceId);
            return {
              linkId: row.id,
              sourceKind: row.sourceKind === 'ap_bill' ? 'ap_bill' as const : 'expense' as const,
              label: row.sourceKind === 'ap_bill' ? 'ap' : 'expense',
              amount: money(costCaps.get(row.id) ?? row.amountNet, row.currency.trim()),
              counts: !superseded,
              note: superseded ? 'replaced' : null,
            };
          }),
        costCandidates: focus === work.id ? costCandidates : [],
      };
    });

    return { unavailable: false, currency, canManage, works: cards };
  } catch (error) {
    if (missingTable(error)) {
      return { unavailable: true, currency, canManage, works: [] };
    }
    throw error;
  }
}

async function loadLaborCandidates(context: OrgContext, projectId: string) {
  const entries = await context.db
    .select({
      id: timeEntries.id,
      hours: timeEntries.hours,
      workDate: timeEntries.workDate,
      costAmount: timeEntries.costAmount,
      employeeName: employees.name,
    })
    .from(timeEntries)
    .innerJoin(employees, eq(employees.id, timeEntries.employeeId))
    .where(
      and(
        eq(timeEntries.organizationId, context.organizationId),
        eq(timeEntries.projectId, projectId),
        eq(timeEntries.status, 'recorded'),
        isNull(timeEntries.archivedAt),
      ),
    );
  if (entries.length === 0) return [];
  const linked = await context.db
    .select({
      timeEntryId: privateWorkLaborLinks.timeEntryId,
      hours: sql<string>`coalesce(sum(${privateWorkLaborLinks.hours}), 0)::text`,
    })
    .from(privateWorkLaborLinks)
    .where(
      and(
        eq(privateWorkLaborLinks.organizationId, context.organizationId),
        inArray(
          privateWorkLaborLinks.timeEntryId,
          entries.map((entry) => entry.id),
        ),
      ),
    )
    .groupBy(privateWorkLaborLinks.timeEntryId);
  const used = new Map(linked.map((row) => [row.timeEntryId, row.hours]));
  return entries.flatMap((entry) => {
    const remaining = Number(entry.hours) - Number(used.get(entry.id) ?? 0);
    if (remaining <= 0.0000005) return [];
    return [
      {
        timeEntryId: entry.id,
        employeeName: entry.employeeName,
        workDate: entry.workDate,
        recordedHours: entry.hours,
        remainingHours: remaining.toFixed(2),
        costAvailable: entry.costAmount != null && entry.costAmount.trim() !== '',
      },
    ];
  });
}

async function loadCostCandidates(context: OrgContext, projectId: string, currency: string) {
  const expenseRows = await context.db
    .select({
      id: expenses.id,
      description: expenses.description,
      supplierName: expenses.supplierName,
      netAmount: expenses.netAmount,
      currency: expenses.currency,
    })
    .from(expenses)
    .where(
      and(
        eq(expenses.organizationId, context.organizationId),
        eq(expenses.projectId, projectId),
        eq(expenses.status, 'finalized'),
        isNull(expenses.archivedAt),
      ),
    );
  const billRows = await context.db
    .select({
      id: apBills.id,
      reference: apBills.reference,
      netAmount: apBills.netAmount,
      currency: apBills.currency,
    })
    .from(apBills)
    .where(
      and(
        eq(apBills.organizationId, context.organizationId),
        eq(apBills.projectId, projectId),
        inArray(apBills.status, ['open', 'partially_matched', 'matched']),
        isNull(apBills.archivedAt),
      ),
    );
  const sourceIds = [...expenseRows.map((row) => row.id), ...billRows.map((row) => row.id)];
  const usedRows =
    sourceIds.length === 0
      ? []
      : await context.db
          .select({
            sourceId: privateWorkCostLinks.sourceId,
            sourceKind: privateWorkCostLinks.sourceKind,
            amount: sql<string>`coalesce(sum(${privateWorkCostLinks.amountNet}), 0)::text`,
          })
          .from(privateWorkCostLinks)
          .where(
            and(
              eq(privateWorkCostLinks.organizationId, context.organizationId),
              inArray(privateWorkCostLinks.sourceId, sourceIds),
            ),
          )
          .groupBy(privateWorkCostLinks.sourceKind, privateWorkCostLinks.sourceId);
  const used = new Map(usedRows.map((row) => [`${row.sourceKind}:${row.sourceId}`, row.amount]));
  const expenseCandidates = expenseRows.flatMap((row) => {
    if (row.currency.trim().toUpperCase() !== currency) return [];
    const remaining = Number(row.netAmount) - Number(used.get(`expense:${row.id}`) ?? 0);
    if (remaining <= 0.0000005) return [];
    return [
      {
        sourceKind: 'expense' as const,
        sourceId: row.id,
        label: row.description?.trim() || row.supplierName?.trim() || row.id.slice(0, 8),
        remaining: remaining.toFixed(2),
        currency,
      },
    ];
  });
  const billCandidates = billRows.flatMap((row) => {
    if (row.currency.trim().toUpperCase() !== currency) return [];
    const remaining = Number(row.netAmount) - Number(used.get(`ap_bill:${row.id}`) ?? 0);
    if (remaining <= 0.0000005) return [];
    return [
      {
        sourceKind: 'ap_bill' as const,
        sourceId: row.id,
        label: row.reference?.trim() || row.id.slice(0, 8),
        remaining: remaining.toFixed(2),
        currency,
      },
    ];
  });
  return [...expenseCandidates, ...billCandidates];
}

export async function createPrivateWork(
  context: OrgContext,
  input: {
    projectId: string;
    label: string;
    amount: string;
    vatMode: BillingVatMode;
    changeAcknowledged?: boolean;
    operationKey: string;
  },
) {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  assertPermission(context, PERMISSIONS.BILLING_MANAGE);
  const label = input.label.trim();
  if (!label) throw new DomainRuleError('A label is required', 'privateWorks.errors.labelRequired');
  const project = await findProjectById(context.db, context.organizationId, input.projectId);
  if (!project) throw new NotFoundError('Project');
  if (!project.currency) throw new DomainRuleError('The project has no currency', 'privateWorks.errors.amountRequired');
  const currency = project.currency.trim().toUpperCase();
  const issueDate = todayInTimeZone(context.organization.timezone);
  await assertClosedMonthSourceEdit(context, yearMonthFromBusinessDate(issueDate), input.changeAcknowledged);
  const vatMode = asVat(input.vatMode);
  const resolved =
    vatMode === 'zero' ? null : (await resolveApplicableDefaultTax(context, issueDate)).resolved;
  const amounts = resolveTaxAmounts({ amount: input.amount, currency, vatMode, resolved });
  if (Number(amounts.subtotalAmount.amount) <= 0) {
    throw new DomainRuleError('Amount must be positive', 'privateWorks.errors.amountRequired');
  }
  const existing = await claimPrivateWorkOperation(context, { operationKey: input.operationKey, kind: 'create' });
  if (existing?.privateWorkId) return existing.privateWorkId;
  const [created] = await context.db
    .insert(privateWorks)
    .values({
      organizationId: context.organizationId,
      projectId: input.projectId,
      label,
      status: 'open',
      currency,
      vatMode,
      createdByUserId: context.userId,
    })
    .returning({ id: privateWorks.id });
  if (!created) throw new DomainRuleError('Private work was not saved', 'privateWorks.errors.saveFailed');
  await context.db.insert(privateWorkValueEvents).values({
    organizationId: context.organizationId,
    projectId: input.projectId,
    privateWorkId: created.id,
    eventKind: 'original',
    amountNet: toNumericString(amounts.subtotalAmount),
    currency,
    effectiveDate: issueDate,
    createdByUserId: context.userId,
  });
  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.PRIVATE_WORK_RECORDED,
    entityType: 'private_work',
    entityId: created.id,
    after: { label, amountNet: toNumericString(amounts.subtotalAmount), currency, vatMode },
  });
  await finishPrivateWorkOperation(context, input.operationKey, { privateWorkId: created.id });
  return created.id;
}

export async function adjustPrivateWorkValue(
  context: OrgContext,
  input: {
    workId: string;
    amountNet: string;
    reason: string;
    effectiveDate: BusinessDate;
    changeAcknowledged?: boolean;
    operationKey: string;
  },
) {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  const work = await requireWork(context, input.workId);
  if (work.status === 'cancelled') {
    throw new DomainRuleError('A cancelled work is not adjusted', 'privateWorks.errors.cancelled');
  }
  const currency = work.currency.trim().toUpperCase();
  const amount = money(input.amountNet, currency);
  if (Number(amount.amount) === 0) {
    throw new DomainRuleError('Adjustment cannot be zero', 'privateWorks.errors.amountRequired');
  }
  await assertClosedMonthSourceEdit(
    context,
    yearMonthFromBusinessDate(input.effectiveDate),
    input.changeAcknowledged,
  );
  const existing = await claimPrivateWorkOperation(context, {
    operationKey: input.operationKey,
    kind: 'adjust',
    privateWorkId: work.id,
  });
  if (existing) return;
  await context.db.insert(privateWorkValueEvents).values({
    organizationId: context.organizationId,
    projectId: work.projectId,
    privateWorkId: work.id,
    eventKind: 'adjustment',
    amountNet: toNumericString(amount),
    currency,
    effectiveDate: input.effectiveDate,
    reason: input.reason.trim() || null,
    createdByUserId: context.userId,
  });
  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.PRIVATE_WORK_ADJUSTED,
    entityType: 'private_work',
    entityId: work.id,
    after: { amountNet: toNumericString(amount), effectiveDate: input.effectiveDate },
  });
}

export async function updatePrivateWorkDetails(
  context: OrgContext,
  input: { workId: string; phone: string | null; email: string | null; notes: string | null },
) {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  const work = await requireWork(context, input.workId);
  await context.db
    .update(privateWorks)
    .set({
      phone: input.phone?.trim() || null,
      email: input.email?.trim() || null,
      notes: input.notes?.trim() || null,
    })
    .where(and(eq(privateWorks.id, work.id), eq(privateWorks.organizationId, context.organizationId)));
}

export async function setPrivateWorkStatus(
  context: OrgContext,
  input: { workId: string; status: PrivateWorkStatus; confirmFinancialImpact: boolean },
) {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  const work = await requireWork(context, input.workId);
  const next = asStatus(input.status);
  if (next === 'cancelled' && work.status !== 'cancelled') {
    const screen = await loadPrivateWorksScreen(context, work.projectId, work.id);
    const card = screen.works.find((item) => item.id === work.id);
    const hasMoney =
      card != null &&
      (Number(card.billed.amount) !== 0 || Number(card.collected.amount) !== 0 || Number(card.open.amount) !== 0);
    if (hasMoney && !input.confirmFinancialImpact) {
      throw new DomainRuleError(
        'Cancellation keeps bills, payments and debt',
        'privateWorks.errors.confirmCancel',
      );
    }
  }
  await context.db
    .update(privateWorks)
    .set({ status: next })
    .where(and(eq(privateWorks.id, work.id), eq(privateWorks.organizationId, context.organizationId)));
  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.PRIVATE_WORK_STATUS_CHANGED,
    entityType: 'private_work',
    entityId: work.id,
    before: { status: work.status },
    after: { status: next },
  });
}

async function writePrivateBill(
  context: OrgContext,
  input: { workId: string; amount: string; issueDate: BusinessDate; vatMode?: string },
): Promise<string> {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  assertPermission(context, PERMISSIONS.BILLING_MANAGE);
  const work = await requireWork(context, input.workId);
  if (work.status === 'cancelled') {
    throw new DomainRuleError('A cancelled work is not billed', 'privateWorks.errors.cancelled');
  }
  const currency = work.currency.trim().toUpperCase();
  const vatMode = input.vatMode ? asVat(input.vatMode) : asVat(work.vatMode);
  const resolved = vatMode === 'zero' ? null : (await resolveApplicableDefaultTax(context, input.issueDate)).resolved;
  const amounts = resolveTaxAmounts({ amount: input.amount, currency, vatMode, resolved });
  assertBillingVatExplicitForFinalize({
    vatMode,
    subtotalAmount: amounts.subtotalAmount,
    taxAmount: amounts.taxAmount,
    totalAmount: amounts.totalAmount,
  });
  const billingId = await insertPrivateWorkInvoiceDraft(context, {
    projectId: work.projectId,
    workId: work.id,
    label: work.label,
    issueDate: input.issueDate,
    subtotalAmount: toNumericString(amounts.subtotalAmount),
    taxAmount: taxAmountForStorage(vatMode, amounts.taxAmount, currency),
    totalAmount: toNumericString(amounts.totalAmount),
    vatMode,
    currency,
    customerSnapshot: payerSnapshot(work.label, work.phone, work.email),
  });
  await finalizeBillingRecord(context, billingId);
  return billingId;
}

async function writePrivateCollection(
  context: OrgContext,
  input: { billingRecordId: string; amount: string; paymentDate: BusinessDate },
) {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  const [bill] = await withPrivateBillingVisible(context.db, true, async () =>
    context.db
      .select({
        id: billingRecords.id,
        sourceKind: billingRecords.sourceKind,
        sourceId: billingRecords.sourceId,
      })
      .from(billingRecords)
      .where(
        and(eq(billingRecords.id, input.billingRecordId), eq(billingRecords.organizationId, context.organizationId)),
      )
      .limit(1),
  );
  if (!bill || !isPrivateWorkBillingSource(bill.sourceKind) || !bill.sourceId) {
    throw new NotFoundError('Billing record');
  }
  await requireWork(context, bill.sourceId);
  const payment = await recordPayment(context, {
    billingRecordId: input.billingRecordId,
    amount: input.amount,
    paymentDate: input.paymentDate,
  });
  return { paymentId: payment.paymentId, privateWorkId: bill.sourceId };
}

export async function billPrivateWork(
  context: OrgContext,
  input: { workId: string; amount: string; issueDate: BusinessDate; operationKey: string; vatMode?: string },
) {
  const existing = await claimPrivateWorkOperation(context, {
    operationKey: input.operationKey,
    kind: 'bill',
    privateWorkId: input.workId,
  });
  if (existing?.billingRecordId) return existing.billingRecordId;
  const billingId = await writePrivateBill(context, input);
  await finishPrivateWorkOperation(context, input.operationKey, { billingRecordId: billingId });
  return billingId;
}

export async function collectPrivateWork(
  context: OrgContext,
  input: { billingRecordId: string; amount: string; paymentDate: BusinessDate; operationKey: string },
) {
  const existing = await claimPrivateWorkOperation(context, {
    operationKey: input.operationKey,
    kind: 'collect',
  });
  if (existing?.paymentId) return { paymentId: existing.paymentId };
  const written = await writePrivateCollection(context, input);
  await finishPrivateWorkOperation(context, input.operationKey, {
    paymentId: written.paymentId,
    billingRecordId: input.billingRecordId,
    privateWorkId: written.privateWorkId,
  });
  return { paymentId: written.paymentId };
}

/** One action: a distinct bill and a distinct receipt for money already received. */
export async function recordPrivateReceipt(
  context: OrgContext,
  input: { workId: string; amount: string; paymentDate: BusinessDate; operationKey: string; vatMode?: string },
) {
  const existing = await claimPrivateWorkOperation(context, {
    operationKey: input.operationKey,
    kind: 'receipt',
    privateWorkId: input.workId,
  });
  if (existing?.billingRecordId && existing.paymentId) {
    return { billingRecordId: existing.billingRecordId, paymentId: existing.paymentId };
  }
  const billingId = await writePrivateBill(context, {
    workId: input.workId,
    amount: input.amount,
    issueDate: input.paymentDate,
    vatMode: input.vatMode,
  });
  const [bill] = await withPrivateBillingVisible(context.db, true, async () =>
    context.db
      .select({ subtotalAmount: billingRecords.subtotalAmount })
      .from(billingRecords)
      .where(and(eq(billingRecords.id, billingId), eq(billingRecords.organizationId, context.organizationId)))
      .limit(1),
  );
  if (!bill) throw new NotFoundError('Billing record');
  // recordPayment stores amount_basis = net and compares against the net receivable.
  // The gross total is larger once VAT is added, so paying the total would roll the bill back.
  const payment = await writePrivateCollection(context, {
    billingRecordId: billingId,
    amount: bill.subtotalAmount,
    paymentDate: input.paymentDate,
  });
  await finishPrivateWorkOperation(context, input.operationKey, {
    billingRecordId: billingId,
    paymentId: payment.paymentId,
  });
  return { billingRecordId: billingId, paymentId: payment.paymentId };
}

export async function creditPrivateWork(
  context: OrgContext,
  input: {
    billingRecordId: string;
    amount: string;
    issueDate: BusinessDate;
    notes: string | null;
    operationKey: string;
  },
) {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  const existing = await claimPrivateWorkOperation(context, {
    operationKey: input.operationKey,
    kind: 'credit',
  });
  if (existing?.billingRecordId) return getBillingRecord(context, existing.billingRecordId);
  const created = await createBillingAdjustment(context, {
    billingRecordId: input.billingRecordId,
    amount: input.amount,
    issueDate: input.issueDate,
    notes: input.notes,
  });
  await finishPrivateWorkOperation(context, input.operationKey, {
    billingRecordId: created.id,
    privateWorkId: created.sourceId,
  });
  return created;
}

export async function linkPrivateWorkLabor(
  context: OrgContext,
  input: { workId: string; links: readonly { timeEntryId: string; hours: string }[] },
) {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  const work = await requireWork(context, input.workId);
  if (input.links.length === 0) {
    throw new DomainRuleError('Choose at least one day', 'privateWorks.errors.linkRequired');
  }
  try {
    for (const link of input.links) {
      const [entry] = await context.db
        .select({
          id: timeEntries.id,
          employeeId: timeEntries.employeeId,
          hours: timeEntries.hours,
          projectId: timeEntries.projectId,
          status: timeEntries.status,
        })
        .from(timeEntries)
        .where(
          and(eq(timeEntries.id, link.timeEntryId), eq(timeEntries.organizationId, context.organizationId)),
        )
        .limit(1);
      if (!entry || entry.projectId !== work.projectId || entry.status !== 'recorded') {
        throw new DomainRuleError('The hours are not on this project', 'privateWorks.errors.linkRequired');
      }
      const [used] = await context.db
        .select({
          hours: sql<string>`coalesce(sum(${privateWorkLaborLinks.hours}), 0)::text`,
        })
        .from(privateWorkLaborLinks)
        .where(
          and(
            eq(privateWorkLaborLinks.organizationId, context.organizationId),
            eq(privateWorkLaborLinks.timeEntryId, entry.id),
          ),
        );
      if (!linkWithinCap(entry.hours, used?.hours ?? '0', link.hours)) {
        throw new DomainRuleError('The link is above the recorded source', 'privateWorks.errors.overCap');
      }
      await context.db.insert(privateWorkLaborLinks).values({
        organizationId: context.organizationId,
        projectId: work.projectId,
        privateWorkId: work.id,
        timeEntryId: entry.id,
        employeeId: entry.employeeId,
        hours: link.hours,
        createdByUserId: context.userId,
      });
    }
  } catch (error) {
    rethrowCap(error);
  }
  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.PRIVATE_WORK_LINKED,
    entityType: 'private_work',
    entityId: work.id,
    after: { kind: 'labor', count: input.links.length },
  });
}

export async function linkPrivateWorkCost(
  context: OrgContext,
  input: { workId: string; sourceKind: 'expense' | 'ap_bill'; sourceId: string; amountNet: string },
) {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  const work = await requireWork(context, input.workId);
  const currency = work.currency.trim().toUpperCase();
  if (input.sourceKind === 'expense') {
    const [match] = await context.db
      .select({ id: apPoMatches.id })
      .from(apPoMatches)
      .where(
        and(
          eq(apPoMatches.organizationId, context.organizationId),
          eq(apPoMatches.expenseId, input.sourceId),
          eq(apPoMatches.status, 'accepted'),
        ),
      )
      .limit(1);
    if (match) {
      throw new DomainRuleError(
        'This expense was replaced by a supplier bill',
        'privateWorks.errors.expenseReplaced',
      );
    }
  }
  try {
    await context.db.insert(privateWorkCostLinks).values({
      organizationId: context.organizationId,
      projectId: work.projectId,
      privateWorkId: work.id,
      sourceKind: input.sourceKind,
      sourceId: input.sourceId,
      amountNet: toNumericString(money(input.amountNet, currency)),
      currency,
      createdByUserId: context.userId,
    });
  } catch (error) {
    rethrowCap(error);
  }
  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.PRIVATE_WORK_LINKED,
    entityType: 'private_work',
    entityId: work.id,
    after: { kind: input.sourceKind, sourceId: input.sourceId, amountNet: input.amountNet },
  });
}

export async function unlinkPrivateWorkLabor(context: OrgContext, linkId: string) {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  const [link] = await context.db
    .select({ id: privateWorkLaborLinks.id, workId: privateWorkLaborLinks.privateWorkId })
    .from(privateWorkLaborLinks)
    .where(
      and(
        eq(privateWorkLaborLinks.id, linkId),
        eq(privateWorkLaborLinks.organizationId, context.organizationId),
      ),
    )
    .limit(1);
  if (!link) throw new NotFoundError('Private work link');
  await requireWork(context, link.workId);
  await context.db
    .delete(privateWorkLaborLinks)
    .where(
      and(
        eq(privateWorkLaborLinks.id, linkId),
        eq(privateWorkLaborLinks.organizationId, context.organizationId),
      ),
    );
}

export async function unlinkPrivateWorkCost(context: OrgContext, linkId: string) {
  assertPermission(context, PERMISSIONS.PRIVATE_WORKS_MANAGE);
  const [link] = await context.db
    .select({ id: privateWorkCostLinks.id, workId: privateWorkCostLinks.privateWorkId })
    .from(privateWorkCostLinks)
    .where(
      and(eq(privateWorkCostLinks.id, linkId), eq(privateWorkCostLinks.organizationId, context.organizationId)),
    )
    .limit(1);
  if (!link) throw new NotFoundError('Private work link');
  await requireWork(context, link.workId);
  await context.db
    .delete(privateWorkCostLinks)
    .where(
      and(eq(privateWorkCostLinks.id, linkId), eq(privateWorkCostLinks.organizationId, context.organizationId)),
    );
}
