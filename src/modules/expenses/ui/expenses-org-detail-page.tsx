import {
  MainAppPage,
  MainAppSection,
  MainAppSummaryGrid,
  MainAppSummaryItem,
} from '@/components/patterns/main-app';
import { Suspense } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { MoneyText } from '@/components/patterns/money-text';
import { formatPercentDisplay } from '@/shared/number/display';
import { Alert } from '@/components/ui/alert';
import { PageHeader } from '@/components/ui/page-header';
import { ContextualBackLink } from '@/components/ui/contextual-back-link';
import { StatusBadge } from '@/components/ui/status-badge';
import { listCustomFieldValuesForEntity } from '@/modules/custom-fields';
import { EntityCustomFieldsPanel } from '@/modules/custom-fields/ui';
import { getEntityDocumentPanelData } from '@/modules/documents';
import { DocumentAttachments } from '@/modules/documents/ui';
import { listInventoryItemsForOrg } from '@/modules/assets';
import {
  getExpense,
  getExpenseCorrectionChain,
  listCostCategoriesForOrg,
  getExpenseVendorOptionForHistoricalCorrection,
  listProjectsForOrg,
  listWorkPackagesForOrg,
} from '@/modules/expenses';
import { resolveApplicableDefaultTax } from '@/modules/tax';
import { listVendorsForOrg } from '@/modules/vendors';
import { listActivePaymentInstruments } from '@/modules/payment-instruments';
import { listApBillsForOrg } from '@/modules/ap';
import { statusShape } from '@/modules/expenses/domain/lifecycle';
import { decodeRecurrenceRule } from '@/modules/expenses/domain/recurrence';
import { withOrgContext } from '@/shared/auth/session';
import { todayInTimeZone } from '@/shared/dates';
import { formatBusinessDate } from '@/shared/dates/format';
import { Link } from '@/shared/i18n/navigation';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import {
  orgListHasPermission,
  type OrgListSurface,
} from '@/modules/employee-app/application/org-list-permissions';
import { assertEmployeeAppContext } from '@/modules/employee-app/application/session-guard';
import { upsertEntityFieldValueAction } from '@/app/[locale]/(app)/settings/custom-fields/actions';
import { ExpenseCorrectionHistory } from '@/app/[locale]/(app)/expenses/[expenseId]/expense-correction-history';
import { ExpenseDetailActions } from '@/app/[locale]/(app)/expenses/[expenseId]/expense-detail-actions';
import { ExpenseEditForm } from '@/app/[locale]/(app)/expenses/[expenseId]/expense-edit-form';
import { PromoteVendorPanel } from '@/app/[locale]/(app)/expenses/[expenseId]/promote-vendor-panel';
import { ExpenseDetailResolveFocus } from '@/modules/expenses/ui/expense-detail-resolve-focus';
import { ExpenseDetailAttentionPanel } from '@/modules/expenses/ui/expense-detail-attention-panel';
import { ExpenseRoutingStatusPanel } from '@/modules/expenses/ui/expense-routing-status-panel';
import { ExpensePaymentPanel } from '@/modules/expenses/ui/expense-payment-panel';
import { ExpenseActivityTimelineSection } from '@/modules/expenses/ui/expense-activity-timeline-section';
import {
  expenseNeedsProjectAllocationFromDetail,
  listExpenseAttentionRequired,
} from '@/modules/expenses/domain/expense-attention';
import { expenseHasProjectAttribution } from '@/modules/expenses/domain/targeting';
import { resolveExpenseBackNavigation } from '@/modules/expenses/domain/expense-return-navigation';
import { textNavLinkClassName } from '@/components/ui/pressable';

interface ExpensesOrgDetailPageProps {
  readonly expenseId: string;
  readonly routeBase: string;
  readonly surface?: OrgListSurface;
  readonly searchParams?: Record<string, string | string[] | undefined>;
}

export async function ExpensesOrgDetailPage({
  expenseId,
  routeBase,
  surface = 'owner',
  searchParams: rawSearchParams = {},
}: ExpensesOrgDetailPageProps) {
  const rawReturnTo =
    typeof rawSearchParams.returnTo === 'string' ? rawSearchParams.returnTo : undefined;
  const quickCaptureApproved = rawSearchParams.quickCaptureApproved === '1';
  const expenseEditSaved = rawSearchParams.saved === '1';
  const backNavigation = resolveExpenseBackNavigation(rawReturnTo, routeBase);
  const vendorsRouteBase = routeBase.startsWith('/employee') ? '/employee/vendors' : '/vendors';
  const t = await getTranslations('expenses');
  const tQuickCapture = await getTranslations('quickCapture');
  const tCommon = await getTranslations('common');
  const tStatus = await getTranslations('status');
  const locale = await getLocale();

  const data = await withOrgContext(async (context) => {
    if (surface === 'employee') {
      await assertEmployeeAppContext(context);
      if (!orgListHasPermission(context, PERMISSIONS.EXPENSES_READ, surface)) {
        return null;
      }
    }
    try {
      const expense = await getExpense(context, expenseId);
      const [projects, categories, documentsPanel, customFields, correctionChain, tax] =
        await Promise.all([
          listProjectsForOrg(context, { includeProjectId: expense.projectId }),
          listCostCategoriesForOrg(context),
          getEntityDocumentPanelData(context, 'expense', expenseId),
          listCustomFieldValuesForEntity(context, 'expense', expenseId).catch(() => []),
          getExpenseCorrectionChain(context, expenseId).catch(() => null),
          resolveApplicableDefaultTax(
            context,
            expense.expenseDate ?? todayInTimeZone(context.organization.timezone),
          ),
        ]);
      const workPackages = expense.projectId
        ? await listWorkPackagesForOrg(context, expense.projectId)
        : [];
      const vendors = orgListHasPermission(context, PERMISSIONS.VENDORS_READ, surface)
        ? await listVendorsForOrg(context, { status: 'active' }).catch(() => [])
        : [];
      const vendorOptions = vendors.map((vendor) => ({ id: vendor.id, name: vendor.name }));
      if (
        expense.vendorId &&
        !vendorOptions.some((vendor) => vendor.id === expense.vendorId)
      ) {
        const archivedVendor = await getExpenseVendorOptionForHistoricalCorrection(
          context,
          expense.vendorId,
        ).catch(() => null);
        if (archivedVendor) vendorOptions.push(archivedVendor);
      }
      const inventoryItems = orgListHasPermission(context, PERMISSIONS.ASSETS_MANAGE, surface)
        ? await listInventoryItemsForOrg(context).catch(() => [])
        : [];
      const paymentInstruments = await listActivePaymentInstruments(
        context.db,
        context.organizationId,
      ).catch(() => []);
      const supplierBillReferences = orgListHasPermission(context, PERMISSIONS.AP_READ, surface)
        ? await listApBillsForOrg(context, { limit: 200 })
            .then((rows) =>
              rows.map((bill) => ({
                id: bill.id,
                vendorId: bill.vendorId,
                reference: bill.reference,
                status: bill.status,
              })),
            )
            .catch(() => [])
        : [];
      return {
        expense,
        projects,
        categories,
        workPackages,
        defaultPaymentDate: todayInTimeZone(context.organization.timezone),
        vendors: vendorOptions,
        inventoryItems: inventoryItems.map((item) => ({ id: item.id, name: item.name, unit: item.unit })),
        paymentInstruments,
        supplierBillReferences,
        documentsPanel,
        customFields,
        correctionChain,
        taxRatePercent: tax.resolved?.ratePercent ?? null,
        canPromoteVendor: orgListHasPermission(context, PERMISSIONS.VENDORS_MANAGE, surface),
        canFinalizeExpense: orgListHasPermission(context, PERMISSIONS.EXPENSES_FINALIZE, surface),
        canCreateExpense: orgListHasPermission(context, PERMISSIONS.EXPENSES_CREATE, surface),
        canUpdateExpense: orgListHasPermission(context, PERMISSIONS.EXPENSES_UPDATE, surface),
      };
    } catch {
      return null;
    }
  });

  if (!data) notFound();

  const {
    expense,
    projects,
    categories,
    workPackages,
    vendors,
    inventoryItems,
    paymentInstruments,
    supplierBillReferences,
    defaultPaymentDate,
    documentsPanel,
    customFields,
    correctionChain,
    taxRatePercent,
    canPromoteVendor,
    canFinalizeExpense,
    canCreateExpense,
    canUpdateExpense,
  } = data;
  const recurrence = decodeRecurrenceRule(expense.recurrenceRule);
  const canEditFinalized =
    expense.status === 'finalized' && !expense.voidsExpenseId && canUpdateExpense;
  const readOnly = expense.status !== 'draft' && !canEditFinalized;
  const canFinalize =
    expense.status === 'draft' &&
    canFinalizeExpense &&
    (Boolean(expense.costCategoryId) ||
      expenseHasProjectAttribution({
        projectId: expense.projectId,
        allocations: expense.allocations,
      }));
  const canVoid = expense.status === 'finalized' && !expense.voidsExpenseId && canFinalizeExpense;
  const canReverse =
    expense.status === 'finalized' &&
    !expense.voidsExpenseId &&
    !expense.adjustsExpenseId &&
    canFinalizeExpense;
  const canCorrect =
    expense.status === 'finalized' &&
    !expense.voidsExpenseId &&
    canFinalizeExpense &&
    canCreateExpense;
  const showPromoteVendor =
    canPromoteVendor && Boolean(expense.supplierName?.trim()) && !expense.vendorId;

  const hasActiveReversal =
    correctionChain != null &&
    expense.id === correctionChain.originalExpenseId &&
    correctionChain.entries.some(
      (entry) => entry.role === 'reversal' && entry.status === 'finalized',
    );
  const detailIssues = listExpenseAttentionRequired({
    id: expense.id,
    expenseDate: expense.expenseDate,
    description: expense.description,
    supplierName: expense.supplierName,
    vendorId: expense.vendorId,
    vendorName: null,
    projectId: expense.projectId,
    projectName: expense.projectName,
    workPackageId: expense.workPackageId,
    costFamily: expense.costFamily,
    costCategoryId: expense.costCategoryId,
    classificationStatus: expense.classificationStatus,
    grossAmount: expense.grossAmount,
    netAmount: expense.netAmount,
    taxAmount: expense.taxAmount,
    status: expense.status,
    voidsExpenseId: expense.voidsExpenseId,
    adjustsExpenseId: expense.adjustsExpenseId,
    needsProjectAllocation: expenseNeedsProjectAllocationFromDetail(expense),
    hasActiveReversal,
  });
  const detailAttention = detailIssues[0] ?? null;

  return (
    <MainAppPage data-pf-region="finance">
      <Suspense fallback={null}>
        <ExpenseDetailResolveFocus attention={detailAttention} />
      </Suspense>
      <PageHeader
        title={t('detail.title')}
        description={formatBusinessDate(expense.expenseDate, locale)}
        breadcrumb={
          <ContextualBackLink href={backNavigation.href}>
            {t(`backNavigation.${backNavigation.labelKey}`)}
          </ContextualBackLink>
        }
      />

      {quickCaptureApproved ? (
        <Alert tone="success" role="status">
          {tQuickCapture('review.financialApproveSuccess')}
        </Alert>
      ) : null}

      {readOnly && expenseEditSaved ? (
        <Alert tone="success" role="status">
          {t('detail.editSaved')}
        </Alert>
      ) : null}

      {detailIssues.length > 0 ? (
        <ExpenseDetailAttentionPanel issues={detailIssues} />
      ) : null}

      {expense.status === 'finalized' && !expense.projectId ? (
        <MainAppSection>
          <ExpenseRoutingStatusPanel
            allocationIntent={expense.allocationIntent}
            costFamily={expense.costFamily}
            hasProjectAllocationLine={expense.allocations.some(
              (line) => line.targetType === 'project' && line.projectId != null,
            )}
          />
        </MainAppSection>
      ) : null}

      {detailAttention === 'project_allocation' && readOnly ? (
        <div id="expense-allocation" className="scroll-mt-24" aria-hidden />
      ) : null}

      {expense.status === 'draft' && !detailAttention ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-muted)] px-4 py-3 text-sm text-[var(--pf-text-primary)]"
        >
          {t('detail.draftBanner')}
        </div>
      ) : null}

      {expense.status === 'finalized' ? (
        <div
          role="status"
          className="rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-muted)] px-4 py-3 text-sm text-[var(--pf-text-primary)]"
        >
          {canEditFinalized ? t('detail.finalizedEditableBanner') : t('detail.finalizedBanner')}
        </div>
      ) : null}

      <MainAppSection>
        <MainAppSummaryGrid>
          <MainAppSummaryItem label={tCommon('labels.status')}>
            <StatusBadge
              shape={statusShape(expense.status)}
              label={tStatus(`expense.${expense.status}`)}
            />
          </MainAppSummaryItem>
          <MainAppSummaryItem label={t('fields.previewGross')}>
            <MoneyText value={expense.grossAmount} className="font-semibold" />
          </MainAppSummaryItem>
          <MainAppSummaryItem label={t('fields.date')}>
            <span dir="ltr">{formatBusinessDate(expense.expenseDate, locale)}</span>
          </MainAppSummaryItem>
          {readOnly && expense.supplierName?.trim() ? (
            <MainAppSummaryItem label={t('fields.supplier')}>{expense.supplierName}</MainAppSummaryItem>
          ) : null}
        </MainAppSummaryGrid>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <ExpenseDetailActions
            section="primary"
            expenseId={expense.id}
            status={expense.status}
            canFinalize={canFinalize}
            canVoid={canVoid}
            canReverse={canReverse}
            canCorrect={canCorrect}
            expense={expense}
            projects={projects}
            categories={categories}
            amount={expense.grossAmount}
            expenseDate={expense.expenseDate}
          />
        </div>
      </MainAppSection>

      {expense.status === 'finalized' ? (
        <MainAppSection>
          <ExpensePaymentPanel
            expense={expense}
            locale={locale}
            canManage={canFinalizeExpense}
            defaultPaymentDate={data.defaultPaymentDate}
          />
        </MainAppSection>
      ) : null}

      <MainAppSection>
        <ExpenseActivityTimelineSection expenseId={expense.id} locale={locale} />
      </MainAppSection>

      {readOnly ? (
        <MainAppSection title={t('detail.summary')}>
          <div className="grid gap-3 text-sm">
            <DetailRow label={t('fields.description')} value={expense.description} />
            <DetailRow label={t('fields.supplier')} value={expense.supplierName} />
            {expense.vendorId ? (
              <div className="grid gap-0.5">
                <span className="text-xs text-[var(--pf-text-muted)]">{t('fields.linkedVendor')}</span>
                <Link href={`${vendorsRouteBase}/${expense.vendorId}`} className={textNavLinkClassName}>
                  {t('detail.viewVendor')}
                </Link>
              </div>
            ) : null}
            <DetailRow
              label={t('fields.project')}
              value={expense.projectName ?? t('targeting.overhead')}
            />
            <MainAppSummaryGrid className="rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-muted)] p-3">
              <MainAppSummaryItem label={t('fields.previewNet')}>
                <MoneyText value={expense.netAmount} className="font-medium" />
              </MainAppSummaryItem>
              <MainAppSummaryItem label={t('fields.previewTax')}>
                {expense.taxAmount ? (
                  <MoneyText value={expense.taxAmount} className="font-medium" />
                ) : (
                  <span className="text-[var(--pf-text-muted)]">—</span>
                )}
              </MainAppSummaryItem>
              <MainAppSummaryItem label={t('fields.previewGross')}>
                <MoneyText value={expense.grossAmount} className="font-medium" />
              </MainAppSummaryItem>
            </MainAppSummaryGrid>
            <p className="text-xs text-[var(--pf-text-muted)]">{t('fields.previewActualHint')}</p>
          </div>
        </MainAppSection>
      ) : (
        <MainAppSection>
          <ExpenseEditForm
            expense={expense}
            projects={projects}
            categories={categories}
            workPackages={workPackages}
            vendors={vendors}
            inventoryItems={inventoryItems}
            paymentInstruments={paymentInstruments}
            supplierBillReferences={supplierBillReferences}
            defaultToday={defaultPaymentDate}
            taxRatePercent={taxRatePercent}
            savedConfirmation={expenseEditSaved}
            recordedPayment={Boolean(expense.paidAt || expense.paidGrossAmount)}
            returnTo={backNavigation.safeReturnTo}
            detailPath={`${routeBase}/${expense.id}`}
          />
        </MainAppSection>
      )}

      {canReverse || canCorrect || correctionChain?.hasLinks || expense.voidsExpenseId || expense.adjustsExpenseId || expense.notes || expense.recurrenceRule || showPromoteVendor ? (
        <MainAppSection>
          <details className="min-w-0 rounded-lg border border-[var(--pf-border-default)]">
            <summary className="cursor-pointer px-4 py-3 text-sm font-medium">{t('historyAdvanced')}</summary>
            <div className="flex flex-col gap-4 border-t border-[var(--pf-border-default)] px-4 py-4">
              <ExpenseDetailActions
                section="advanced"
                expenseId={expense.id}
                status={expense.status}
                canFinalize={canFinalize}
                canVoid={canVoid}
                canReverse={canReverse}
                canCorrect={canCorrect}
                expense={expense}
                projects={projects}
                categories={categories}
                amount={expense.grossAmount}
                expenseDate={expense.expenseDate}
              />

              {correctionChain ? (
                <ExpenseCorrectionHistory
                  chain={correctionChain}
                  currentExpenseId={expense.id}
                  returnTo={backNavigation.safeReturnTo}
                  routeBase={routeBase}
                />
              ) : null}

              <div className="grid gap-3 text-sm">
                <DetailRow label={t('fields.costFamily')} value={t(`costFamilies.${expense.costFamily}`)} />
                {expense.recurrenceRule ? (
                  <DetailRow
                    label={t('fields.recurrence')}
                    value={
                      recurrence.cadence === 'custom'
                        ? recurrence.customLabel
                        : t(`recurrence.${recurrence.cadence}`)
                    }
                  />
                ) : null}
                {expense.notes ? <DetailRow label={t('fields.notes')} value={expense.notes} /> : null}
                {expense.voidsExpenseId ? (
                  <p className="text-[var(--pf-text-muted)]">
                    {t('detail.reversalOf', { id: expense.voidsExpenseId })}
                  </p>
                ) : null}
                {expense.adjustsExpenseId ? (
                  <p className="text-[var(--pf-text-muted)]">
                    {t('detail.adjustmentOf', { id: expense.adjustsExpenseId })}
                  </p>
                ) : null}
              </div>

              {showPromoteVendor && expense.supplierName ? (
                <PromoteVendorPanel expenseId={expense.id} supplierName={expense.supplierName} />
              ) : null}
            </div>
          </details>
        </MainAppSection>
      ) : null}

      {expense.allocations.length > 0 ? (
        <div id="expense-allocation" className="scroll-mt-24">
          <MainAppSection
            title={
              expense.allocations.filter((line) => line.targetType === 'project').length > 1
                ? t('destination.projectMulti')
                : t('allocation.title')
            }
          >
          <div className="flex min-w-0 flex-col gap-3 text-sm">
            <div className="flex flex-col gap-2">
              {expense.allocations
                .filter((line) => line.targetType === 'project')
                .map((line, index) => (
                  <div
                    key={index}
                    className="flex flex-col gap-1 rounded-md border border-[var(--pf-border-default)] p-3 text-start"
                  >
                    <p className="font-medium">
                      {projects.find((project) => project.id === line.projectId)?.name ??
                        line.projectId}
                    </p>
                    {line.method === 'manual_percent' && line.percent ? (
                      <p className="text-xs text-[var(--pf-text-muted)]">
                        {formatPercentDisplay(line.percent, locale)}
                      </p>
                    ) : null}
                    <MoneyText value={line.amount} className="text-sm font-medium" />
                  </div>
                ))}
              {expense.allocations.some((line) => line.targetType === 'overhead')
                ? expense.allocations
                    .filter((line) => line.targetType === 'overhead')
                    .map((line, index) => (
                      <div
                        key={`overhead-${index}`}
                        className="flex flex-col gap-1 rounded-md border border-[var(--pf-border-default)] p-3 text-start"
                      >
                        <p className="font-medium">{t('targeting.overhead')}</p>
                        <MoneyText value={line.amount} className="text-sm font-medium" />
                      </div>
                    ))
                : null}
            </div>
            <div className="flex items-center justify-between gap-2 border-t border-[var(--pf-border-default)] pt-3 text-start">
              <span className="text-sm font-medium">{tCommon('labels.total')}</span>
              <MoneyText value={expense.netAmount} className="text-sm font-semibold" />
            </div>
          </div>
          </MainAppSection>
        </div>
      ) : null}

      <MainAppSection>
        <EntityCustomFieldsPanel
          entityId={expense.id}
          fields={customFields}
          revalidatePath={`${routeBase}/${expense.id}`}
          saveAction={upsertEntityFieldValueAction}
        />
      </MainAppSection>

      <MainAppSection>
        <DocumentAttachments
          ownerType="expense"
          ownerId={expense.id}
          documents={documentsPanel.documents}
          linkCandidates={documentsPanel.linkCandidates}
          canRead={documentsPanel.canRead}
          canManage={documentsPanel.canManage}
          storageConfigured={documentsPanel.storageConfigured}
        />
      </MainAppSection>
    </MainAppPage>
  );
}

function DetailRow({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="grid min-w-0 gap-0.5 text-start">
      <span className="text-xs text-[var(--pf-text-muted)]">{label}</span>
      <span className="break-words">{value}</span>
    </div>
  );
}
