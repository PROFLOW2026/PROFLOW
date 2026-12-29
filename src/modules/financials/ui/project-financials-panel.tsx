import { getTranslations } from 'next-intl/server';
import { MainAppSection } from '@/components/patterns/main-app';
import { CoverageDisclosure } from '@/components/patterns/coverage-disclosure';
import { MoneyText } from '@/components/patterns/money-text';
import { BillingNetPrimaryDisplay } from '@/components/patterns/billing-net-primary-display';
import { pressableClassName } from '@/components/ui/pressable';
import { Separator } from '@/components/ui/separator';
import { cn } from '@/shared/ui/cn';
import { withOrgContext } from '@/shared/auth/session';
import { isZeroMoney, negateMoney, subtractMoney } from '@/shared/money';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { getProjectCashFlowOutlook } from '../application/get-project-cash-flow';
import { loadCachedProjectFinancials } from '../application/load-cached-project-financials';
import { CashFlowView } from './cash-flow-view';
import { mapCoverageToSources, standalonePartialNotes } from './map-coverage-sources';
import { ProjectOwnerActualExperience } from './project-owner-actual-experience';
import { AllocatedGeneralOfWhichNote } from './project-actual-breakdown-view';
import { ProjectFinancialsKpiPanel } from './project-financials-kpi-panel';
import { ExpectedRemainingCostForm } from './expected-remaining-cost-form';
import { BillingPlanStatusStrip } from '@/modules/billing-plan/ui/billing-plan-status-strip';
import { ProjectVendorActualPanel } from './project-vendor-actual-panel';
import { ProjectApPaymentStatusPanel } from './project-ap-payment-status-panel';
import { resolveDisplayedForecastFinalCost } from './resolve-displayed-forecast-cost';
import { ProjectFinancialsWorkspaceExtras } from '@/app/[locale]/(app)/projects/[projectId]/project-financials-workspace-extras';
import { ProjectYearSlicesSection } from './project-year-slices-section';
import {
  canUseBusinessProfitabilityAllocationMode,
  resolveBusinessProfitabilityAllocationMode,
} from '../application/business-profitability-allocation-mode-preference';
import { BusinessProfitabilityAllocationModeNotice } from './business-profitability-allocation-mode-notice';
import { BusinessProfitabilityAllocationToggle } from './business-profitability-allocation-toggle';

export interface ProjectFinancialsPanelProps {
  readonly projectId: string;
}

/**
 * Embeddable server component for a project workspace Financials tab (doc 45 §5).
 * Primary truth metrics stay above the fold with drill-downs; coverage sits in disclosure.
 */
export async function ProjectFinancialsPanel({ projectId }: ProjectFinancialsPanelProps) {
  const [t, tDashboard] = await Promise.all([
    getTranslations('financial'),
    getTranslations('dashboard'),
  ]);

  const [financials, extras] = await Promise.all([
    loadCachedProjectFinancials(projectId),
    withOrgContext(async (context) => {
      const cashFlowResult = await getProjectCashFlowOutlook(context, projectId);
      const canAllocate = canUseBusinessProfitabilityAllocationMode(context);
      const allocationMode = canAllocate
        ? await resolveBusinessProfitabilityAllocationMode(context)
        : null;
      const { storedAllocationModeWasRetired } = await import(
        '../application/business-profitability-allocation-mode-preference'
      );
      const retiredStoredMode = canAllocate
        ? await storedAllocationModeWasRetired(context)
        : false;
      return {
        cashFlow: cashFlowResult,
        canReadProfit: hasPermission(context, PERMISSIONS.PROJECT_PROFIT_READ),
        canReadBilling: hasPermission(context, PERMISSIONS.BILLING_READ),
        canReadCommercial: hasPermission(context, PERMISSIONS.CONTRACTS_READ),
        canUpdateProject: hasPermission(context, PERMISSIONS.PROJECTS_UPDATE),
        canReadAp: hasPermission(context, PERMISSIONS.AP_READ),
        canAllocate,
        allocationMode,
        retiredStoredMode,
      };
    }),
  ]);
  const {
    cashFlow,
    canReadProfit,
    canReadBilling,
    canReadCommercial,
    canUpdateProject,
    canReadAp,
    canAllocate,
    allocationMode,
    retiredStoredMode,
  } = extras;
  const displayedForecastFinalCost = resolveDisplayedForecastFinalCost(
    financials.projectProfitabilityMode,
    financials.cost,
  );

  const coverageSources = mapCoverageToSources(financials.coverage, t);
  const hasCostPartials = (financials.coverage.partials?.length ?? 0) > 0;
  const billingNotes = standalonePartialNotes(financials.coverage, t, [
    'foreign_currency_billing_excluded',
  ]);
  const laborMissingPartial = financials.coverage.partials?.find(
    (partial) => partial.reason === 'workforce_entries_missing_cost',
  );
  // Unresolved null-cost approved hours must never render as factual ₪0 Actual.
  const laborActualUnresolved = Boolean(
    laborMissingPartial &&
      (laborMissingPartial.count ?? 0) > 0 &&
      isZeroMoney(financials.cost.laborActual),
  );

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-4">
      {canAllocate && allocationMode ? (
        <div className="flex min-w-0 flex-col gap-1">
          <BusinessProfitabilityAllocationToggle activeMode={allocationMode} />
          <BusinessProfitabilityAllocationModeNotice
            mode={allocationMode}
            retiredStoredMode={retiredStoredMode}
          />
        </div>
      ) : null}
      <ProjectFinancialsWorkspaceExtras projectId={projectId} />
      <ProjectYearSlicesSection projectId={projectId} />
      <MainAppSection title={t('panelTitle')} description={t('profitVsCash')}>
        {canReadBilling ? <BillingPlanStatusStrip projectId={projectId} /> : null}
      </MainAppSection>

      <ProjectOwnerActualExperience projectId={projectId} variant="financials" />

      {canReadBilling ? (
        <MainAppSection title={t('ownerStory.billingCollectionTitle')}>
          <div className="flex flex-col gap-2 text-sm">
            {financials.commercial ? (
              <div className="flex justify-between gap-2">
                <span className="text-[var(--pf-text-secondary)]">{t('ownerStory.currentContract')}</span>
                <MoneyText value={financials.commercial.currentContractValue} />
              </div>
            ) : null}
            <div className="flex justify-between gap-2">
              <span className="text-[var(--pf-text-secondary)]">{t('ownerStory.billed')}</span>
              <BillingNetPrimaryDisplay
                netAmount={financials.billing.netInvoiced}
                grossAmount={financials.billing.invoiced}
                netLabel={t('basis.billingNet')}
                grossLabel={t('kpis.includingVat')}
                className="items-end text-end"
              />
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--pf-text-secondary)]">{t('ownerStory.billedVat')}</span>
              <MoneyText
                value={subtractMoney(financials.billing.invoiced, financials.billing.netInvoiced)}
              />
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-[var(--pf-text-secondary)]">{t('ownerStory.collected')}</span>
              <BillingNetPrimaryDisplay
                netAmount={financials.billing.netPaid}
                grossAmount={financials.billing.paid}
                grossLabel={t('kpis.includingVat')}
                className="items-end text-end"
              />
            </div>
            {financials.privateWorks ? (
              <>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--pf-text-secondary)]">{t('privateWorks.agreed')}</span>
                  <MoneyText value={financials.privateWorks.agreedNet} />
                </div>
                {financials.privateWorks.internalValueNet ? (
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--pf-text-secondary)]">{t('privateWorks.internalValue')}</span>
                    <MoneyText value={financials.privateWorks.internalValueNet} />
                  </div>
                ) : (
                  <p className="text-sm text-[var(--pf-text-secondary)]">{t('privateWorks.mainPriceUnknown')}</p>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--pf-text-secondary)]">{t('privateWorks.privateBilled')}</span>
                  <MoneyText value={financials.privateWorks.netInvoiced} />
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--pf-text-secondary)]">{t('privateWorks.privateCollected')}</span>
                  <MoneyText value={financials.privateWorks.netPaid} />
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--pf-text-secondary)]">{t('privateWorks.totalCollected')}</span>
                  <MoneyText value={financials.privateWorks.totalNetPaid} />
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--pf-text-secondary)]">{t('privateWorks.totalBilled')}</span>
                  <MoneyText value={financials.privateWorks.totalNetInvoiced} />
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[var(--pf-text-secondary)]">{t('privateWorks.totalOpen')}</span>
                  <MoneyText value={financials.privateWorks.totalNetOutstanding} />
                </div>
              </>
            ) : null}
            <div className="flex justify-between gap-2">
              <span className="text-[var(--pf-text-secondary)]">{t('kpis.outstandingNet')}</span>
              <BillingNetPrimaryDisplay
                netAmount={financials.billing.netOutstanding}
                grossAmount={financials.billing.outstanding}
                grossLabel={t('kpis.includingVat')}
                className="items-end text-end"
              />
            </div>
            {financials.remainingCollect ? (
              <div className="flex justify-between gap-2">
                <span className="text-[var(--pf-text-secondary)]">{t('ownerStory.remainingFromProject')}</span>
                <BillingNetPrimaryDisplay
                  netAmount={financials.remainingCollect.net}
                  grossAmount={financials.remainingCollect.gross}
                  grossLabel={t('kpis.includingVat')}
                  className="items-end text-end"
                />
              </div>
            ) : null}
          </div>
        </MainAppSection>
      ) : null}

      {canReadCommercial && (financials.perContract?.length ?? 0) > 1 ? (
        <MainAppSection title={t('perContract.title')} description={t('perContract.hint')}>
          <div className="flex flex-col gap-3">
            {financials.perContract!.map((slice) => (
              <div
                key={slice.contractId}
                className="flex min-w-0 flex-col gap-1 rounded-md border border-[var(--pf-border-default)] p-3 text-start sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-medium">
                    {slice.name ?? slice.contractType}
                    {slice.isPrimary ? ` · ${t('perContract.primary')}` : null}
                  </p>
                  {slice.skippedForeignCurrency ? (
                    <p className="text-xs text-[var(--pf-text-muted)]">{t('perContract.skippedFx')}</p>
                  ) : null}
                </div>
                <div className="flex min-w-0 flex-col gap-0.5 text-sm sm:text-end">
                  <span className="text-[var(--pf-text-secondary)]">
                    {t('perContract.original')}: <MoneyText value={slice.position.originalContractValue} />
                  </span>
                  <span>
                    {t('perContract.current')}: <MoneyText value={slice.position.currentContractValue} />
                  </span>
                </div>
              </div>
            ))}
            <p className="text-xs text-[var(--pf-text-muted)]">{t('perContract.costProfitHint')}</p>
          </div>
        </MainAppSection>
      ) : null}

      {canReadBilling && cashFlow ? (
        <CashFlowView
          cashFlow={cashFlow}
          copy={{
            title: t('cashFlow.title'),
            actualTitle: t('cashFlow.actualTitle'),
            actualHint: t('cashFlow.actualHint'),
            forecastTitle: t('cashFlow.forecastTitle'),
            forecastHint: t('cashFlow.forecastHint'),
            outgoingTitle: t('cashFlow.outgoingTitle'),
            outgoingDisclosure: t('cashFlow.outgoingDisclosure'),
            outgoingAvailableHint: t('cashFlow.outgoingAvailableHint'),
            undatedNote: t('cashFlow.undatedNote'),
            bucketLabel: (key) => t(`cashFlow.buckets.${key}`),
            paymentCount: (count) => t('cashFlow.paymentCount', { count }),
            billCount: (count) => t('cashFlow.billCount', { count }),
          }}
        />
      ) : null}

      <ProjectFinancialsKpiPanel
        projectId={projectId}
        financials={financials}
        canReadProfit={canReadProfit}
        canReadBilling={canReadBilling}
        canReadCommercial={canReadCommercial}
        canReadAp={canReadAp}
        t={t}
      />

      <MainAppSection className="gap-0 p-0 sm:p-0">
        <details className="min-w-0 p-3 sm:p-4">
        <summary
          className={cn(
            pressableClassName,
            'inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-[var(--pf-text-brand)] active:scale-100 active:opacity-80',
          )}
        >
          {t('ownerStory.advancedTitle')}
        </summary>
        <div className="mt-4 flex flex-col gap-4 text-sm">
          <ProjectVendorActualPanel projectId={projectId} />
          {canReadAp ? (
            <ProjectApPaymentStatusPanel projectId={projectId} />
          ) : null}
          {canReadCommercial && financials.commercial ? (
            <section className="flex flex-col gap-3">
              {financials.commercial.displayOriginalContractValue ? (
                <MetricRow
                  label={t('displayOriginalContractValue')}
                  value={financials.commercial.displayOriginalContractValue}
                  muted
                />
              ) : null}
              {financials.commercial.openingReductionValue ? (
                <MetricRow
                  label={t('openingReductionValue')}
                  value={financials.commercial.openingReductionValue}
                  muted
                />
              ) : null}
              <MetricRow
                label={
                  financials.commercial.displayOriginalContractValue
                    ? t('managedOpeningContractValue')
                    : t('originalContractValue')
                }
                value={financials.commercial.originalContractValue}
              />
              <MetricRow
                label={t('approvedAdditions')}
                value={financials.commercial.approvedAdditions}
              />
              <MetricRow
                label={t('approvedReductions')}
                value={negateMoney(financials.commercial.approvedReductions)}
              />
              <Separator />
              <MetricRow
                label={t('currentContractValue')}
                value={financials.commercial.currentContractValue}
                emphasis
              />
              <MetricRow
                label={t('pendingChanges')}
                value={financials.commercial.pendingChanges}
                muted
              />
            </section>
          ) : null}

          <section className="flex flex-col gap-3">
            <p className="text-xs text-[var(--pf-text-secondary)]">
              {financials.coverage.basis === 'fully_loaded'
                ? t('basis.fullyLoaded')
                : t('basis.directOnly')}
            </p>
            <MetricRow
              label={t('costFamilies.direct_project')}
              value={financials.cost.byFamily.directProject}
              nature={t('metricNature.actual')}
            />
            <MetricRow
              label={t('laborActual')}
              value={financials.cost.laborActual}
              nature={t('metricNature.actual')}
              unavailable={laborActualUnresolved}
              unavailableLabel={tDashboard('missingData.kpiUnavailable')}
              unavailableHint={
                laborMissingPartial
                  ? t('coverage.partials.workforceEntriesMissingCost', {
                      count: laborMissingPartial.count ?? 0,
                    })
                  : undefined
              }
            />
            <MetricRow
              label={t('vendorActual')}
              value={financials.cost.vendorActual}
              nature={t('metricNature.actual')}
            />
            <MetricRow
              label={t('overheadActual')}
              value={financials.cost.overheadActual}
              nature={t('metricNature.actual')}
            />
            <MetricRow
              label={t('costFamilies.shared')}
              value={financials.cost.byFamily.shared}
              nature={t('metricNature.actual')}
            />
            <MetricRow
              label={t('costFamilies.asset_capital')}
              value={financials.cost.byFamily.assetCapital}
              nature={t('metricNature.actual')}
            />
            <p className="text-xs text-[var(--pf-text-muted)]">{t('costFamilies.asset_capitalHint')}</p>
            <Separator />
            <MetricRow
              label={t('actualCostToDate')}
              value={financials.cost.actualCostToDate}
              nature={t('metricNature.actual')}
              emphasis
            />
            {financials.cost.allocatedGeneralBusinessCost &&
            Number(financials.cost.allocatedGeneralBusinessCost.amount) > 0 ? (
              <AllocatedGeneralOfWhichNote
                ofWhich={t('ofWhich')}
                label={t('generalBusinessCostsAllocatedToProject')}
                amount={financials.cost.allocatedGeneralBusinessCost}
              />
            ) : null}
            <MetricRow
              label={t('estimatedFinalCost')}
              value={displayedForecastFinalCost}
              nature={t('metricNature.forecast')}
            />
            <p className="text-xs text-[var(--pf-text-muted)]">{t('estimatedFinalCostHint')}</p>
            <MetricRow
              label={t('committedOpen')}
              value={financials.cost.committedOpen}
              nature={t('metricNature.committed')}
            />
            <p className="text-xs text-[var(--pf-text-muted)]">{t('committedVsActual')}</p>
            <MetricRow
              label={t('kpis.expectedRemaining')}
              value={financials.cost.expectedRemainingCost}
              nature={t('metricNature.forecast')}
            />
            <p className="text-xs text-[var(--pf-text-muted)]">{t('kpis.expectedRemainingHint')}</p>
            {canUpdateProject ? (
              <ExpectedRemainingCostForm
                projectId={projectId}
                currency={financials.currency}
                initialAmount={financials.cost.expectedRemainingCost.amount}
              />
            ) : null}
            <MetricRow
              label={t('openApPayable')}
              value={financials.cost.openApPayable}
              nature={t('metricNature.forecast')}
            />
            <p className="text-xs text-[var(--pf-text-muted)]">{t('openApPayableHint')}</p>
          </section>

          {billingNotes.map((note) => (
            <p key={note} className="text-xs text-[var(--pf-text-secondary)]">
              {note}
            </p>
          ))}

          {hasCostPartials || coverageSources.length > 0 ? (
            <CoverageDisclosure sources={coverageSources} />
          ) : null}
        </div>
        </details>
      </MainAppSection>
    </div>
  );
}

export { ProjectFinancialsSnapshot } from './project-financials-snapshot';

function MetricRow({
  label,
  value,
  emphasis = false,
  muted = false,
  nature,
  unavailable = false,
  unavailableLabel,
  unavailableHint,
}: {
  label: string;
  value: { amount: string; currency: string };
  emphasis?: boolean;
  muted?: boolean;
  nature?: string;
  unavailable?: boolean;
  unavailableLabel?: string;
  unavailableHint?: string;
}) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3">
      <span
        className={
          muted
            ? 'min-w-0 flex-1 break-words text-[var(--pf-text-muted)]'
            : emphasis
              ? 'min-w-0 flex-1 break-words font-medium'
              : 'min-w-0 flex-1 break-words text-[var(--pf-text-secondary)]'
        }
      >
        {label}
        {nature ? (
          <span className="ms-1 text-xs text-[var(--pf-text-muted)]">· {nature}</span>
        ) : null}
        {unavailable && unavailableHint ? (
          <span className="mt-1 block text-xs text-[var(--pf-status-warning-fg)]">
            {unavailableHint}
          </span>
        ) : null}
      </span>
      {unavailable ? (
        <span className="shrink-0 font-medium text-[var(--pf-status-warning-fg)]">
          {unavailableLabel ?? '—'}
        </span>
      ) : (
        <MoneyText
          value={value}
          className={emphasis ? 'shrink-0 font-semibold' : 'shrink-0'}
        />
      )}
    </div>
  );
}

export type { ProjectFinancials } from '@/modules/financials/domain/types';
