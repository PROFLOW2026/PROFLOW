import { ChevronLeft, ChevronRight, FolderKanban, Plus, Receipt } from 'lucide-react';
import type { ReactNode } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import { Link } from '@/shared/i18n/navigation';
import { CoverageDisclosure } from '@/components/patterns/coverage-disclosure';
import { BillingNetPrimaryDisplay } from '@/components/patterns/billing-net-primary-display';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { textNavLinkClassName } from '@/components/ui/pressable';
import { cn } from '@/shared/ui/cn';
import type { ExperienceDashboardCard } from '@/modules/tenancy';
import type { HomeDashboardData } from '../application/get-home-dashboard';
import { mapCoverageToSources, partialNote, standalonePartialNotes } from './map-coverage-sources';
import { DashboardMissingDataTrigger } from './dashboard-missing-data-trigger';
import { mapDashboardMissingDataToView } from './map-dashboard-missing-data-view';
import { partitionDashboardCompletenessItems } from '../domain/dashboard-missing-data';
import { HomeDashboardOwnerView } from './home-dashboard-owner-view';
import { BusinessProfitabilityAllocationToggle } from './business-profitability-allocation-toggle';
import type { BusinessProfitabilityAllocationMode } from '../domain/business-profitability-allocation-mode';
import { HomeLaborReconciliation, HomePendingTimeAlert } from './home-labor-alerts';
import { DashboardQuickAccessSection } from './dashboard-quick-access-section';
import { DashboardAttentionCards } from './dashboard-attention-cards';
import { DashboardContractSummaryRow } from './dashboard-contract-summary-row';
import { DashboardRecentProjectsSection } from './dashboard-recent-projects-section';
import type { DashboardKpiKey } from '../domain/dashboard-missing-data';
import type { DashboardKpiDetailContent } from '../domain/dashboard-kpi-detail';
import {
  cashLineDisplayText,
  type MonthCashExpectedLine,
  type MonthCashPaidLine,
  type MonthCashSource,
} from '../domain/month-cash-flow';
import { formatPayrollPeriodDocument } from '../domain/payroll-cash-display';
import { MonthCashMonthPicker } from './month-cash-month-picker';
import type { RevenueTriplet } from '@/modules/billing/domain/revenue-position';
import { compareMoney, isZeroMoney, subtractMoney } from '@/shared/money';
import { addPrivateComponent } from '../domain/dashboard-contract-summary';
import { grossWhenVatExists } from '../domain/recognized-cost-gross';
import {
  billingCollectedMonthHref,
  buildAllocatedOverheadDetail,
  buildApOutstandingDetail,
  buildBillingInvoicedDetail,
  buildBillingOutstandingDetail,
  buildBillingPaidDetail,
  buildBusinessCashOutstandingDetail,
  buildBusinessCashPaidDetail,
  buildCommitmentsDetail,
  buildCompanyActualDetail,
  buildCompanyProfitDetail,
  buildContractValueDetail,
  buildCostsThisMonthDetail,
  dashboardCashPaidMonthHref,
  buildCurrentProfitDetail,
  buildExpectedRemainingDetail,
  buildForecastCostDetail,
  buildForecastProfitDetail,
  buildInvoicedThisMonthDetail,
  buildUnallocatedBusinessCostsDetail,
} from '../domain/dashboard-kpi-detail-builders';
import {
  mapDashboardKpiDetailCopy,
  mapDashboardKpiDetailTriggerCopy,
} from './dashboard-kpi-detail-copy';
import { DashboardKpiCard } from './dashboard-kpi-card';
import { usesOwnerDashboardLayout } from '@/modules/tenancy/domain/experience-dashboard-layout';
import { HomeDashboardCardSupplements } from './home-dashboard-card-supplements';
import {
  isExperienceUiVisible,
  type ExperienceUiToggleId,
} from '@/modules/tenancy/domain/experience-ui-registry';

function showDashboardUi(data: HomeDashboardData, id: ExperienceUiToggleId): boolean {
  return isExperienceUiVisible(id, data.experienceUiContext);
}

interface HomeDashboardContentProps {
  data: HomeDashboardData;
  readonly allocationMode?: BusinessProfitabilityAllocationMode;
}

function shouldUseOwnerDashboard(data: HomeDashboardData): boolean {
  return usesOwnerDashboardLayout(data.dashboardLayoutMode);
}

export async function HomeDashboardContent({
  data,
  allocationMode = 'direct_only',
}: HomeDashboardContentProps) {
  const [t, locale] = await Promise.all([getTranslations('dashboard'), getLocale()]);
  const tFinancial = await getTranslations('financial');
  const tNav = await getTranslations('nav');
  const vatLabels = {
    exVat: t('businessSummary.exVat'),
    vat: t('businessSummary.vatAmount'),
    incVat: tFinancial('kpis.includingVat'),
    noVat: t('businessSummary.noVat'),
  };

  if (data.isBrandNew) {
    const startKind = data.emptyStartKind ?? 'project';
    const emptyHref =
      startKind === 'work_order'
        ? '/work-orders/new'
        : startKind === 'job'
          ? '/jobs/new'
          : '/projects/new';
    const emptyCopy =
      startKind === 'work_order'
        ? {
            title: t('empty.workOrder.title'),
            body: t('empty.workOrder.body'),
            action: t('empty.workOrder.action'),
          }
        : startKind === 'job'
          ? {
              title: t('empty.job.title'),
              body: t('empty.job.body'),
              action: t('empty.job.action'),
            }
          : {
              title: t('empty.title'),
              body: t('empty.body'),
              action: t('empty.action'),
            };

    return (
      <EmptyState
        icon={FolderKanban}
        title={emptyCopy.title}
        description={emptyCopy.body}
        action={
          <div className="flex flex-col gap-2 sm:flex-row">
            {data.canCreateProject ? (
              <Button asChild>
                <Link href={emptyHref} prefetch={false}>
                  <Plus aria-hidden />
                  {emptyCopy.action}
                </Link>
              </Button>
            ) : null}
            {data.canCreateExpense ? (
              <Button asChild variant="secondary">
                <Link href="/expenses/new" prefetch={false}>
                  <Receipt aria-hidden />
                  {tNav('newMenu.expense')}
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />
    );
  }

  if (!data.isBrandNew && shouldUseOwnerDashboard(data)) {
    const supplementCards =
      data.dashboardLayoutMode === 'all_capabilities' ? data.allCapabilitiesSupplements : [];
    return (
      <div className="flex min-w-0 flex-col gap-6">
        <BusinessProfitabilityAllocationToggle activeMode={allocationMode} />
        <HomeDashboardOwnerView data={data} />
        {supplementCards.length > 0 ? (
          <HomeDashboardCardSupplements data={data} cards={supplementCards} />
        ) : null}
      </div>
    );
  }

  const cardSet = new Set(data.dashboardCards);
  const showMoneyChrome =
    cardSet.has('contractValue') ||
    cardSet.has('profit') ||
    cardSet.has('forecast') ||
    cardSet.has('commitments') ||
    cardSet.has('billing') ||
    cardSet.has('collections');

  const coverageSources = data.profitCoverage
    ? mapCoverageToSources(data.profitCoverage, tFinancial)
    : [];
  const contractValueNote =
    data.contractValueCoverage?.partials?.[0] &&
    partialNote(
      data.contractValueCoverage.partials[0].reason,
      data.contractValueCoverage.partials[0].count,
      tFinancial,
    );

  const completenessPartitions = partitionDashboardCompletenessItems(data.missingDataItems);
  const translateDashboard = (key: string, values?: Record<string, string | number>) =>
    t(key, values as Record<string, string | number> | undefined);
  const missingDataItemsView = mapDashboardMissingDataToView(
    completenessPartitions.missing,
    translateDashboard,
    { locale },
  );
  const attentionItemsView = mapDashboardMissingDataToView(
    completenessPartitions.attention,
    translateDashboard,
    { locale },
  );
  const hasCompletenessTrigger =
    missingDataItemsView.length > 0 || attentionItemsView.length > 0;

  const detailCopy = mapDashboardKpiDetailCopy(t);
  const triggerCopy = mapDashboardKpiDetailTriggerCopy(t);
  const kpiBreakdown = data.kpiBreakdown;

  function isKpiUnavailable(key: DashboardKpiKey): boolean {
    return data.kpiAvailability?.[key] === 'unavailable';
  }

  function renderCard(card: ExperienceDashboardCard): ReactNode {
    switch (card) {
      case 'attention':
        return null;

      case 'activeWork':
        if (data.recentProjects.length === 0) return null;
        return (
          <section key={card} className="min-w-0 max-w-full">
            <DashboardRecentProjectsSection
              projects={data.recentProjects}
              workKindFilter={data.workKindFilter}
            />
          </section>
        );

      case 'contractValue':
        if (data.contractSummary) {
          return (
            <section key={card} className="min-w-0 max-w-full">
              <DashboardContractSummaryRow
                summary={data.contractSummary}
                netInvoiced={data.contractNetInvoiced}
                privateWorks={data.privateWorks}
              />
            </section>
          );
        }
        if (!data.totalContractValue && !isKpiUnavailable('contractValue')) return null;
        return (
          <section key={card} className="min-w-0 max-w-full">
            <div data-pf-slot="kpi-grid" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DashboardKpiCard
                title={tFinancial('kpis.currentContract')}
                money={isKpiUnavailable('contractValue') ? undefined : data.totalContractValue ?? undefined}
                unavailable={isKpiUnavailable('contractValue')}
                unavailableLabel={t('missingData.kpiUnavailable')}
                unavailableHint={t('missingData.kpiUnavailableContractHint')}
                hint={isKpiUnavailable('contractValue') ? undefined : tFinancial('basis.netExVat')}
                detail={
                  data.totalContractValue && !isKpiUnavailable('contractValue')
                    ? buildContractValueDetail(
                        data.totalContractValue,
                        tFinancial('kpis.currentContract'),
                        detailCopy,
                      )
                    : undefined
                }
                detailCopy={triggerCopy}
                detailNotes={contractValueNote ? [contractValueNote] : undefined}
              />
            </div>
          </section>
        );

      case 'profit':
        if (
          !data.showProfit ||
          (!data.estimatedProfit && !isKpiUnavailable('estimatedProfit'))
        ) {
          return null;
        }
        return (
          <section key={card} className="min-w-0 max-w-full">
            <div data-pf-slot="kpi-grid" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DashboardKpiCard
                title={t('kpiLabels.expectedProfit')}
                money={
                  isKpiUnavailable('estimatedProfit') ? undefined : data.estimatedProfit ?? undefined
                }
                detail={
                  data.estimatedProfit && !isKpiUnavailable('estimatedProfit')
                    ? buildCurrentProfitDetail(
                        data.estimatedProfit,
                        data.totalContractValue,
                        data.forecast?.totalActualProjectCost ?? data.totalActualCost,
                        t('kpiLabels.expectedProfit'),
                        detailCopy,
                        data.privateWorks
                          ? { label: t('contractSummary.privateWorks'), money: data.privateWorks.agreedNet }
                          : null,
                      )
                    : undefined
                }
                detailCopy={triggerCopy}
                unavailable={isKpiUnavailable('estimatedProfit')}
                unavailableLabel={t('missingData.kpiUnavailable')}
                unavailableHint={t('missingData.kpiUnavailableProfitHint')}
                hint={isKpiUnavailable('estimatedProfit') ? undefined : tFinancial('basis.profitNet')}
                footer={<CoverageDisclosure sources={coverageSources} />}
              />
            </div>
          </section>
        );

      case 'forecast':
        if (!data.forecast) return null;
        return (
          <section key={card} className="min-w-0 max-w-full">
            <div data-pf-slot="kpi-grid" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DashboardKpiCard
                title={tFinancial('kpis.forecast')}
                money={
                  isKpiUnavailable('forecastCost')
                    ? undefined
                    : data.forecast.totalForecastFinalCost ?? undefined
                }
                grossMoney={grossWhenVatExists(
                  data.forecast.totalForecastFinalCost,
                  data.forecast.totalForecastFinalCostGross,
                )}
                grossLabel={tFinancial('kpis.includingVat')}
                unavailable={isKpiUnavailable('forecastCost')}
                unavailableLabel={t('missingData.kpiUnavailable')}
                unavailableHint={t('missingData.kpiUnavailableCostHint')}
                hint={isKpiUnavailable('forecastCost') ? undefined : tFinancial('basis.netExVat')}
                detail={
                  data.forecast.totalForecastFinalCost && !isKpiUnavailable('forecastCost')
                    ? buildForecastCostDetail(
                        data.forecast.totalForecastFinalCost,
                        {
                          actualCost: data.forecast.totalActualProjectCost,
                          committed: kpiBreakdown?.committed ?? data.forecast.totalRemainingCommitments,
                          expectedRemaining:
                            kpiBreakdown?.expectedRemaining ?? data.forecast.totalExpectedRemaining,
                        },
                        tFinancial('kpis.forecast'),
                        detailCopy,
                      )
                    : undefined
                }
                detailCopy={triggerCopy}
              />
              <DashboardKpiCard
                title={tFinancial('kpis.expectedRemaining')}
                money={
                  isKpiUnavailable('forecastCost')
                    ? undefined
                    : data.forecast.totalExpectedRemaining ?? undefined
                }
                unavailable={isKpiUnavailable('forecastCost')}
                unavailableLabel={t('missingData.kpiUnavailable')}
                unavailableHint={t('missingData.kpiUnavailableCostHint')}
                detail={
                  data.forecast.totalExpectedRemaining && !isKpiUnavailable('forecastCost')
                    ? buildExpectedRemainingDetail(
                        data.forecast.totalExpectedRemaining,
                        {
                          actualCost: data.forecast.totalActualProjectCost,
                          committed: kpiBreakdown?.committed ?? data.forecast.totalRemainingCommitments,
                        },
                        tFinancial('kpis.expectedRemaining'),
                        detailCopy,
                      )
                    : undefined
                }
                detailCopy={triggerCopy}
              />
              <DashboardKpiCard
                title={tFinancial('kpis.allocatedOverhead')}
                money={
                  isKpiUnavailable('actualCost')
                    ? undefined
                    : data.forecast.totalAllocatedOverhead ?? undefined
                }
                grossMoney={grossWhenVatExists(
                  data.forecast.totalAllocatedOverhead,
                  data.forecast.totalAllocatedOverheadGross,
                )}
                grossLabel={tFinancial('kpis.includingVat')}
                unavailable={isKpiUnavailable('actualCost')}
                unavailableLabel={t('missingData.kpiUnavailable')}
                unavailableHint={t('missingData.kpiUnavailableCostHint')}
                detail={
                  data.forecast.totalAllocatedOverhead && !isKpiUnavailable('actualCost')
                    ? buildAllocatedOverheadDetail(
                        data.forecast.totalAllocatedOverhead,
                        tFinancial('kpis.allocatedOverhead'),
                        detailCopy,
                      )
                    : undefined
                }
                detailCopy={triggerCopy}
              />
              {data.showProfit && data.forecast.totalActualMargin ? (
                <DashboardKpiCard
                  title={t('kpiLabels.currentProfit')}
                  money={
                    isKpiUnavailable('actualMargin')
                      ? undefined
                      : data.forecast.totalActualMargin
                  }
                  unavailable={isKpiUnavailable('actualMargin')}
                  unavailableLabel={t('missingData.kpiUnavailable')}
                  unavailableHint={t('missingData.kpiUnavailableProfitHint')}
                  hint={isKpiUnavailable('actualMargin') ? undefined : tFinancial('basis.profitNet')}
                  detail={
                    !isKpiUnavailable('actualMargin')
                      ? buildCurrentProfitDetail(
                          data.forecast.totalActualMargin,
                          data.totalContractValue,
                          data.forecast.totalActualProjectCost,
                          t('kpiLabels.currentProfit'),
                          detailCopy,
                          data.privateWorks
                            ? {
                                label: t('contractSummary.privateWorks'),
                                money: data.privateWorks.agreedNet,
                              }
                            : null,
                        )
                      : undefined
                  }
                  detailCopy={triggerCopy}
                />
              ) : isKpiUnavailable('actualMargin') ? (
                <DashboardKpiCard
                  title={t('kpiLabels.currentProfit')}
                  unavailable
                  unavailableLabel={t('missingData.kpiUnavailable')}
                  unavailableHint={t('missingData.kpiUnavailableProfitHint')}
                />
              ) : null}
              {data.showProfit && data.forecast.totalForecastMargin ? (
                <DashboardKpiCard
                  title={t('kpiLabels.expectedProfit')}
                  money={
                    isKpiUnavailable('forecastMargin')
                      ? undefined
                      : data.forecast.totalForecastMargin
                  }
                  unavailable={isKpiUnavailable('forecastMargin')}
                  unavailableLabel={t('missingData.kpiUnavailable')}
                  unavailableHint={t('missingData.kpiUnavailableProfitHint')}
                  hint={
                    isKpiUnavailable('forecastMargin') ? undefined : tFinancial('basis.profitNet')
                  }
                  detail={
                    !isKpiUnavailable('forecastMargin')
                      ? buildForecastProfitDetail(
                          data.forecast.totalForecastMargin,
                          data.totalContractValue,
                          data.forecast.totalForecastFinalCost,
                          t('kpiLabels.expectedProfit'),
                          detailCopy,
                        )
                      : undefined
                  }
                  detailCopy={triggerCopy}
                />
              ) : isKpiUnavailable('forecastMargin') ? (
                <DashboardKpiCard
                  title={t('kpiLabels.expectedProfit')}
                  unavailable
                  unavailableLabel={t('missingData.kpiUnavailable')}
                  unavailableHint={t('missingData.kpiUnavailableProfitHint')}
                />
              ) : null}
              {data.forecast.companyActual != null ? (
                <DashboardKpiCard
                  title={tFinancial('companyActual')}
                  money={data.forecast.companyActual}
                  grossMoney={grossWhenVatExists(
                    data.forecast.companyActual,
                    data.forecast.companyActualGross,
                  )}
                  grossLabel={tFinancial('kpis.includingVat')}
                  hint={tFinancial('companyActualDashboardHint')}
                  detail={
                    kpiBreakdown
                      ? buildCompanyActualDetail(
                          data.forecast.companyActual,
                          kpiBreakdown,
                          tFinancial('companyActual'),
                          detailCopy,
                        )
                      : undefined
                  }
                  detailCopy={triggerCopy}
                />
              ) : null}
              {data.businessCashPosition?.actualPaidNet || data.businessCashPosition?.actualPaid ? (
                <DashboardKpiCard
                  title={t('ownerHeadline.cashPaid')}
                  money={
                    data.businessCashPosition.actualPaidNet ??
                    data.businessCashPosition.actualPaid ??
                    undefined
                  }
                  grossMoney={
                    data.businessCashPosition.actualPaidNet &&
                    data.businessCashPosition.actualPaid &&
                    data.businessCashPosition.actualPaidNet.amount !==
                      data.businessCashPosition.actualPaid.amount
                      ? data.businessCashPosition.actualPaid
                      : undefined
                  }
                  grossLabel={tFinancial('kpis.includingVat')}
                  hint={t('ownerHeadline.cashPaidHint')}
                  detail={buildBusinessCashPaidDetail(
                    data.businessCashPosition,
                    t('ownerHeadline.cashPaid'),
                    detailCopy,
                  )}
                  detailCopy={triggerCopy}
                />
              ) : null}
              {(data.businessCashPosition?.outstandingPayableNet ||
                data.businessCashPosition?.outstandingPayable) &&
              !cardSet.has('collections') ? (
                <DashboardKpiCard
                  title={t('ownerHeadline.payableRemaining')}
                  money={
                    data.businessCashPosition.outstandingPayableNet ??
                    data.businessCashPosition.outstandingPayable ??
                    undefined
                  }
                  grossMoney={
                    data.businessCashPosition.outstandingPayableNet &&
                    data.businessCashPosition.outstandingPayable &&
                    data.businessCashPosition.outstandingPayableNet.amount !==
                      data.businessCashPosition.outstandingPayable.amount
                      ? data.businessCashPosition.outstandingPayable
                      : undefined
                  }
                  grossLabel={tFinancial('kpis.includingVat')}
                  hint={tFinancial('businessCashOutstandingHint')}
                  detail={buildBusinessCashOutstandingDetail(
                    data.businessCashPosition,
                    t('ownerHeadline.payableRemaining'),
                    detailCopy,
                  )}
                  detailCopy={triggerCopy}
                />
              ) : null}
              {data.forecast.companyProfit != null ? (
                <DashboardKpiCard
                  title={tFinancial('companyProfit')}
                  money={data.forecast.companyProfit}
                  hint={tFinancial('basis.profitNet')}
                  detail={
                    kpiBreakdown && data.forecast.companyActual
                      ? buildCompanyProfitDetail(
                          data.forecast.companyProfit,
                          kpiBreakdown,
                          data.forecast.companyActual,
                          tFinancial('companyProfit'),
                          detailCopy,
                        )
                      : undefined
                  }
                  detailCopy={triggerCopy}
                />
              ) : null}
              {kpiBreakdown?.actionableUnallocatedCosts &&
              !isZeroMoney(kpiBreakdown.actionableUnallocatedCosts) ? (
                <DashboardKpiCard
                  title={tFinancial('unallocatedBusinessCosts')}
                  money={kpiBreakdown.actionableUnallocatedCosts}
                  grossMoney={
                    data.forecast.unallocatedBusinessCosts &&
                    compareMoney(
                      kpiBreakdown.actionableUnallocatedCosts,
                      data.forecast.unallocatedBusinessCosts,
                    ) === 0
                      ? grossWhenVatExists(
                          kpiBreakdown.actionableUnallocatedCosts,
                          data.forecast.unallocatedBusinessCostsGross,
                        )
                      : undefined
                  }
                  grossLabel={tFinancial('kpis.includingVat')}
                  hint={tFinancial('unallocatedBusinessCostsHint')}
                  detail={buildUnallocatedBusinessCostsDetail(
                    kpiBreakdown.actionableUnallocatedCosts,
                    tFinancial('unallocatedBusinessCosts'),
                    detailCopy,
                    t('businessSummary.viewUnallocatedExpenses'),
                  )}
                  detailCopy={triggerCopy}
                />
              ) : null}
            </div>
          </section>
        );

      case 'commitments':
        if (!data.forecast) return null;
        return (
          <section key={card} className="min-w-0 max-w-full">
            <div data-pf-slot="kpi-grid" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <DashboardKpiCard
                title={tFinancial('kpis.committed')}
                money={
                  isKpiUnavailable('committed')
                    ? undefined
                    : data.forecast.totalRemainingCommitments ?? undefined
                }
                unavailable={isKpiUnavailable('committed')}
                unavailableLabel={t('missingData.kpiUnavailable')}
                unavailableHint={t('missingData.kpiUnavailableCostHint')}
                detail={
                  data.forecast.totalRemainingCommitments && !isKpiUnavailable('committed')
                    ? buildCommitmentsDetail(
                        data.forecast.totalRemainingCommitments,
                        tFinancial('kpis.committed'),
                        detailCopy,
                        [
                          {
                            href: '/procurement',
                            label: tFinancial('drillLinks.viewPurchaseOrders'),
                          },
                          {
                            href: '/subcontracts',
                            label: tFinancial('drillLinks.viewSubcontractAgreements'),
                          },
                        ],
                      )
                    : undefined
                }
                detailCopy={triggerCopy}
              />
            </div>
          </section>
        );

      case 'billing':
        if (!(data.showBilling && data.billing)) return null;
        return (
          <section key={card} className="min-w-0 max-w-full">
            <div data-pf-slot="kpi-grid" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
              <DashboardKpiCard
                title={tFinancial('kpis.billed')}
                money={addPrivateComponent(data.billing.netInvoiced, data.privateWorks?.billedNet)}
                grossMoney={grossWhenVatExists(
                  addPrivateComponent(data.billing.netInvoiced, data.privateWorks?.billedNet),
                  data.privateWorks && !isZeroMoney(data.privateWorks.billedNet)
                    ? addPrivateComponent(data.billing.invoiced, data.privateWorks.billedGross)
                    : data.billing.invoiced,
                )}
                grossLabel={tFinancial('kpis.includingVat')}
                hint={tFinancial('kpis.billedHint')}
                detail={buildBillingInvoicedDetail(
                  addPrivateComponent(data.billing.netInvoiced, data.privateWorks?.billedNet),
                  data.privateWorks && !isZeroMoney(data.privateWorks.billedNet)
                    ? addPrivateComponent(data.billing.invoiced, data.privateWorks.billedGross)
                    : data.billing.invoiced,
                  tFinancial('kpis.billed'),
                  detailCopy,
                )}
                detailCopy={triggerCopy}
                detailNotes={(() => {
                  if (!data.billingCoverage) return undefined;
                  const notes = standalonePartialNotes(data.billingCoverage, tFinancial, [
                    'foreign_currency_billing_excluded',
                  ]);
                  return notes.length > 0 ? notes : undefined;
                })()}
              />
              <DashboardKpiCard
                title={tFinancial('kpis.paid')}
                money={addPrivateComponent(data.billing.netPaid, data.privateWorks?.collectedNet)}
                grossMoney={(() => {
                  const paidNet = addPrivateComponent(
                    data.billing.netPaid,
                    data.privateWorks?.collectedNet,
                  );
                  const paidGross = addPrivateComponent(
                    data.billing.paid,
                    data.privateWorks?.collectedGross,
                  );
                  return compareMoney(paidNet, paidGross) === 0 ? undefined : paidGross;
                })()}
                grossLabel={tFinancial('kpis.includingVat')}
                hint={tFinancial('kpis.paidHint')}
                detail={buildBillingPaidDetail(
                  addPrivateComponent(data.billing.netPaid, data.privateWorks?.collectedNet),
                  addPrivateComponent(data.billing.paid, data.privateWorks?.collectedGross),
                  tFinancial('kpis.paid'),
                  detailCopy,
                )}
                detailCopy={triggerCopy}
              />
            </div>
          </section>
        );

      case 'collections': {
        const hasAr = data.showBilling && data.billing;
        const hasAp = data.apOutstanding != null;
        if (!hasAr && !hasAp) return null;
        return (
          <section key={card} className="min-w-0 max-w-full">
            <div data-pf-slot="kpi-grid" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
              {hasAr ? (
                <DashboardKpiCard
                  title={tFinancial('kpis.outstandingNet')}
                  money={addPrivateComponent(data.billing!.netOutstanding, data.privateWorks?.openNet)}
                  grossMoney={grossWhenVatExists(
                    addPrivateComponent(data.billing!.netOutstanding, data.privateWorks?.openNet),
                    data.privateWorks && !isZeroMoney(data.privateWorks.openNet)
                      ? addPrivateComponent(data.billing!.outstanding, data.privateWorks.openGross)
                      : data.billing!.outstanding,
                  )}
                  grossLabel={tFinancial('kpis.includingVat')}
                  hint={tFinancial('basis.outstandingNet')}
                  detail={buildBillingOutstandingDetail(
                    addPrivateComponent(data.billing!.netOutstanding, data.privateWorks?.openNet),
                    data.privateWorks && !isZeroMoney(data.privateWorks.openNet)
                      ? addPrivateComponent(data.billing!.outstanding, data.privateWorks.openGross)
                      : data.billing!.outstanding,
                    addPrivateComponent(data.billing!.netInvoiced, data.privateWorks?.billedNet),
                    addPrivateComponent(data.billing!.netPaid, data.privateWorks?.collectedNet),
                    tFinancial('kpis.outstandingNet'),
                    detailCopy,
                  )}
                  detailCopy={triggerCopy}
                />
              ) : null}
              {data.businessCashPosition?.outstandingPayable ? (
                <DashboardKpiCard
                  title={tFinancial('businessCashOutstanding')}
                  money={
                    data.businessCashPosition.outstandingPayableNet ??
                    data.businessCashPosition.outstandingPayable
                  }
                  grossMoney={grossWhenVatExists(
                    data.businessCashPosition.outstandingPayableNet,
                    data.businessCashPosition.outstandingPayable,
                  )}
                  grossLabel={tFinancial('kpis.includingVat')}
                  hint={tFinancial('businessCashOutstandingHint')}
                  detail={buildBusinessCashOutstandingDetail(
                    data.businessCashPosition,
                    t('ownerHeadline.payableRemaining'),
                    detailCopy,
                  )}
                  detailCopy={triggerCopy}
                />
              ) : hasAp ? (
                <DashboardKpiCard
                  title={tFinancial('apOutstanding')}
                  money={data.apOutstandingNet ?? data.apOutstanding!}
                  grossMoney={grossWhenVatExists(
                    data.apOutstandingNet ?? data.apOutstanding,
                    data.apOutstanding,
                  )}
                  grossLabel={tFinancial('kpis.includingVat')}
                  hint={tFinancial('apOutstandingHint')}
                  detail={buildApOutstandingDetail(
                    data.apOutstanding!,
                    tFinancial('apOutstanding'),
                    detailCopy,
                    t('businessSummary.viewApOutstanding'),
                  )}
                  detailCopy={triggerCopy}
                />
              ) : null}
            </div>
          </section>
        );
      }

      case 'serviceToday':
        return (
          <section key={card} className="min-w-0 max-w-full">
            <h2 className="mb-2 text-sm font-semibold">{t('cards.serviceToday.title')}</h2>
            <p className="text-sm text-[var(--pf-text-secondary)]">
              {data.preferServiceSurface
                ? t('cards.serviceToday.bodyService')
                : t('cards.serviceToday.body')}
            </p>
            <p className="mt-2">
              <Link href="/today" className={textNavLinkClassName} prefetch={false}>
                {t('attention.linkToday')}
              </Link>
            </p>
          </section>
        );

      case 'timeUtilization':
        return (
          <section key={card} className="min-w-0 max-w-full">
            <h2 className="mb-2 text-sm font-semibold">{t('cards.timeUtilization.title')}</h2>
            <p className="mb-3 text-sm text-[var(--pf-text-secondary)]">
              {t('cards.timeUtilization.body')}
            </p>
            <div data-pf-slot="kpi-grid" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              {data.activeProjectCount > 0 ? (
                <DashboardKpiCard title={t('activeProjects')} value={String(data.activeProjectCount)} />
              ) : null}
              {data.attention.pendingChangesCount +
                data.attention.unbilledApprovedCount +
                data.attention.overdueBillingCount >
              0 ? (
                <DashboardKpiCard
                  title={t('attention.title')}
                  value={String(
                    data.attention.pendingChangesCount +
                      data.attention.unbilledApprovedCount +
                      data.attention.overdueBillingCount,
                  )}
                />
              ) : null}
            </div>
            <p className="mt-2">
              <Link href="/workforce/time" className={textNavLinkClassName} prefetch={false}>
                {tNav('time')}
              </Link>
            </p>
          </section>
        );

      case 'quotePipeline':
        if (!data.showQuotes) return null;
        return (
          <section key={card} className="min-w-0 max-w-full">
            <h2 className="mb-2 text-sm font-semibold">{t('cards.quotePipeline.title')}</h2>
            <p className="mb-2 text-sm text-[var(--pf-text-secondary)]">
              {t('cards.quotePipeline.body')}
            </p>
            <Link href="/quotes" className={textNavLinkClassName} prefetch={false}>
              {tNav('quotes')}
            </Link>
          </section>
        );

      case 'firstActions':
        return (
          <section key={card} className="min-w-0 max-w-full">
            <h2 className="mb-3 text-sm font-semibold">{t('quickActions')}</h2>
            <div className="flex min-w-0 max-w-full flex-wrap gap-2">
              {data.canCreateProject ? (
                <Button asChild size="sm" variant="secondary">
                  <Link
                    href={
                      data.emptyStartKind === 'work_order'
                        ? '/work-orders/new'
                        : data.emptyStartKind === 'job'
                          ? '/jobs/new'
                          : '/projects/new'
                    }
                    prefetch={false}
                  >
                    {data.emptyStartKind === 'work_order'
                      ? tNav('newMenu.service')
                      : data.emptyStartKind === 'job'
                        ? tNav('newMenu.job')
                        : tNav('newMenu.project')}
                  </Link>
                </Button>
              ) : null}
              {data.canCreateExpense ? (
                <Button asChild size="sm" variant="secondary">
                  <Link href="/expenses/new" prefetch={false}>
                    {tNav('newMenu.expense')}
                  </Link>
                </Button>
              ) : null}
            </div>
          </section>
        );

      default:
        return null;
    }
  }

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-4">
      {showMoneyChrome ? (
        <div className="mb-0 flex min-w-0 flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[var(--pf-text-secondary)]">
            {t('businessSummary.title')}
          </h2>
          {hasCompletenessTrigger ? (
            <DashboardMissingDataTrigger
              missingItems={missingDataItemsView}
              attentionItems={attentionItemsView}
              copy={{
                missingButtonOne: t('missingData.missingButtonOne'),
                missingButtonMany: t.raw('missingData.missingButtonMany') as string,
                attentionButtonOne: t('missingData.attentionButtonOne'),
                attentionButtonMany: t.raw('missingData.attentionButtonMany') as string,
                modalTitle: t('missingData.modalTitle'),
                modalDescription: t('missingData.modalDescription'),
                sectionMissing: t('missingData.sectionMissing'),
                sectionAttention: t('missingData.sectionAttention'),
                missingItemLabel: t('missingData.missingItemLabel'),
                attentionItemLabel: t('missingData.attentionItemLabel'),
              }}
            />
          ) : null}
        </div>
      ) : null}

      {data.pendingTime && showDashboardUi(data, 'common.pendingTime') ? (
        <HomePendingTimeAlert pendingTime={data.pendingTime} canApproveTime={data.canApproveTime} />
      ) : null}
      {data.laborReconciliation && showDashboardUi(data, 'common.laborReconciliation') ? (
        <HomeLaborReconciliation laborReconciliation={data.laborReconciliation} />
      ) : null}

      {showDashboardUi(data, 'shortcuts.dashboardQuickAccess') ? (
        <DashboardQuickAccessSection shortcuts={data.quickAccessShortcuts} />
      ) : null}
      {showDashboardUi(data, 'common.attention') ? (
        <DashboardAttentionCards attention={data.attention} />
      ) : null}

      {data.dashboardCards.map((card) => renderCard(card))}

      {data.organizationSummary &&
      (cardSet.has('billing') || cardSet.has('collections') || cardSet.has('profit')) ? (
        <>
          {/* Month navigation for costsThisMonth / invoicedThisMonth KPIs */}
          <MonthNavigation
            selectedMonth={data.selectedMonth}
            currentMonth={data.currentMonth}
            workKindFilter={data.workKindFilter}
            prevLabel={t('businessSummary.prevMonth')}
            nextLabel={t('businessSummary.nextMonth')}
            chooseMonthLabel={t('businessSummary.chooseMonth')}
          />
          <section className="min-w-0 max-w-full">
            <h3 className="mb-2 text-sm font-semibold text-[var(--pf-text-secondary)]">
              {t('businessSummary.cashFlowTitle')}
            </h3>
            <div data-pf-slot="kpi-grid" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {data.showBilling && cardSet.has('collections') ? (
                <DashboardKpiCard
                  title={t('businessSummary.collectionsActual')}
                  money={data.organizationSummary.monthCash.display.collections.net}
                  grossMoney={data.organizationSummary.monthCash.display.collections.gross}
                  grossLabel={vatLabels.incVat}
                  hint={t('businessSummary.collectionsActualHint')}
                  detail={monthCashTripletDetail(
                    t('businessSummary.collectionsActual'),
                    data.organizationSummary.monthCash.display.collections,
                    t('businessSummary.collectionsActualWhat'),
                    t('businessSummary.collectionsActualFormula'),
                    vatLabels,
                    billingCollectedMonthHref(data.selectedMonth),
                    t('businessSummary.viewMonthCollections'),
                  )}
                  detailCopy={triggerCopy}
                />
              ) : null}
              <DashboardKpiCard
                title={t('businessSummary.paidActual')}
                money={data.organizationSummary.monthCash.display.paid.net}
                grossMoney={data.organizationSummary.monthCash.display.paid.gross}
                grossLabel={vatLabels.incVat}
                hint={t('businessSummary.paidActualHint')}
                detail={monthCashPaidDetail(
                  data.organizationSummary.monthCash.paidLines,
                  data.organizationSummary.monthCash.display.paid,
                  t('businessSummary.paidActual'),
                  t('businessSummary.paidActualWhat'),
                  t('businessSummary.paidActualFormula'),
                  vatLabels,
                  {
                    payroll: t('businessSummary.cashSource.payroll'),
                    expense: t('businessSummary.cashSource.expense'),
                    ap: t('businessSummary.cashSource.ap'),
                    subcontract_advance: t('businessSummary.cashSource.subcontract_advance'),
                  },
                  locale,
                  dashboardCashPaidMonthHref(data.selectedMonth),
                  t('businessSummary.viewMonthCashPaid'),
                )}
                detailCopy={triggerCopy}
              />
              <DashboardKpiCard
                title={t('businessSummary.expectedOutgoing')}
                money={data.organizationSummary.monthCash.display.expected.net}
                grossMoney={data.organizationSummary.monthCash.display.expected.gross}
                grossLabel={vatLabels.incVat}
                hint={t('businessSummary.expectedOutgoingHint')}
                detail={monthCashExpectedDetail(
                  data.organizationSummary.monthCash.expectedLines,
                  data.organizationSummary.monthCash.display.expected,
                  t('businessSummary.expectedOutgoing'),
                  t('businessSummary.expectedOutgoingWhat'),
                  t('businessSummary.expectedOutgoingFormula'),
                  {
                    unpaid: t('businessSummary.cashStatusUnpaid'),
                    partial: t('businessSummary.cashStatusPartial'),
                    open: t('businessSummary.cashStatusOpen'),
                  },
                  vatLabels,
                  {
                    payroll: t('businessSummary.cashSourceExpected.payroll'),
                    expense: t('businessSummary.cashSourceExpected.expense'),
                    ap: t('businessSummary.cashSourceExpected.ap'),
                    subcontract_advance: t('businessSummary.cashSourceExpected.subcontract_advance'),
                  },
                  locale,
                )}
                detailCopy={triggerCopy}
              />
              <DashboardKpiCard
                title={t('businessSummary.netCash')}
                money={data.organizationSummary.monthCash.display.netCash.net}
                grossMoney={data.organizationSummary.monthCash.display.netCash.gross}
                grossLabel={vatLabels.incVat}
                hint={t('businessSummary.netCashHint')}
                detail={monthCashTripletDetail(
                  t('businessSummary.netCash'),
                  data.organizationSummary.monthCash.display.netCash,
                  t('businessSummary.netCashWhat'),
                  t('businessSummary.netCashFormula'),
                  vatLabels,
                )}
                detailCopy={triggerCopy}
                colorizeResult
              />
            </div>
            <div className="mt-2 flex min-w-0 flex-wrap items-baseline gap-2 text-sm text-[var(--pf-text-secondary)]">
              <span>{t('businessSummary.forecastAfterRemaining')}</span>
              <BillingNetPrimaryDisplay
                netAmount={data.organizationSummary.monthCash.display.forecast.net}
                grossAmount={data.organizationSummary.monthCash.display.forecast.gross}
                grossLabel={vatLabels.incVat}
                netClassName="text-sm"
                colorizeResult
              />
            </div>
          </section>
          <section className="min-w-0 max-w-full">
            <h3 className="mb-2 text-sm font-semibold text-[var(--pf-text-secondary)]">
              {t('businessSummary.profitabilityTitle')}
            </h3>
            <div data-pf-slot="kpi-grid" className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
              {data.showBilling && cardSet.has('billing') ? (
                <DashboardKpiCard
                  title={t('businessSummary.invoicedThisMonth')}
                  money={data.organizationSummary.invoicedThisMonth}
                  grossMoney={data.organizationSummary.grossInvoicedThisMonth}
                  grossLabel={vatLabels.incVat}
                  hint={detailCopy.invoicedThisMonthWhat}
                  detail={buildInvoicedThisMonthDetail(
                    data.organizationSummary.invoicedThisMonth,
                    data.organizationSummary.grossInvoicedThisMonth,
                    data.selectedMonth,
                    t('businessSummary.invoicedThisMonth'),
                    detailCopy,
                    vatLabels,
                    t('businessSummary.viewMonthBillings'),
                  )}
                  detailCopy={triggerCopy}
                />
              ) : null}
              <DashboardKpiCard
                title={t('businessSummary.costsThisMonth')}
                money={data.organizationSummary.costsThisMonth}
                grossMoney={data.organizationSummary.grossCostsThisMonth}
                grossLabel={vatLabels.incVat}
                hint={detailCopy.costsThisMonthWhat}
                detail={buildCostsThisMonthDetail(
                  data.organizationSummary.costsThisMonth,
                  data.selectedMonth,
                  t('businessSummary.costsThisMonth'),
                  detailCopy,
                  data.organizationSummary.grossCostsThisMonth,
                  vatLabels,
                  t('businessSummary.viewMonthRecognizedCosts'),
                )}
                detailCopy={triggerCopy}
              />
            </div>
          </section>
        </>
      ) : null}

      <section className="flex min-w-0 flex-wrap gap-3 text-sm">
        <Link href="/cash-flow" className={textNavLinkClassName}>
          {t('ownerLinks.cashFlow')}
        </Link>
        <Link href="/reports?section=management" className={textNavLinkClassName}>
          {t('ownerLinks.management')}
        </Link>
      </section>
    </div>
  );
}

function monthCashTripletDetail(
  title: string,
  value: RevenueTriplet,
  whatIs: string,
  formula: string,
  labels: { exVat: string; vat: string; incVat: string; noVat: string },
  fullScreenHref?: string,
  fullScreenLabel?: string,
): DashboardKpiDetailContent {
  return {
    title,
    value: value.net,
    grossValue: value.gross,
    grossLabel: labels.incVat,
    whatIs,
    formula,
    fullScreenHref,
    fullScreenLabel,
    breakdown: [
      {
        label: labels.exVat,
        money: value.net,
        vat: value.vat,
        gross: value.gross,
        vatLabel: labels.vat,
        grossLabel: labels.incVat,
        noVatLabel: labels.noVat,
      },
    ],
  };
}

function cashLineAmounts(
  display: RevenueTriplet | undefined,
  cash: DashboardKpiDetailContent['value'],
  labels: { exVat: string; vat: string; incVat: string; noVat: string },
) {
  const net = display?.net ?? cash;
  const gross = display?.gross ?? cash;
  const vat = display?.vat ?? (net && gross ? subtractMoney(gross, net) : null);
  return {
    money: net,
    vat,
    gross,
    vatLabel: labels.vat,
    grossLabel: labels.incVat,
    noVatLabel: labels.noVat,
  };
}

function cashDrilldownLabel(
  source: MonthCashSource,
  parts: readonly (string | null | undefined)[],
  sourceLabels: Readonly<Record<MonthCashSource, string>>,
  locale: string,
): string {
  const visible = parts
    .map((part, index) => {
      if (source === 'payroll' && index === 1 && part) {
        return formatPayrollPeriodDocument(part, locale);
      }
      return cashLineDisplayText(part);
    })
    .filter(Boolean);
  if (visible.length === 0) return sourceLabels[source];
  return visible.join(' · ');
}

function monthCashPaidDetail(
  lines: readonly MonthCashPaidLine[],
  total: RevenueTriplet,
  title: string,
  whatIs: string,
  formula: string,
  labels: { exVat: string; vat: string; incVat: string; noVat: string },
  sourceLabels: Readonly<Record<MonthCashSource, string>>,
  locale: string,
  fullScreenHref?: string,
  fullScreenLabel?: string,
): DashboardKpiDetailContent {
  const ordered = [...lines].sort((left, right) => {
    if (left.source === right.source) return 0;
    if (left.source === 'payroll') return -1;
    if (right.source === 'payroll') return 1;
    return 0;
  });
  return {
    title,
    value: total.net,
    grossValue: total.gross,
    grossLabel: labels.incVat,
    whatIs,
    formula,
    breakdown: ordered.map((line) => ({
      label: cashDrilldownLabel(
        line.source,
        [line.party, line.document, line.paymentDate, line.reference],
        sourceLabels,
        locale,
      ),
      ...cashLineAmounts(line.display, line.amount, labels),
    })),
    fullScreenHref,
    fullScreenLabel,
  };
}

function monthCashExpectedDetail(
  lines: readonly MonthCashExpectedLine[],
  total: RevenueTriplet,
  title: string,
  whatIs: string,
  formula: string,
  statusLabels: Readonly<Record<string, string>>,
  labels: { exVat: string; vat: string; incVat: string; noVat: string },
  sourceLabels: Readonly<Record<MonthCashSource, string>>,
  locale: string,
): DashboardKpiDetailContent {
  const ordered = [...lines].sort((left, right) => {
    if (left.source === right.source) return 0;
    if (left.source === 'payroll') return -1;
    if (right.source === 'payroll') return 1;
    return 0;
  });
  return {
    title,
    value: total.net,
    grossValue: total.gross,
    grossLabel: labels.incVat,
    whatIs,
    formula,
    breakdown: ordered.map((line) => ({
      label: cashDrilldownLabel(
        line.source,
        [line.party, line.document, line.dueDate, line.paymentTerms, statusLabels[line.status] ?? line.status],
        sourceLabels,
        locale,
      ),
      ...cashLineAmounts(line.display, line.remaining, labels),
    })),
  };
}

/** Month navigator: ← Sep 2026 → links that change the `?month=YYYY-MM` query param. */
function MonthNavigation({
  selectedMonth,
  currentMonth,
  workKindFilter,
  prevLabel,
  nextLabel,
  chooseMonthLabel,
}: {
  selectedMonth: string;
  currentMonth: string;
  workKindFilter: string | null;
  prevLabel: string;
  nextLabel: string;
  chooseMonthLabel: string;
}) {
  const parts = selectedMonth.split('-');
  const year = parseInt(parts[0] ?? '2024', 10);
  const month = parseInt(parts[1] ?? '1', 10); // 1-indexed

  const prevDate = new Date(year, month - 2, 1);
  const nextDate = new Date(year, month, 1);
  const prevMonthStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}`;
  const nextMonthStr = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}`;

  const isCurrentOrFuture = selectedMonth >= currentMonth;

  const buildUrl = (m: string) => {
    const params = new URLSearchParams();
    params.set('month', m);
    if (workKindFilter && workKindFilter !== 'all') {
      params.set('workKind', workKindFilter);
    }
    return `/?${params.toString()}`;
  };

  return (
    <div className="flex min-w-0 items-center gap-2" dir="ltr">
      <Link
        href={buildUrl(prevMonthStr)}
        className={cn(textNavLinkClassName, 'flex items-center rounded p-1')}
        prefetch={false}
        scroll={false}
        aria-label={prevLabel}
      >
        <ChevronLeft className="size-4" aria-hidden />
      </Link>
      <MonthCashMonthPicker
        selectedMonth={selectedMonth}
        currentMonth={currentMonth}
        workKindFilter={workKindFilter}
        label={chooseMonthLabel}
      />
      {!isCurrentOrFuture ? (
        <Link
          href={buildUrl(nextMonthStr)}
          className={cn(textNavLinkClassName, 'flex items-center rounded p-1')}
          prefetch={false}
          scroll={false}
          aria-label={nextLabel}
        >
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      ) : (
        <span
          className="flex items-center rounded p-1 text-[var(--pf-text-muted)] opacity-40"
          aria-hidden
        >
          <ChevronRight className="size-4" />
        </span>
      )}
    </div>
  );
}
