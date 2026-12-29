'use client';

import { useMemo, useState, useTransition } from 'react';
import { BusinessChangeConfirmDialog } from '@/components/patterns/business-change-confirm-dialog';
import type { BusinessChangeFieldDiff } from '@/shared/business-change/types';
import { EmployerMonthCostNotesEdit } from '@/modules/workforce/ui/employer-month-cost-notes-edit';
import { useLocale, useTranslations } from 'next-intl';
import { formatDecimalDisplay } from '@/shared/number/display';
import {
  applyMonthlyEmployerCostAllocationAction as ownerApplyMonthlyEmployerCostAllocationAction,
  correctMonthlyEmployerCostActualAction as ownerCorrectMonthlyEmployerCostActualAction,
  loadMonthlyEmployerCostReviewAction as ownerLoadMonthlyEmployerCostReviewAction,
  returnMonthlyEmployerCostToEstimateAction as ownerReturnMonthlyEmployerCostToEstimateAction,
  saveMonthlyEmployerCostDraftAction as ownerSaveMonthlyEmployerCostDraftAction,
} from '@/app/[locale]/(app)/workforce/employees/actions';

export const ownerMonthlyEmployerCostReviewActions = {
  loadMonthlyEmployerCostReviewAction: ownerLoadMonthlyEmployerCostReviewAction,
  saveMonthlyEmployerCostDraftAction: ownerSaveMonthlyEmployerCostDraftAction,
  applyMonthlyEmployerCostAllocationAction: ownerApplyMonthlyEmployerCostAllocationAction,
  correctMonthlyEmployerCostActualAction: ownerCorrectMonthlyEmployerCostActualAction,
  returnMonthlyEmployerCostToEstimateAction: ownerReturnMonthlyEmployerCostToEstimateAction,
} as const;

export type MonthlyEmployerCostReviewActions = typeof ownerMonthlyEmployerCostReviewActions;
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { MoneyInput } from '@/components/patterns/money-input';
import { MoneyText } from '@/components/patterns/money-text';
import { formatMoneyString, money } from '@/shared/money';
import { resolveIntlLocale } from '@/shared/i18n/intl-locale';
import {
  MONTHLY_ALLOCATION_METHODS,
  areEmployeeMonthCostsAvailable,
  previewMonthlyCostStrip,
  type MonthlyAllocationMethod,
} from '@/modules/workforce/domain/monthly-cost-gates';
import type { MonthlyEmployerCostReview as MonthlyEmployerCostReviewData } from '@/modules/workforce/application/employer-month-costs';

type MonthCostRow = NonNullable<MonthlyEmployerCostReviewData['month']>;
type ReviewAllocationLine = MonthlyEmployerCostReviewData['lines'][number];

export interface MonthlyEmployerCostProjectOption {
  readonly id: string;
  readonly name: string;
}

interface AllocationLineDraft {
  readonly key: string;
  projectId: string;
  percent: string;
  days: string;
  amount: string;
}

export interface MonthlyEmployerCostReviewProps {
  readonly employeeId: string;
  readonly employeeName: string;
  readonly currency: string;
  readonly defaultYearMonth: string;
  readonly projects?: readonly MonthlyEmployerCostProjectOption[];
  /** Permissioned finance / workforce costs viewers only. */
  readonly canReview: boolean;
  /** When true and gate ready, shows Apply (requires cost.manage). */
  readonly canManage?: boolean;
  readonly isOwner?: boolean;
  /** Server-loaded month row for the default month (existing Owner data). */
  readonly initialReview?: MonthlyEmployerCostReviewData | null;
  /** When true, show payroll month-end approval copy (salary alert path). */
  readonly payrollApprovalMode?: boolean;
  /** When true, offer optional sync of an already-recorded payroll payment amount. */
  readonly payrollObligationPaid?: boolean;
  /** Owner app actions by default; Employee App passes guarded equivalents. */
  readonly reviewActions?: Partial<MonthlyEmployerCostReviewActions>;
}

function newLineKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `line-${Date.now()}`;
}

function emptyAllocationLine(projectId = ''): AllocationLineDraft {
  return { key: newLineKey(), projectId, percent: '', days: '', amount: '' };
}

function formatMonthTitle(yearMonth: string, locale: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  const date = new Date(year!, month! - 1, 1);
  return new Intl.DateTimeFormat(resolveIntlLocale(locale), {
    month: 'long',
    year: 'numeric',
  }).format(date);
}

function mapReviewLines(
  lines: readonly ReviewAllocationLine[],
  projects: readonly MonthlyEmployerCostProjectOption[],
): AllocationLineDraft[] {
  if (lines.length === 0) {
    return [emptyAllocationLine(projects[0]?.id ?? '')];
  }
  return lines.map((line) => ({
    key: newLineKey(),
    projectId: line.projectId ?? '',
    percent: line.percent ?? '',
    days: line.basisDays ?? '',
    amount: line.amount ?? '',
  }));
}

function monthRowFromReview(
  review: MonthlyEmployerCostReviewData | null | undefined,
  yearMonth: string,
): MonthCostRow | null {
  if (!review || review.yearMonth !== yearMonth) return null;
  return review.month;
}

/**
 * Optional month review strip (Agent 5 Flow C).
 * Gate off → draft-only preview; Save is a safe no-op that never claims Actual.
 * Gate on → persists draft / apply via server actions (Actual only after apply).
 */
export function MonthlyEmployerCostReview({
  employeeId,
  employeeName: _employeeName,
  currency,
  defaultYearMonth,
  projects = [],
  canReview,
  canManage = false,
  isOwner = false,
  initialReview = null,
  payrollApprovalMode = false,
  payrollObligationPaid = false,
  reviewActions,
}: MonthlyEmployerCostReviewProps) {
  const actions = { ...ownerMonthlyEmployerCostReviewActions, ...reviewActions };
  const t = useTranslations('workforce');
  const tCommon = useTranslations('common');
  const locale = useLocale();
  const ready = areEmployeeMonthCostsAvailable();
  const [pending, startTransition] = useTransition();

  const [yearMonth, setYearMonth] = useState(defaultYearMonth);
  const [monthRow, setMonthRow] = useState<MonthCostRow | null>(() =>
    monthRowFromReview(initialReview, defaultYearMonth),
  );
  const [estimated, setEstimated] = useState(() => monthRow?.estimatedAmount ?? '');
  const [actual, setActual] = useState(() => monthRow?.actualAmount ?? '');
  const [syncPaidAmount, setSyncPaidAmount] = useState(false);
  const [allocated, setAllocated] = useState(() => initialReview?.run?.allocatedAmount ?? '');
  const [method, setMethod] = useState<MonthlyAllocationMethod>('hours');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [savedDraft, setSavedDraft] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [applied, setApplied] = useState(false);
  const [loadingMonth, setLoadingMonth] = useState(false);
  const [remainderAllocationIntent, setRemainderAllocationIntent] = useState<
    'auto_pool' | 'company_only'
  >('auto_pool');
  const [allocationLines, setAllocationLines] = useState<AllocationLineDraft[]>(() =>
    mapReviewLines(initialReview?.lines ?? [], projects),
  );
  const [pendingSubmittedHours, setPendingSubmittedHours] = useState(
    () => initialReview?.pendingSubmittedHours ?? '0',
  );
  const [appliedConfirmOpen, setAppliedConfirmOpen] = useState(false);
  const [appliedConfirmMode, setAppliedConfirmMode] = useState<'save' | 'apply'>('save');

  function applyLoadedReview(review: MonthlyEmployerCostReviewData, targetYearMonth: string) {
    const month = monthRowFromReview(review, targetYearMonth);
    setMonthRow(month);
    setEstimated(month?.estimatedAmount ?? '');
    setActual(month?.actualAmount ?? '');
    setAllocated(review.run?.allocatedAmount ?? review.preview?.allocatedAmount ?? '');
    setAllocationLines(mapReviewLines(review.lines, projects));
    setSavedDraft(false);
    setApplied(month?.status === 'applied' || month?.status === 'closed');
    setPendingSubmittedHours(review.pendingSubmittedHours);
    setActionError(null);
  }

  async function refreshCurrentMonthReview() {
    const result = await actions.loadMonthlyEmployerCostReviewAction({ employeeId, yearMonth });
    if (result.error) {
      setActionError(result.error);
      return false;
    }
    if (result.review) {
      applyLoadedReview(result.review, yearMonth);
    }
    return true;
  }

  async function handleYearMonthChange(nextYearMonth: string) {
    setYearMonth(nextYearMonth);
    setActionError(null);
    setSavedDraft(false);
    setApplied(false);

    if (nextYearMonth === defaultYearMonth && initialReview?.yearMonth === defaultYearMonth) {
      if (initialReview) applyLoadedReview(initialReview, nextYearMonth);
      return;
    }

    setLoadingMonth(true);
    const result = await actions.loadMonthlyEmployerCostReviewAction({
      employeeId,
      yearMonth: nextYearMonth,
    });
    if (result.error) {
      setActionError(result.error);
      setLoadingMonth(false);
      return;
    }
    if (result.review) {
      applyLoadedReview(result.review, nextYearMonth);
    } else {
      setMonthRow(null);
      setEstimated('');
      setActual('');
      setAllocated('');
      setAllocationLines([emptyAllocationLine(projects[0]?.id ?? '')]);
    }
    setLoadingMonth(false);
  }

  function buildAllocationLinesJson(): string | undefined {
    const rows = allocationLines
      .filter((line) => line.projectId)
      .map((line) => ({
        projectId: line.projectId,
        percent: method === 'percent' ? line.percent || null : null,
        days: method === 'days' ? line.days || null : null,
        hours: method === 'hours' ? line.days || null : null,
        amount: method === 'fixed_amount' ? line.amount || null : null,
      }));
    return rows.length > 0 ? JSON.stringify(rows) : undefined;
  }

  const preview = useMemo(
    () =>
      previewMonthlyCostStrip({
        estimatedAmount: estimated,
        actualAmount: actual,
        allocatedAmount: allocated,
      }),
    [estimated, actual, allocated],
  );

  const monthStatus = monthRow?.status ?? null;
  const hasAppliedMonth = monthStatus === 'applied' || monthStatus === 'closed';
  const estimatedNumeric = Number(estimated || monthRow?.estimatedAmount || 0);
  const actualNumeric = actual.trim() === '' ? null : Number(actual);
  const costDifference =
    actualNumeric != null && Number.isFinite(actualNumeric) && Number.isFinite(estimatedNumeric)
      ? actualNumeric - estimatedNumeric
      : null;

  const appliedCorrectionDiffs = useMemo((): BusinessChangeFieldDiff[] => {
    if (!hasAppliedMonth || !monthRow) return [];
    const rows: BusinessChangeFieldDiff[] = [];
    if (estimated !== (monthRow.estimatedAmount ?? '')) {
      rows.push({
        fieldLabel: t('monthReview.estimatedInput'),
        before: monthRow.estimatedAmount
          ? formatMoneyString(monthRow.estimatedAmount, currency, locale)
          : '—',
        after: estimated ? formatMoneyString(estimated, currency, locale) : '—',
      });
    }
    const priorActual = monthRow.actualAmount ?? '';
    const nextActual = actual.trim() === '' ? '' : actual;
    if (nextActual !== priorActual) {
      rows.push({
        fieldLabel: t('monthReview.actualInput'),
        before: priorActual ? formatMoneyString(priorActual, currency, locale) : '—',
        after: nextActual ? formatMoneyString(nextActual, currency, locale) : '—',
      });
    }
    if (syncPaidAmount) {
      rows.push({
        fieldLabel: t('monthReview.syncPaidAmount'),
        before: t('retroactiveEdit.monthCostSyncOff'),
        after: t('retroactiveEdit.monthCostSyncOn'),
      });
    }
    return rows;
  }, [actual, currency, estimated, hasAppliedMonth, locale, monthRow, syncPaidAmount, t]);

  if (!canReview) return null;

  async function persistMonthCost(): Promise<{ error?: string }> {
    const payload = {
      employeeId,
      yearMonth,
      estimatedAmount: estimated,
      actualAmount: actual.trim() === '' ? null : actual,
    };
    if (hasAppliedMonth || payload.actualAmount) {
      return actions.correctMonthlyEmployerCostActualAction({
        ...payload,
        correctionNote: null,
        syncPaidAmount,
        changeAcknowledged: true,
      });
    }
    return actions.saveMonthlyEmployerCostDraftAction({
      employeeId: payload.employeeId,
      yearMonth: payload.yearMonth,
      estimatedAmount: payload.estimatedAmount,
      actualAmount: payload.actualAmount ?? undefined,
      method: showAdvanced ? method : undefined,
      allocationLinesJson: showAdvanced ? buildAllocationLinesJson() : undefined,
      remainderAllocationIntent:
        Number(preview.unallocatedAmount) > 0 ? remainderAllocationIntent : undefined,
    });
  }

  function runPersistAfterConfirm(mode: 'save' | 'apply') {
    if (mode === 'save') {
      handleSaveDraftConfirmed();
      return;
    }
    handleApplyConfirmed();
  }

  function handleSaveDraft() {
    setActionError(null);
    if (!ready) {
      setSavedDraft(true);
      return;
    }
    if (hasAppliedMonth && isOwner && appliedCorrectionDiffs.length > 0) {
      setAppliedConfirmMode('save');
      setAppliedConfirmOpen(true);
      return;
    }
    handleSaveDraftConfirmed();
  }

  function handleSaveDraftConfirmed() {
    startTransition(async () => {
      const result = await persistMonthCost();
      if (result.error) {
        setActionError(result.error);
        return;
      }
      const refreshed = await refreshCurrentMonthReview();
      if (!refreshed) return;
      setSavedDraft(true);
      if (actual.trim() !== '' || hasAppliedMonth) setApplied(true);
    });
  }

  function handleApply() {
    setActionError(null);
    if (!ready || !canManage) return;
    if (hasAppliedMonth && isOwner && appliedCorrectionDiffs.length > 0) {
      setAppliedConfirmMode('apply');
      setAppliedConfirmOpen(true);
      return;
    }
    handleApplyConfirmed();
  }

  function handleApplyConfirmed() {
    startTransition(async () => {
      const saveResult = await persistMonthCost();
      if (saveResult.error) {
        setActionError(saveResult.error);
        return;
      }
      if (hasAppliedMonth) {
        const refreshed = await refreshCurrentMonthReview();
        if (!refreshed) return;
        setSavedDraft(true);
        setApplied(true);
        return;
      }
      const applyResult = await actions.applyMonthlyEmployerCostAllocationAction({
        employeeId,
        yearMonth,
        changeAcknowledged: true,
      });
      if (applyResult.error) {
        setActionError(applyResult.error);
        return;
      }
      const refreshed = await refreshCurrentMonthReview();
      if (!refreshed) return;
      setSavedDraft(true);
      setApplied(true);
    });
  }

  function handleReturnToEstimate() {
    setActionError(null);
    if (!ready || !canManage) return;
    startTransition(async () => {
      const result = await actions.returnMonthlyEmployerCostToEstimateAction({
        employeeId,
        yearMonth,
      });
      if (result.error) {
        setActionError(result.error);
        return;
      }
      const refreshed = await refreshCurrentMonthReview();
      if (!refreshed) return;
      setSavedDraft(true);
      setApplied(true);
    });
  }

  return (
    <Card className="flex flex-col gap-4 p-4 sm:p-6">
      <div className="text-start">
        <h2 className="text-base font-semibold" data-pf-block="title">
          {payrollApprovalMode ? t('monthReview.payrollTitle') : t('monthReview.title')}
        </h2>
        <p className="text-sm text-[var(--pf-text-secondary)]">
          {payrollApprovalMode ? t('monthReview.payrollDescription') : t('monthReview.description')}
        </p>
      </div>

      {!ready ? (
        <Alert tone="info">{t('monthReview.gateOff')}</Alert>
      ) : null}

      {actionError ? <Alert tone="danger">{actionError}</Alert> : null}

      {Number(pendingSubmittedHours) > 0 ? (
        <Alert tone="warning">
          {t('monthReview.pendingSubmittedHoursBanner', {
            hours: formatDecimalDisplay(pendingSubmittedHours),
          })}
        </Alert>
      ) : null}

      <Field label={t('monthReview.yearMonth')}>
        {(control) => (
          <div className="flex flex-col gap-1">
            <p className="text-sm font-medium">{formatMonthTitle(yearMonth, locale)}</p>
            <Input
              {...control}
              type="month"
              value={yearMonth}
              onChange={(event) => void handleYearMonthChange(event.target.value)}
              disabled={loadingMonth || pending}
              dir="ltr"
            />
          </div>
        )}
      </Field>

      {loadingMonth ? (
        <p className="text-sm text-[var(--pf-text-muted)]">{tCommon('states.loading')}</p>
      ) : null}

      <div className="rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-surface-subtle)] px-3 py-2 text-xs text-[var(--pf-text-secondary)]">
        <p className="font-medium text-[var(--pf-text-primary)]">{t('monthReview.costConceptsTitle')}</p>
        <ul className="mt-1 list-inside list-disc space-y-0.5">
          <li>{t('monthReview.costConceptBaseSalary')}</li>
          <li>{t('monthReview.costConceptEmployerCostFullMonth')}</li>
          <li>{t('monthReview.costConceptPaidAmount')}</li>
          <li>{t('monthReview.costConceptOpenMonthAccrual')}</li>
        </ul>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-md border border-[var(--pf-border-default)] p-3">
          <p className="text-xs text-[var(--pf-text-muted)]">
            {preview.knownQuality === 'actual'
              ? t('monthReview.knownCostActualOverride')
              : t('monthReview.knownCostEstimated')}
          </p>
          <MoneyText value={money(preview.knownAmount, currency)} />
          <p className="mt-1 text-xs text-[var(--pf-text-muted)]">
            {t(`monthReview.knownQuality.${preview.knownQuality}`)}
          </p>
        </div>
        <div className="rounded-md border border-[var(--pf-border-default)] p-3">
          <p className="text-xs text-[var(--pf-text-muted)]">{t('monthReview.allocated')}</p>
          <MoneyText value={money(preview.allocatedAmount, currency)} />
        </div>
        <div className="rounded-md border border-[var(--pf-border-default)] p-3">
          <p className="text-xs text-[var(--pf-text-muted)]">{t('monthReview.unallocated')}</p>
          <MoneyText value={money(preview.unallocatedAmount, currency)} />
        </div>
        <div className="rounded-md border border-[var(--pf-border-default)] p-3">
          <p className="text-xs text-[var(--pf-text-muted)]">{t('monthReview.status')}</p>
          <p className="text-sm font-medium">{t(`monthReview.statuses.${preview.status}`)}</p>
        </div>
      </div>

      <p className="text-sm">
        {preview.knownQuality === 'actual'
          ? t('monthReview.effectiveCostActualOverride')
          : t('monthReview.effectiveCostEstimated')}{' '}
        <MoneyText value={money(preview.knownAmount, currency)} />
      </p>

      {actualNumeric == null ? (
        <p className="text-sm text-[var(--pf-text-muted)]">{t('monthReview.noActualHint')}</p>
      ) : null}

      {costDifference != null ? (
        <div className="rounded-md border border-[var(--pf-border-default)] p-3 text-sm">
          <p>
            {t('monthReview.estimatedEmployerCost')}:{' '}
            <MoneyText value={money(String(estimatedNumeric), currency)} />
          </p>
          <p>
            {t('monthReview.actualEmployerCost')}:{' '}
            <MoneyText value={money(String(actualNumeric), currency)} />
          </p>
          <p>
            {t('monthReview.costDifference')}:{' '}
            <MoneyText
              value={money(String(costDifference), currency)}
              className={costDifference >= 0 ? 'text-[var(--pf-text-primary)]' : undefined}
            />
          </p>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={t('monthReview.estimatedEmployerCost')}
          optionalLabel={tCommon('labels.optional')}
          description={t('monthReview.estimatedHint')}
        >
          {(control) => (
            <MoneyInput
              {...control}
              value={estimated}
              onValueChange={setEstimated}
              currency={currency}
              currencySymbol={currency}
            />
          )}
        </Field>
        <Field
          label={t('monthReview.actualEmployerCost')}
          optionalLabel={tCommon('labels.optional')}
          description={t('monthReview.actualHint')}
        >
          {(control) => (
            <MoneyInput
              {...control}
              value={actual}
              onValueChange={setActual}
              currency={currency}
              currencySymbol={currency}
            />
          )}
        </Field>
      </div>

      {Number(preview.unallocatedAmount) > 0 ? (
        <Field label={t('monthReview.remainderIntent')}>
          {(control) => (
            <Select
              value={remainderAllocationIntent}
              onValueChange={(value) =>
                setRemainderAllocationIntent(value as typeof remainderAllocationIntent)
              }
            >
              <SelectTrigger id={control.id} aria-describedby={control['aria-describedby']}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto_pool">{t('monthReview.remainderAutoPool')}</SelectItem>
                <SelectItem value="company_only">
                  {t('monthReview.remainderCompanyOnly')}
                </SelectItem>
              </SelectContent>
            </Select>
          )}
        </Field>
      ) : null}

      {!showAdvanced ? (
        <Button type="button" variant="ghost" className="self-start" onClick={() => setShowAdvanced(true)}>
          {tCommon('actions.showAdvanced')}
        </Button>
      ) : (
        <div className="flex flex-col gap-3 rounded-lg border border-[var(--pf-border-default)] p-3">
          <Field label={t('monthReview.method')} description={t('monthReview.methodHint')}>
            {(control) => (
              <Select
                value={method}
                onValueChange={(value) => setMethod(value as MonthlyAllocationMethod)}
              >
                <SelectTrigger id={control.id}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MONTHLY_ALLOCATION_METHODS.map((item) => (
                    <SelectItem key={item} value={item}>
                      {t(`monthReview.methods.${item}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </Field>
          {projects.length > 0 ? (
            <div className="flex flex-col gap-3">
              <p className="text-xs font-medium text-[var(--pf-text-secondary)]">
                {t('monthReview.projectLinesTitle')}
              </p>
              {allocationLines.map((line, index) => (
                <div
                  key={line.key}
                  className="flex flex-col gap-2 rounded-md border border-[var(--pf-border-default)] p-3"
                >
                  <Field label={t('monthReview.projectLine', { row: index + 1 })}>
                    {(control) => (
                      <Select
                        value={line.projectId}
                        onValueChange={(value) =>
                          setAllocationLines((prev) =>
                            prev.map((item) =>
                              item.key === line.key ? { ...item, projectId: value } : item,
                            ),
                          )
                        }
                      >
                        <SelectTrigger id={control.id}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {projects.map((project) => (
                            <SelectItem key={project.id} value={project.id}>
                              {project.name}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </Field>
                  {method === 'percent' ? (
                    <Field label={t('monthReview.methods.percent')}>
                      {(control) => (
                        <Input
                          {...control}
                          inputMode="decimal"
                          value={line.percent}
                          onChange={(event) =>
                            setAllocationLines((prev) =>
                              prev.map((item) =>
                                item.key === line.key
                                  ? { ...item, percent: event.target.value }
                                  : item,
                              ),
                            )
                          }
                          dir="ltr"
                        />
                      )}
                    </Field>
                  ) : null}
                  {method === 'days' || method === 'hours' ? (
                    <Field
                      label={
                        method === 'days'
                          ? t('monthReview.methods.days')
                          : t('monthReview.methods.hours')
                      }
                    >
                      {(control) => (
                        <Input
                          {...control}
                          inputMode="decimal"
                          value={line.days}
                          onChange={(event) =>
                            setAllocationLines((prev) =>
                              prev.map((item) =>
                                item.key === line.key
                                  ? { ...item, days: event.target.value }
                                  : item,
                              ),
                            )
                          }
                          dir="ltr"
                        />
                      )}
                    </Field>
                  ) : null}
                  {method === 'fixed_amount' ? (
                    <Field label={t('monthReview.methods.fixed_amount')}>
                      {(control) => (
                        <MoneyInput
                          {...control}
                          value={line.amount}
                          onValueChange={(value) =>
                            setAllocationLines((prev) =>
                              prev.map((item) =>
                                item.key === line.key ? { ...item, amount: value } : item,
                              ),
                            )
                          }
                          currency={currency}
                          currencySymbol={currency}
                        />
                      )}
                    </Field>
                  ) : null}
                </div>
              ))}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="self-start"
                onClick={() =>
                  setAllocationLines((prev) => [
                    ...prev,
                    emptyAllocationLine(projects[0]?.id ?? ''),
                  ])
                }
              >
                {t('monthReview.addProjectLine')}
              </Button>
            </div>
          ) : (
            <Field
              label={t('monthReview.allocatedInput')}
              optionalLabel={tCommon('labels.optional')}
              description={t('monthReview.allocatedInputHint')}
            >
              {(control) => (
                <MoneyInput
                  {...control}
                  value={allocated}
                  onValueChange={setAllocated}
                  currency={currency}
                  currencySymbol={currency}
                />
              )}
            </Field>
          )}
        </div>
      )}

      {hasAppliedMonth && isOwner && monthRow ? (
        <EmployerMonthCostNotesEdit
          employeeId={employeeId}
          yearMonth={yearMonth}
          initialNotes={monthRow.notes ?? null}
          currency={currency}
        />
      ) : null}

      <Button
        type="button"
        size="lg"
        block
        variant="secondary"
        disabled={pending || loadingMonth}
        onClick={handleSaveDraft}
      >
        {ready ? t('monthReview.saveDraft') : t('monthReview.saveLater')}
      </Button>

      {ready && canManage && payrollObligationPaid && (hasAppliedMonth || actual.trim() !== '') ? (
        <label className="flex items-start gap-2 text-sm text-[var(--pf-text-secondary)]">
          <input
            type="checkbox"
            className="mt-1"
            checked={syncPaidAmount}
            onChange={(event) => setSyncPaidAmount(event.target.checked)}
          />
          <span>{t('monthReview.syncPaidAmount')}</span>
        </label>
      ) : null}

      {ready && canManage ? (
        <Button
          type="button"
          size="lg"
          block
          disabled={pending || loadingMonth || preview.status === 'over' || preview.status === 'not_started'}
          onClick={handleApply}
        >
          {hasAppliedMonth
            ? t('monthReview.correctEmployerCost')
            : t('monthReview.applyAllocation')}
        </Button>
      ) : null}

      {payrollApprovalMode ? (
        <p className="text-xs text-[var(--pf-text-muted)]">{t('monthReview.payrollConfirmSeparateHint')}</p>
      ) : null}

      {ready && canManage && monthRow?.actualAmount ? (
        <Button
          type="button"
          variant="secondary"
          size="lg"
          block
          disabled={pending || loadingMonth}
          onClick={handleReturnToEstimate}
        >
          {t('monthReview.returnToEstimate')}
        </Button>
      ) : null}

      {savedDraft ? (
        <p className="text-xs text-[var(--pf-text-muted)]">
          {applied ? t('monthReview.applied') : t('monthReview.draftSaved')}
        </p>
      ) : null}

      <p className="text-xs text-[var(--pf-text-muted)]">{t('monthReview.disclaimer')}</p>

      <BusinessChangeConfirmDialog
        open={appliedConfirmOpen}
        onOpenChange={setAppliedConfirmOpen}
        title={t('retroactiveEdit.monthCostConfirmTitle')}
        description={t('retroactiveEdit.monthCostConfirmDescription')}
        changes={appliedCorrectionDiffs}
        pending={pending}
        onConfirm={() => {
          setAppliedConfirmOpen(false);
          runPersistAfterConfirm(appliedConfirmMode);
        }}
        onBackToEdit={() => setAppliedConfirmOpen(false)}
      />
    </Card>
  );
}
