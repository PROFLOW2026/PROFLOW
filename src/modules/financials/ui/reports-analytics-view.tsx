import { getTranslations } from 'next-intl/server';
import {
  MainAppSection,
  MainAppSummaryGrid,
  MainAppTableShell,
} from '@/components/patterns/main-app';
import { MoneyText } from '@/components/patterns/money-text';
import { ResponsiveTable } from '@/components/patterns/responsive-table';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ReceivablesAgingPanel } from '@/modules/billing/ui/receivables-aging-panel';
import { Link } from '@/shared/i18n/navigation';
import type { OrganizationReportsAnalytics } from '../application/get-organization-reports-analytics';
import { summarizeOrgPrivateWorks } from '../domain/dashboard-contract-summary';
import { formatPercentDisplay } from '@/shared/number/display';
import type { ReportsSection } from '../domain/reports-section';
import type { CountReportMetric, MoneyReportMetric, ReportMetricKind } from '../domain/report-metric';
import type { DataConfidenceLevel, DataConfidenceReason } from '../domain/data-confidence';
import { CashFlowView } from './cash-flow-view';
import { ManagementAnalyticsView } from './management-analytics-view';
import { CountReportMetricTile, MoneyReportMetricTile } from './report-metric-tile';
import { DataConfidenceBadge } from './data-confidence-badge';
import { pressableCardLinkClassName, textNavLinkClassName } from '@/components/ui/pressable';
import { cn } from '@/shared/ui/cn';
import { PrivateValueNote, PrivateWorksSummaryLines } from './private-value-note';
import { BusinessProfitabilityAllocationToggle } from './business-profitability-allocation-toggle';
import type { BusinessProfitabilityAllocationMode } from '../domain/business-profitability-allocation-mode';

function natureKey(kind: ReportMetricKind | 'operational'): string {
  if (kind === 'commercial') return 'commercial';
  if (kind === 'estimate') return 'estimate';
  if (kind === 'operational') return 'operational';
  return kind;
}

export async function ReportsAnalyticsView({
  analytics,
  focusSection = null,
  allocationMode = 'direct_only',
}: {
  readonly analytics: OrganizationReportsAnalytics;
  readonly focusSection?: ReportsSection | null;
  readonly allocationMode?: BusinessProfitabilityAllocationMode;
}) {
  const t = await getTranslations('dashboard.reports');
  const tDashboard = await getTranslations('dashboard');
  const tFinancial = await getTranslations('financial');
  const tCommon = await getTranslations('common');
  const privateWorks = summarizeOrgPrivateWorks({
    currency: analytics.currency,
    contractTotal: analytics.commercial?.current.value ?? null,
    contractUnbilled: analytics.management.unbilledBacklog,
    rows: analytics.rollup.eligibleRows,
  });
  const { rollup, cashFlow } = analytics;

  const sectionAnchorClass = (id: ReportsSection) =>
    cn(
      'scroll-mt-4',
      focusSection === id && 'rounded-lg p-1 ring-1 ring-[var(--pf-border-strong)]',
    );

  const moneyCopy = (
    metric: MoneyReportMetric,
    label: string,
    basisKey?: 'netExVat' | 'billingCash' | 'billingNet' | 'profitNet' | 'outstandingCash',
  ) => ({
    label,
    natureLabel: t(`natures.${natureKey(metric.kind)}` as 'natures.actual'),
    inclusionLabels: metric.inclusions.map((key) =>
      t(`inclusions.${key}` as 'inclusions.primaryContractsBaseCurrency'),
    ),
    exclusionLabels: metric.exclusions.map((key) =>
      t(`exclusions.${key}` as 'exclusions.foreignCurrencyProjects'),
    ),
    basisLabel: basisKey ? tFinancial(`basis.${basisKey}`) : undefined,
  });

  const countCopy = (metric: CountReportMetric, label: string) => ({
    label,
    natureLabel: t(`natures.${natureKey(metric.kind)}` as 'natures.operational'),
    inclusionLabels: metric.inclusions.map((key) =>
      t(`inclusions.${key}` as 'inclusions.plannedMilestones'),
    ),
    exclusionLabels: metric.exclusions.map((key) =>
      t(`exclusions.${key}` as 'exclusions.notifications'),
    ),
  });

  const advancedFocusSections: ReportsSection[] = [
    'commercial',
    'cash',
    'cost',
    'profitability',
    'management',
  ];
  const advancedOpen =
    focusSection != null && advancedFocusSections.includes(focusSection);

  return (
    <div className="flex min-w-0 w-full max-w-full flex-col gap-3 text-start">
      {rollup.canReadProfit ? (
        <BusinessProfitabilityAllocationToggle activeMode={allocationMode} />
      ) : null}
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <ul className="flex min-w-0 flex-1 flex-col gap-1 text-xs text-[var(--pf-text-secondary)]">
          {analytics.disclosures.map((key) => (
            <li key={key} className="break-words">
              {t(`disclosures.${key}` as 'disclosures.baseCurrencyOnly')}
            </li>
          ))}
          {rollup.excludedForeignCurrencyCount > 0 ? (
            <li className="break-words">
              {t('excludedForeign', { count: rollup.excludedForeignCurrencyCount })}
            </li>
          ) : null}
          {rollup.truncatedActiveProjectCount > 0 ? (
            <li className="break-words">
              {t('truncatedRollup', { count: rollup.truncatedActiveProjectCount })}
            </li>
          ) : null}
          <li className="break-words">{t('sections.lifetimeRollupNote')}</li>
        </ul>
        <DataConfidenceBadge
          level={rollup.dataConfidence.level as DataConfidenceLevel}
          label={tFinancial(`confidence.levels.${rollup.dataConfidence.level}`)}
          title={
            rollup.dataConfidence.reasons.length === 0
              ? tFinancial('confidence.highHint')
              : rollup.dataConfidence.reasons
                  .map((reason) =>
                    tFinancial(`confidence.reasons.${reason as DataConfidenceReason}`),
                  )
                  .join(' · ')
          }
        />
      </div>

      <details
        id="reports-advanced-analysis"
        open={advancedOpen || undefined}
        className="rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)]"
      >
        <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold">
          {t('advancedAnalysis')}
        </summary>
        <div className="flex min-w-0 flex-col gap-3 border-t border-[var(--pf-border-default)] px-4 py-4">

      {analytics.commercial ? (
        <div id="reports-commercial" className={sectionAnchorClass('commercial')}>
          <MainAppSection
            title={t('sections.commercial')}
            description={t('sections.commercialHint')}
          >
          <MainAppSummaryGrid className="min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <MoneyReportMetricTile
              metric={analytics.commercial.original}
              copy={moneyCopy(analytics.commercial.original, tFinancial('originalContractValue'), 'netExVat')}
            />
            <MoneyReportMetricTile
              metric={analytics.commercial.approvedAdditions}
              copy={moneyCopy(analytics.commercial.approvedAdditions, tFinancial('approvedAdditions'), 'netExVat')}
            />
            <MoneyReportMetricTile
              metric={analytics.commercial.approvedReductions}
              copy={moneyCopy(
                analytics.commercial.approvedReductions,
                tFinancial('approvedReductions'),
                'netExVat',
              )}
            />
            <MoneyReportMetricTile
              metric={analytics.commercial.current}
              copy={moneyCopy(analytics.commercial.current, tFinancial('currentContractValue'), 'netExVat')}
            />
            <MoneyReportMetricTile
              metric={analytics.commercial.pending}
              copy={moneyCopy(analytics.commercial.pending, tFinancial('pendingChanges'))}
            />
          </MainAppSummaryGrid>
          {privateWorks ? (
            <PrivateWorksSummaryLines
              summary={privateWorks}
              labels={{
                privateWorks: tDashboard('contractSummary.privateWorks'),
                projectValue: tDashboard('contractSummary.projectValue'),
                privateUnbilled: tDashboard('contractSummary.privateUnbilled'),
                totalUnbilled: tDashboard('contractSummary.totalUnbilled'),
                privateBilled: tDashboard('contractSummary.privateBilled'),
                privateCollected: tDashboard('contractSummary.privateCollected'),
                privateOpen: tDashboard('contractSummary.privateOpen'),
              }}
            />
          ) : null}
          </MainAppSection>
        </div>
      ) : null}

      {analytics.cash || analytics.showArAging || cashFlow ? (
        <div id="reports-cash" className={sectionAnchorClass('cash')}>
          <MainAppSection title={t('sections.cash')} description={t('sections.cashHint')}>
          <div className="flex min-w-0 flex-col gap-3">
          {analytics.cash ? (
            <MainAppSummaryGrid className="min-w-0 grid-cols-1 gap-3 sm:grid-cols-3">
              <MoneyReportMetricTile
                metric={analytics.cash.invoiced}
                copy={{
                  ...moneyCopy(analytics.cash.invoiced, tFinancial('kpis.netBilled'), 'billingNet'),
                  secondaryMoney: analytics.cash.invoicedGross.value,
                  secondaryLabel: tFinancial('kpis.includingVat'),
                }}
              />
              <MoneyReportMetricTile
                metric={analytics.cash.paid}
                copy={{
                  ...moneyCopy(analytics.cash.paid, tFinancial('paid'), 'billingCash'),
                  secondaryMoney: analytics.cash.paidGross.value,
                  secondaryLabel: tFinancial('kpis.includingVat'),
                }}
              />
              <MoneyReportMetricTile
                metric={analytics.cash.outstanding}
                copy={{
                  ...moneyCopy(analytics.cash.outstanding, tFinancial('outstanding'), 'outstandingCash'),
                  secondaryMoney: analytics.cash.outstandingGross.value,
                  secondaryLabel: tFinancial('kpis.includingVat'),
                }}
              />
            </MainAppSummaryGrid>
          ) : null}
          {analytics.showArAging && analytics.arAging ? (
            <div className="min-w-0 max-w-full">
              <ReceivablesAgingPanel aging={analytics.arAging} />
            </div>
          ) : null}
          {cashFlow ? (
            <div className="min-w-0 max-w-full">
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
            </div>
          ) : null}
          </div>
          </MainAppSection>
        </div>
      ) : null}

      {analytics.cost ? (
        <div id="reports-cost" className={sectionAnchorClass('cost')}>
          <MainAppSection title={t('sections.cost')} description={t('sections.costHint')}>
          <div className="flex min-w-0 flex-col gap-3">
          <MainAppSummaryGrid className="min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {analytics.cost.actual ? (
              <MoneyReportMetricTile
                metric={analytics.cost.actual}
                copy={moneyCopy(analytics.cost.actual, tFinancial('actualCostToDate'), 'netExVat')}
              />
            ) : null}
            {analytics.cost.labor ? (
              <MoneyReportMetricTile
                metric={analytics.cost.labor}
                copy={moneyCopy(analytics.cost.labor, tFinancial('laborActual'))}
              />
            ) : null}
            {analytics.cost.vendors ? (
              <MoneyReportMetricTile
                metric={analytics.cost.vendors}
                copy={moneyCopy(
                  analytics.cost.vendors,
                  tFinancial('vendorsRecognized'),
                )}
              />
            ) : null}
            {analytics.cost.overhead ? (
              <MoneyReportMetricTile
                metric={analytics.cost.overhead}
                copy={moneyCopy(analytics.cost.overhead, tFinancial('kpis.allocatedOverhead'))}
              />
            ) : null}
            {analytics.cost.committed ? (
              <MoneyReportMetricTile
                metric={analytics.cost.committed}
                copy={moneyCopy(analytics.cost.committed, tFinancial('committedOpen'))}
              />
            ) : null}
            {analytics.cost.expectedRemaining ? (
              <MoneyReportMetricTile
                metric={analytics.cost.expectedRemaining}
                copy={moneyCopy(
                  analytics.cost.expectedRemaining,
                  tFinancial('kpis.expectedRemaining'),
                )}
              />
            ) : null}
            {analytics.cost.openAp ? (
              <MoneyReportMetricTile
                metric={analytics.cost.openAp}
                copy={moneyCopy(analytics.cost.openAp, tFinancial('openApPayable'))}
              />
            ) : null}
            {analytics.cost.estimatedFinal ? (
              <MoneyReportMetricTile
                metric={analytics.cost.estimatedFinal}
                copy={moneyCopy(analytics.cost.estimatedFinal, tFinancial('estimatedFinalCost'))}
              />
            ) : null}
            {analytics.companyActual ? (
              <MoneyReportMetricTile
                metric={analytics.companyActual}
                copy={moneyCopy(analytics.companyActual, tFinancial('companyActual'))}
              />
            ) : null}
            {analytics.cost.unallocatedBusinessCosts ? (
              <MoneyReportMetricTile
                metric={analytics.cost.unallocatedBusinessCosts}
                copy={moneyCopy(
                  analytics.cost.unallocatedBusinessCosts,
                  tFinancial('unallocatedBusinessCosts'),
                )}
              />
            ) : null}
          </MainAppSummaryGrid>
          <p className="text-xs text-[var(--pf-text-secondary)]">{tFinancial('committedVsActual')}</p>
          <p className="text-xs text-[var(--pf-text-secondary)]">
            {tFinancial('orgCostReconciliationHint')}
          </p>
          <p className="text-xs text-[var(--pf-text-secondary)]">
            {tFinancial('allocatedGeneralInProjectActualHint')}
          </p>
          </div>
          </MainAppSection>
        </div>
      ) : null}

      {analytics.profitability ? (
        <div id="reports-profitability" className={sectionAnchorClass('profitability')}>
          <MainAppSection
            title={t('sections.profitability')}
            description={t('sections.profitabilityHint')}
          >
          <MainAppSummaryGrid className="min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {analytics.profitability.actualProfit ? (
              <MoneyReportMetricTile
                metric={analytics.profitability.actualProfit}
                copy={moneyCopy(
                  analytics.profitability.actualProfit,
                  tFinancial('kpis.actualMargin'),
                  'profitNet',
                )}
                colorizeResult
              />
            ) : null}
            {analytics.profitability.estimatedProfit ? (
              <MoneyReportMetricTile
                metric={analytics.profitability.estimatedProfit}
                copy={moneyCopy(
                  analytics.profitability.estimatedProfit,
                  tFinancial('kpis.forecastMargin'),
                  'profitNet',
                )}
                colorizeResult
              />
            ) : null}
            {analytics.companyProfit ? (
              <MoneyReportMetricTile
                metric={analytics.companyProfit}
                copy={moneyCopy(analytics.companyProfit, tFinancial('companyProfit'), 'profitNet')}
                colorizeResult
              />
            ) : null}
            {rollup.ops.profitableCount != null ? (
              <div className="min-w-0 max-w-full rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-2.5 text-start sm:p-3">
                <p className="break-words text-xs text-[var(--pf-text-secondary)]">
                  {t('profitability.profitable')}
                </p>
                <p className="mt-1 text-base font-semibold pf-numeric" dir="ltr">
                  {rollup.ops.profitableCount}
                </p>
              </div>
            ) : null}
            {rollup.ops.lossMakingCount != null ? (
              <div className="min-w-0 max-w-full rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-2.5 text-start sm:p-3">
                <p className="break-words text-xs text-[var(--pf-text-secondary)]">
                  {t('profitability.lossMaking')}
                </p>
                <p className="mt-1 text-base font-semibold pf-numeric" dir="ltr">
                  {rollup.ops.lossMakingCount}
                </p>
              </div>
            ) : null}
          </MainAppSummaryGrid>
          </MainAppSection>
        </div>
      ) : null}

      <div id="reports-management" className={sectionAnchorClass('management')}>
        <ManagementAnalyticsView
          management={analytics.management}
          copy={{
            title: t('sections.management'),
            hint: t('sections.managementHint'),
            empty: t('management.empty'),
            labels: {
              activeProjectValue: t('management.activeProjectValue'),
              unbilledBacklog: t('management.unbilledBacklog'),
              companyOnlyCost: t('management.companyOnlyCost'),
              allocatedCost: t('management.allocatedCost'),
              unallocatedCost: t('management.unallocatedCost'),
              totalActualCost: t('management.totalActualCost'),
              totalCommitments: t('management.totalCommitments'),
              expectedProfit: t('management.expectedProfit'),
              clientOutstanding: t('management.clientOutstanding'),
              vendorOutstanding: t('management.vendorOutstanding'),
              cashExpectedIn: t('management.cashExpectedIn'),
              cashExpectedOut: t('management.cashExpectedOut'),
              quotesConversion: t('management.quotesConversion'),
              opportunityConversion: t('management.opportunityConversion'),
              profitByProject: t('management.profitByProject'),
              profitByClient: t('management.profitByClient'),
              profitByWorkType: t('management.profitByWorkType'),
              projectsAtRisk: t('management.projectsAtRisk'),
              workforceHours: t('management.workforceHours'),
              utilizationUnavailable: t('management.utilizationUnavailable'),
              vendorConcentration: t('management.vendorConcentration'),
            },
            conversionRate: (rate, converted, total) =>
              t('management.conversionRate', { rate, converted, total }),
            concentration: (name, share, count) =>
              t('management.concentration', { name, share, count }),
            hoursSummary: (hours, employees) => t('management.hoursSummary', { hours, employees }),
            riskCount: (count) => t('management.riskCount', { count }),
            cashFlowLink: t('management.cashFlowLink'),
            workTypeLabel: (kind) =>
              t(`management.workKinds.${kind}` as 'management.workKinds.project'),
          }}
        />
      </div>

        </div>
      </details>

      <div id="reports-operations" className={sectionAnchorClass('operations')}>
        <MainAppSection title={t('sections.operations')} description={t('sections.operationsHint')}>
        <MainAppSummaryGrid className="min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          <div className="min-w-0 max-w-full rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-2.5 text-start sm:p-3">
            <p className="break-words text-xs text-[var(--pf-text-secondary)]">
              {t('operations.activeProjects')}
            </p>
            <p className="mt-1 text-base font-semibold pf-numeric" dir="ltr">
              {analytics.operations.activeProjectCount}
            </p>
          </div>
          {analytics.operations.progressAveragePercent != null ? (
            <div className="min-w-0 max-w-full rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-2.5 text-start sm:p-3">
              <p className="break-words text-xs text-[var(--pf-text-secondary)]">
                {t('operations.avgProgress')}
              </p>
              <p className="mt-1 text-base font-semibold pf-numeric" dir="ltr">
                {formatPercentDisplay(analytics.operations.progressAveragePercent)}
              </p>
            </div>
          ) : null}
          {analytics.operations.milestones
            ? (
                <>
                  <CountReportMetricTile
                    metric={analytics.operations.milestones.planned}
                    copy={countCopy(
                      analytics.operations.milestones.planned,
                      t('operations.milestonesPlanned'),
                    )}
                  />
                  <CountReportMetricTile
                    metric={analytics.operations.milestones.overdue}
                    copy={countCopy(
                      analytics.operations.milestones.overdue,
                      t('operations.milestonesOverdue'),
                    )}
                  />
                  <CountReportMetricTile
                    metric={analytics.operations.milestones.missed}
                    copy={countCopy(
                      analytics.operations.milestones.missed,
                      t('operations.milestonesMissed'),
                    )}
                  />
                </>
              )
            : null}
          {analytics.operations.procurement ? (
            <>
              <CountReportMetricTile
                metric={analytics.operations.procurement.openOrders}
                copy={countCopy(
                  analytics.operations.procurement.openOrders,
                  t('operations.poOpen'),
                )}
              />
              <CountReportMetricTile
                metric={analytics.operations.procurement.issuedOrders}
                copy={countCopy(
                  analytics.operations.procurement.issuedOrders,
                  t('operations.poIssued'),
                )}
              />
            </>
          ) : null}
          {analytics.operations.fieldOpenItems ? (
            <CountReportMetricTile
              metric={analytics.operations.fieldOpenItems}
              copy={countCopy(
                analytics.operations.fieldOpenItems,
                t('operations.openPunch'),
              )}
            />
          ) : null}
          {analytics.operations.compliance ? (
            <>
              <CountReportMetricTile
                metric={analytics.operations.compliance.expired}
                copy={countCopy(
                  analytics.operations.compliance.expired,
                  t('operations.complianceExpired'),
                )}
              />
              <CountReportMetricTile
                metric={analytics.operations.compliance.expiringSoon}
                copy={countCopy(
                  analytics.operations.compliance.expiringSoon,
                  t('operations.complianceExpiring'),
                )}
              />
              <CountReportMetricTile
                metric={analytics.operations.compliance.missingEvidence}
                copy={countCopy(
                  analytics.operations.compliance.missingEvidence,
                  t('operations.complianceMissing'),
                )}
              />
            </>
          ) : null}
          {analytics.operations.assets ? (
            <>
              <CountReportMetricTile
                metric={analytics.operations.assets.active}
                copy={countCopy(analytics.operations.assets.active, t('operations.assetsActive'))}
              />
              <CountReportMetricTile
                metric={analytics.operations.assets.assignedToProjects}
                copy={countCopy(
                  analytics.operations.assets.assignedToProjects,
                  t('operations.assetsAssigned'),
                )}
              />
              <CountReportMetricTile
                metric={analytics.operations.assets.inMaintenance}
                copy={countCopy(
                  analytics.operations.assets.inMaintenance,
                  t('operations.assetsMaintenance'),
                )}
              />
              {analytics.operations.assets.capitalExpenseActual ? (
                <MoneyReportMetricTile
                  metric={analytics.operations.assets.capitalExpenseActual}
                  copy={moneyCopy(
                    analytics.operations.assets.capitalExpenseActual,
                    t('operations.assetCapitalCost'),
                  )}
                />
              ) : null}
            </>
          ) : null}
        </MainAppSummaryGrid>
        </MainAppSection>
      </div>

      <div id="reports-comparison" className={sectionAnchorClass('comparison')}>
        <MainAppSection title={t('sections.comparison')} description={t('sections.comparisonHint')}>
        {rollup.showing.total > 0 ? (
          <p className="text-sm text-[var(--pf-text-secondary)]">
            {tCommon('pagination.showing', {
              from: rollup.showing.from,
              to: rollup.showing.to,
              total: rollup.showing.total,
            })}
          </p>
        ) : null}
        <ResponsiveTable
          items={rollup.rows}
          getRowKey={(row) => row.projectId}
          desktop={
            <div data-pf-block="table" className="min-w-0 max-w-full">
            <MainAppTableShell>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('columns.project')}</TableHead>
                  {rollup.canReadCommercial ? (
                    <TableHead>{tFinancial('currentContractValue')}</TableHead>
                  ) : null}
                  {rollup.canReadBilling ? (
                    <TableHead>{tFinancial('outstanding')}</TableHead>
                  ) : null}
                  <TableHead>{tFinancial('actualCostToDate')}</TableHead>
                  <TableHead>{tFinancial('committedOpen')}</TableHead>
                  {rollup.canReadProfit ? (
                    <TableHead>{tFinancial('estimatedProfit')}</TableHead>
                  ) : null}
                  <TableHead>{t('columns.progress')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rollup.rows.map((row) => (
                  <TableRow key={row.projectId}>
                    <TableCell>
                      <Link href={`/projects/${row.projectId}`} className={textNavLinkClassName}>
                        {row.name}
                      </Link>
                    </TableCell>
                    {rollup.canReadCommercial ? (
                      <TableCell>
                        {row.currentContract ? <MoneyText value={row.currentContract} /> : '-'}
                        <PrivateValueNote
                          contract={row.currentContract}
                          agreed={row.privateAgreedNet}
                          privateLabel={tDashboard('contractSummary.privateWorks')}
                          totalLabel={tDashboard('contractSummary.projectValue')}
                        />
                      </TableCell>
                    ) : null}
                    {rollup.canReadBilling ? (
                      <TableCell>
                        {row.outstanding ? (
                          <MoneyText value={row.outstanding} colorizeNegative />
                        ) : (
                          '-'
                        )}
                      </TableCell>
                    ) : null}
                    <TableCell>
                      {row.actualCost ? <MoneyText value={row.actualCost} /> : '-'}
                    </TableCell>
                    <TableCell>
                      {row.committedOpen ? <MoneyText value={row.committedOpen} /> : '-'}
                    </TableCell>
                    {rollup.canReadProfit ? (
                      <TableCell>
                        {row.estimatedProfit ? (
                          <MoneyText value={row.estimatedProfit} colorizeResult />
                        ) : (
                          '-'
                        )}
                      </TableCell>
                    ) : null}
                    <TableCell>{row.progressPercent ? formatPercentDisplay(row.progressPercent) : '-'}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            </MainAppTableShell>
            </div>
          }
          renderMobileCard={(row) => (
            <Link
              href={`/projects/${row.projectId}`}
              className={cn(pressableCardLinkClassName, 'min-w-0 max-w-full text-start')}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="min-w-0 flex-1 break-words font-semibold">{row.name}</span>
                <span className="shrink-0 text-sm text-[var(--pf-text-secondary)]">
                  {row.progressPercent ? formatPercentDisplay(row.progressPercent) : '-'}
                </span>
              </div>
              <dl className="mt-3 grid min-w-0 grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                {rollup.canReadCommercial ? (
                  <div className="min-w-0">
                    <dt className="break-words text-[var(--pf-text-secondary)]">
                      {tFinancial('currentContractValue')}
                    </dt>
                    <dd className="min-w-0 max-w-full overflow-x-auto">
                      {row.currentContract ? <MoneyText value={row.currentContract} /> : '-'}
                      <PrivateValueNote
                        contract={row.currentContract}
                        agreed={row.privateAgreedNet}
                        privateLabel={tDashboard('contractSummary.privateWorks')}
                        totalLabel={tDashboard('contractSummary.projectValue')}
                      />
                    </dd>
                  </div>
                ) : null}
                {rollup.canReadBilling ? (
                  <div className="min-w-0">
                    <dt className="break-words text-[var(--pf-text-secondary)]">
                      {tFinancial('outstanding')}
                    </dt>
                    <dd className="min-w-0 max-w-full overflow-x-auto">
                      {row.outstanding ? (
                        <MoneyText value={row.outstanding} colorizeNegative />
                      ) : (
                        '-'
                      )}
                    </dd>
                  </div>
                ) : null}
                <div className="min-w-0">
                  <dt className="break-words text-[var(--pf-text-secondary)]">
                    {tFinancial('actualCostToDate')}
                  </dt>
                  <dd className="min-w-0 max-w-full overflow-x-auto">
                    {row.actualCost ? <MoneyText value={row.actualCost} /> : '-'}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="break-words text-[var(--pf-text-secondary)]">
                    {tFinancial('committedOpen')}
                  </dt>
                  <dd className="min-w-0 max-w-full overflow-x-auto">
                    {row.committedOpen ? <MoneyText value={row.committedOpen} /> : '-'}
                  </dd>
                </div>
                {rollup.canReadProfit ? (
                  <div className="min-w-0">
                    <dt className="break-words text-[var(--pf-text-secondary)]">
                      {tFinancial('estimatedProfit')}
                    </dt>
                    <dd className="min-w-0 max-w-full overflow-x-auto">
                      {row.estimatedProfit ? (
                        <MoneyText value={row.estimatedProfit} colorizeResult />
                      ) : (
                        '-'
                      )}
                    </dd>
                  </div>
                ) : null}
              </dl>
            </Link>
          )}
        />
        </MainAppSection>
      </div>
    </div>
  );
}
