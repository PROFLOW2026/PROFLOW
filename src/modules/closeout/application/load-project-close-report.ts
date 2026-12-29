import 'server-only';

import { and, eq } from 'drizzle-orm';
import { billingRecords, retentionReleases, warrantyIssues } from '@drizzle/schema';
import type { OrgContext } from '@/shared/auth/context';
import { assertPermission, hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { getProjectFinancials } from '@/modules/financials';
import { getProjectActualBreakdown } from '@/modules/financials/application/get-project-actual-breakdown';
import { getProjectCashFlowOutlook } from '@/modules/financials/application/get-project-cash-flow';
import { loadProjectYearSlices } from '@/modules/financials/application/load-project-year-slices';
import { assertCanAccessProject, findProjectById } from '@/modules/projects';
import { findClientById } from '@/modules/clients';
import { listPaymentApplications } from '@/modules/billing';
import { loadProjectLaborByEmployee } from '@/modules/workforce';
import { NotFoundError } from '@/shared/errors';
import { addMoney, fromNumericString, money, subtractMoney, zeroMoney, type MoneyValue } from '@/shared/money';
import { todayInTimeZone } from '@/shared/dates';
import {
  computeAsOfBalancePosition,
  sumAsOfBalancePositions,
} from '@/modules/billing/domain/as-of-balances';
import { findFinancialClose, loadProjectLifecycleFields } from '../data/lifecycle.repository';
import { getActiveBudgetForProject } from '@/modules/budgets';

function inclusiveDurationDays(start: string | null, end: string | null): number | null {
  if (!start || !end) return null;
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const endMs = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return null;
  return Math.round((endMs - startMs) / 86_400_000) + 1;
}

export async function loadProjectCloseReport(context: OrgContext, projectId: string) {
  assertPermission(context, PERMISSIONS.PROJECTS_READ);
  await assertCanAccessProject(context, projectId);
  const project = await findProjectById(context.db, context.organizationId, projectId);
  if (!project) throw new NotFoundError('Project');
  const financials = await getProjectFinancials(context, projectId);
  const lifecycle = await loadProjectLifecycleFields(context.db, context.organizationId, projectId);
  const today = todayInTimeZone(context.organization.timezone);
  const currency = financials.currency;

  let warrantyCost = zeroMoney(currency);
  const issues = await context.db
    .select({ workOrderId: warrantyIssues.workOrderId })
    .from(warrantyIssues)
    .where(
      and(
        eq(warrantyIssues.organizationId, context.organizationId),
        eq(warrantyIssues.projectId, projectId),
      ),
    );
  const workOrderIds = [
    ...new Set(issues.map((row) => row.workOrderId).filter((id): id is string => Boolean(id))),
  ];
  for (const workOrderId of workOrderIds) {
    const workOrderFinancials = await getProjectFinancials(context, workOrderId);
    warrantyCost = addMoney(warrantyCost, workOrderFinancials.cost.actualCostToDate);
  }

  const client =
    project.clientId != null
      ? await findClientById(context.db, context.organizationId, project.clientId)
      : null;

  let held = zeroMoney(currency);
  let available = zeroMoney(currency);
  let totalDebt = financials.billing.outstanding;
  if (hasPermission(context, PERMISSIONS.BILLING_READ)) {
    const billing = await context.db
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
      .where(
        and(
          eq(billingRecords.organizationId, context.organizationId),
          eq(billingRecords.projectId, projectId),
        ),
      );
    const applications = await listPaymentApplications(context, { projectId, limit: 5_000 });
    let releases: { sourceType: string; sourceId: string; releasedOn: string; amount: string; currency: string }[] =
      [];
    try {
      releases = await context.db
        .select({
          sourceType: retentionReleases.sourceType,
          sourceId: retentionReleases.sourceId,
          releasedOn: retentionReleases.releasedOn,
          amount: retentionReleases.amount,
          currency: retentionReleases.currency,
        })
        .from(retentionReleases)
        .where(eq(retentionReleases.organizationId, context.organizationId));
    } catch {
      releases = [];
    }
    const creditsByInvoice = new Map<string, MoneyValue>();
    for (const row of billing) {
      if (row.kind !== 'credit_note' || row.status === 'draft' || row.status === 'void') continue;
      if (!row.voidsBillingRecordId) continue;
      creditsByInvoice.set(
        row.voidsBillingRecordId,
        addMoney(
          creditsByInvoice.get(row.voidsBillingRecordId) ?? zeroMoney(currency),
          fromNumericString(row.totalAmount, currency) ?? zeroMoney(currency),
        ),
      );
    }
    const positions = billing
      .filter((row) => row.status !== 'draft' && row.status !== 'void')
      .filter((row) => row.kind !== 'credit_note' && row.kind !== 'retention_release')
      .filter((row) => row.currency.toUpperCase() === currency.toUpperCase())
      .map((row) => {
        const paid = applications
          .filter((payment) => payment.billingRecordId === row.id && payment.status !== 'void')
          .reduce((sum, payment) => addMoney(sum, payment.amount), zeroMoney(currency));
        const released = releases
          .filter(
            (release) =>
              release.sourceType === 'billing_record' &&
              release.sourceId === row.id &&
              release.currency.toUpperCase() === currency.toUpperCase(),
          )
          .reduce(
            (sum, release) =>
              addMoney(sum, fromNumericString(release.amount, currency) ?? zeroMoney(currency)),
            zeroMoney(currency),
          );
        const originalHold = fromNumericString(row.retentionAmount, currency) ?? zeroMoney(currency);
        const heldRemainder = subtractMoney(originalHold, released);
        return computeAsOfBalancePosition({
          billedOrInvoiced: fromNumericString(row.totalAmount, currency) ?? zeroMoney(currency),
          credits: creditsByInvoice.get(row.id) ?? zeroMoney(currency),
          paymentsApplied: paid,
          retentionHeld: Number(heldRemainder.amount) > 0 ? heldRemainder : zeroMoney(currency),
          dueDate: row.dueDate,
          asOf: today,
        });
      });
    const summed = sumAsOfBalancePositions(positions, currency);
    totalDebt = summed.totalDebt;
    held = summed.held;
    available = summed.available;
  }

  let laborHours = '0';
  let laborDays = 0;
  if (hasPermission(context, PERMISSIONS.WORKFORCE_READ)) {
    try {
      const labor = await loadProjectLaborByEmployee(
        context.db,
        context.organizationId,
        projectId,
        currency,
      );
      laborHours = labor.employees
        .reduce((sum, row) => sum + Number(row.hours), 0)
        .toString();
      laborDays = labor.employees.reduce((sum, row) => sum + row.workDays, 0);
    } catch {
      laborHours = '0';
      laborDays = 0;
    }
  }

  let materialsNet = zeroMoney(currency);
  try {
    const breakdown = await getProjectActualBreakdown(context, projectId, financials);
    materialsNet =
      breakdown.breakdown.categories.find((category) => category.key === 'materials')?.amount ??
      zeroMoney(currency);
  } catch {
    materialsNet = zeroMoney(currency);
  }

  let lateIncome = zeroMoney(currency);
  if (lifecycle.executionCompletedOn && hasPermission(context, PERMISSIONS.BILLING_READ)) {
    const applications = await listPaymentApplications(context, { projectId, limit: 5_000 });
    lateIncome = applications
      .filter(
        (payment) =>
          payment.status !== 'void' && payment.paymentDate > lifecycle.executionCompletedOn!,
      )
      .reduce((sum, payment) => addMoney(sum, payment.amount), zeroMoney(currency));
  }

  let cashCollected = financials.billing.paid;
  try {
    const cash = await getProjectCashFlowOutlook(context, projectId);
    if (cash) cashCollected = cash.actual.collected;
  } catch {
    cashCollected = financials.billing.paid;
  }

  const financialClose = await findFinancialClose(context.db, context.organizationId, projectId);
  const profitAtClose = financialClose?.snapshot.expectedProfit
    ? fromNumericString(
        financialClose.snapshot.expectedProfit.amount,
        financialClose.snapshot.expectedProfit.currency,
      )
    : null;

  const yearSlices = await loadProjectYearSlices(context, projectId);
  const unbilled =
    financials.commercial != null
      ? subtractMoney(financials.commercial.currentContractValue, financials.billing.netInvoiced)
      : null;
  const approvedChanges =
    financials.commercial != null
      ? subtractMoney(
          financials.commercial.currentContractValue,
          financials.commercial.originalContractValue,
        )
      : null;
  let budgetAmount: MoneyValue | null = null;
  let budgetVariance: MoneyValue | null = null;
  if (hasPermission(context, PERMISSIONS.BUDGETS_READ)) {
    try {
      const budget = await getActiveBudgetForProject(context, projectId);
      if (budget?.totalBudgetAmount) {
        budgetAmount =
          fromNumericString(budget.totalBudgetAmount, budget.currency) ??
          money(budget.totalBudgetAmount, budget.currency);
        budgetVariance = subtractMoney(budgetAmount, financials.cost.actualCostToDate);
      }
    } catch {
      budgetAmount = null;
      budgetVariance = null;
    }
  }

  const openDebt = totalDebt;
  const temporary =
    Number(openDebt.amount) !== 0 ||
    Number(financials.cost.openApPayable.amount) !== 0 ||
    Number(financials.cost.committedOpen.amount) !== 0;
  const lifetimeCost = financials.cost.actualCostToDate;

  return {
    projectId,
    projectName: project.name,
    clientId: project.clientId ?? null,
    clientName: client?.name ?? null,
    startDate: project.startDate ?? null,
    executionCompletedOn: lifecycle.executionCompletedOn,
    handedOverOn: lifecycle.handedOverOn,
    durationDays: inclusiveDurationDays(project.startDate ?? null, lifecycle.executionCompletedOn),
    financials,
    warrantyCost,
    lifetimeCost,
    originalContract: financials.commercial?.originalContractValue ?? null,
    currentContract: financials.commercial?.currentContractValue ?? null,
    approvedChanges,
    budgetAmount,
    budgetVariance,
    billed: financials.billing.invoiced,
    collected: financials.billing.paid,
    outstanding: totalDebt,
    held,
    available,
    unbilled,
    laborActual: financials.cost.laborActual,
    laborHours,
    laborDays,
    materialsNet,
    vendorActual: financials.cost.vendorActual,
    expectedCost: financials.cost.estimatedFinalCost,
    allocatedGeneral: financials.cost.allocatedGeneralBusinessCost,
    committedOpen: financials.cost.committedOpen,
    openApPayable: financials.cost.openApPayable,
    estimatedProfit: financials.profit?.estimatedProfit ?? null,
    actualProfit: financials.profit?.actualProfit ?? null,
    actualMarginPercent: financials.profit?.actualMarginPercent ?? null,
    profitAtClose,
    lateIncome,
    cashCollected,
    yearSlices,
    privateWorksVisible: hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ),
    privateAgreedNet: hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ)
      ? (financials.privateWorks?.agreedNet ?? null)
      : null,
    internalValueNet: hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ)
      ? (financials.privateWorks?.internalValueNet ?? null)
      : null,
    resultTemporary: temporary,
    live: true as const,
  };
}
