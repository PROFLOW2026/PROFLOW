import { getTranslations } from 'next-intl/server';
import { MoneyText } from '@/components/patterns/money-text';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { ContextualInfo } from '@/components/ui/contextual-info';
import type { ReportPayload } from '@/modules/reports/domain/types';
import { FinancialReportPrintPanel } from './financial-report-print-panel';
import { Link } from '@/shared/i18n/navigation';
import { textNavLinkClassName } from '@/components/ui/pressable';
import type { BusinessProfitabilityData, BusinessProfitabilityKpi } from '../application/get-business-profitability';

async function KpiCard({
  title,
  hint,
  kpi,
  unavailable,
  unavailableLabel,
  links = [],
}: {
  title: string;
  hint: string;
  kpi: BusinessProfitabilityKpi;
  unavailable?: boolean;
  unavailableLabel: string;
  links?: readonly { href: string; label: string }[];
}) {
  return (
    <Card data-pf-slot="kpi-card" className="min-w-0">
      <CardHeader className="pb-2">
        <div className="flex items-start gap-1">
          <CardTitle className="min-w-0 flex-1 text-start text-sm font-medium">{title}</CardTitle>
          <ContextualInfo dialogTitle={title} content={hint} size="sm" />
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 pt-0">
        {unavailable ? (
          <span className="text-sm text-[var(--pf-text-muted)]">{unavailableLabel}</span>
        ) : kpi.value ? (
          <MoneyText value={kpi.value} className="text-lg font-semibold" />
        ) : (
          <span className="text-sm text-[var(--pf-text-muted)]">—</span>
        )}
        {kpi.href && !unavailable && links.length === 0 ? (
          <Link href={kpi.href} className={textNavLinkClassName}>
            →
          </Link>
        ) : null}
        {links.length > 0 && !unavailable ? (
          <p className="flex flex-wrap gap-3 text-xs">
            {links.map((link) => (
              <Link key={link.href} href={link.href} className={textNavLinkClassName}>
                {link.label}
              </Link>
            ))}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}

export async function BusinessProfitabilityView({
  data,
  printPayload,
}: {
  readonly data: BusinessProfitabilityData;
  readonly printPayload: ReportPayload;
}) {
  const t = await getTranslations('financial.businessProfitability');
  const tFinancial = await getTranslations('financial');

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <FinancialReportPrintPanel payload={printPayload} />

      <section className="flex min-w-0 flex-col gap-3">
        <h2 data-pf-block="title" className="text-base font-semibold">{t('sections.commercial')}</h2>
        <div data-pf-slot="kpi-grid" data-pf-block="metrics" className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <KpiCard
            title={t('kpis.currentContract')}
            hint={t('kpis.currentContractHint')}
            kpi={data.currentContractValue}
            unavailable={!data.canReadCommercial}
            unavailableLabel={t('unavailable')}
          />
          {data.privateWorks ? (
            <KpiCard
              title={t('kpis.privateWorks')}
              hint={t('kpis.privateWorksHint')}
              kpi={data.privateWorks}
              unavailableLabel={t('unavailable')}
            />
          ) : null}
          {data.projectValue ? (
            <KpiCard
              title={t('kpis.projectValue')}
              hint={t('kpis.projectValueHint')}
              kpi={data.projectValue}
              unavailableLabel={t('unavailable')}
            />
          ) : null}
          <KpiCard
            title={t('kpis.contractualCurrentProfit')}
            hint={t('kpis.contractualCurrentProfitHint')}
            kpi={data.contractualCurrentProfit}
            unavailable={!data.canReadProfit}
            unavailableLabel={t('unavailable')}
          />
          <KpiCard
            title={t('kpis.forecastProfit')}
            hint={t('kpis.forecastProfitHint')}
            kpi={data.forecastProfit}
            unavailable={!data.canReadProfit}
            unavailableLabel={t('unavailable')}
          />
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center gap-1.5">
          <h2 data-pf-block="title" className="text-base font-semibold">{t('sections.billing')}</h2>
          <ContextualInfo dialogTitle={t('sections.billing')} content={t('billingNote')} size="sm" />
        </div>
        <div data-pf-slot="kpi-grid" data-pf-block="metrics" className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <KpiCard
            title={t('kpis.netBilled')}
            hint={t('kpis.netBilledHint')}
            kpi={data.netBilled}
            unavailable={!data.canReadBilling}
            unavailableLabel={t('unavailable')}
          />
          <KpiCard
            title={t('kpis.netCollected')}
            hint={t('kpis.netCollectedHint')}
            kpi={data.netCollected}
            unavailable={!data.canReadBilling}
            unavailableLabel={t('unavailable')}
          />
          <KpiCard
            title={t('kpis.netOutstandingAr')}
            hint={t('kpis.netOutstandingArHint')}
            kpi={data.netOutstandingAr}
            unavailable={!data.canReadBilling}
            unavailableLabel={t('unavailable')}
          />
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-3">
        <h2 data-pf-block="title" className="text-base font-semibold">{t('sections.costs')}</h2>
        <div data-pf-slot="kpi-grid" data-pf-block="metrics" className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <KpiCard
            title={t('kpis.directProjectCost')}
            hint={t('kpis.directProjectCostHint')}
            kpi={data.directProjectCost}
            unavailable={!data.canReadProjectFinancials}
            unavailableLabel={t('unavailable')}
          />
          <KpiCard
            title={t('kpis.allocatedOverhead')}
            hint={t('kpis.allocatedOverheadHint')}
            kpi={data.allocatedOverhead}
            unavailable={!data.canReadProjectFinancials}
            unavailableLabel={t('unavailable')}
          />
          <KpiCard
            title={t('kpis.companyOnlyCost')}
            hint={t('kpis.companyOnlyCostHint')}
            kpi={data.companyOnlyCost}
            unavailable={!data.canReadProjectFinancials}
            unavailableLabel={t('unavailable')}
          />
          <KpiCard
            title={t('kpis.companyActual')}
            hint={t('kpis.companyActualHint')}
            kpi={data.companyActual}
            unavailable={!data.canReadProjectFinancials}
            unavailableLabel={t('unavailable')}
          />
          <KpiCard
            title={t('kpis.companyProfit')}
            hint={t('kpis.companyProfitHint')}
            kpi={data.companyProfit}
            unavailable={!data.canReadProfit}
            unavailableLabel={t('unavailable')}
          />
          <KpiCard
            title={t('kpis.apOutstanding')}
            hint={t('kpis.apOutstandingHint')}
            kpi={data.apOutstanding}
            unavailable={!data.canReadAp}
            unavailableLabel={t('unavailable')}
          />
        </div>
      </section>

      <section className="flex min-w-0 flex-col gap-3">
        <div className="flex items-center gap-1.5">
          <h2 data-pf-block="title" className="text-base font-semibold">{t('sections.forecast')}</h2>
          <ContextualInfo dialogTitle={t('sections.forecast')} content={t('forecastFormula')} size="sm" />
        </div>
        <div data-pf-slot="kpi-grid" data-pf-block="metrics" className="grid min-w-0 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <KpiCard
            title={t('kpis.openCommitments')}
            hint={t('kpis.openCommitmentsHint')}
            kpi={data.openCommitments}
            unavailable={!data.canReadProjectFinancials}
            unavailableLabel={t('unavailable')}
            links={[
              { href: '/procurement', label: tFinancial('drillLinks.viewPurchaseOrders') },
              { href: '/subcontracts', label: tFinancial('drillLinks.viewSubcontractAgreements') },
            ]}
          />
          <KpiCard
            title={t('kpis.expectedRemainingCost')}
            hint={t('kpis.expectedRemainingCostHint')}
            kpi={data.expectedRemainingCost}
            unavailable={!data.canReadProjectFinancials}
            unavailableLabel={t('unavailable')}
          />
          <KpiCard
            title={t('kpis.forecastFinalCost')}
            hint={t('kpis.forecastFinalCostHint')}
            kpi={data.forecastFinalCost}
            unavailable={!data.canReadProjectFinancials}
            unavailableLabel={t('unavailable')}
          />
        </div>
      </section>
    </div>
  );
}
