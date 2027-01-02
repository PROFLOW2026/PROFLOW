import { MainAppPage, MainAppSection } from '@/components/patterns/main-app';
import { getTranslations } from 'next-intl/server';
import { MoneyText } from '@/components/patterns/money-text';
import { withOrgContext } from '@/shared/auth/session';
import { todayInTimeZone } from '@/shared/dates';
import { loadYearSummary } from '@/modules/financials/application/load-year-summary';

export default async function YearSummaryPrintPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const [t, params] = await Promise.all([getTranslations('reports'), searchParams]);
  const { ensureOrgMorningFinancialsCurrent } = await import(
    '@/modules/financials/application/ensure-org-morning-financials'
  );
  await ensureOrgMorningFinancialsCurrent();

  const report = await withOrgContext(async (context) => {
    const today = todayInTimeZone(context.organization.timezone);
    const year = Number(params.year) || Number(today.slice(0, 4));
    return loadYearSummary(context, year);
  });

  return (
    <MainAppPage className="w-full min-w-0 max-w-full print:p-0">
      <MainAppSection title={`${t('yearSummary.title')} ${report.year}`} className="min-w-0">
        <p className="text-sm">{t('yearSummary.printHint')}</p>
        <p className="text-sm text-[var(--pf-text-secondary)]">
          {report.reconstructed ? t('yearSummary.reconstructed') : t('yearSummary.savedSnapshot')}
        </p>
        <dl className="mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <dt>{t('yearSummary.recognizedCost')}</dt>
            <dd><MoneyText value={report.recognizedCostNet} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.purchases')}</dt>
            <dd><MoneyText value={report.purchasesNet} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.materials')}</dt>
            <dd><MoneyText value={report.materialsNet} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.billed')}</dt>
            <dd><MoneyText value={report.billedGross} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.collected')}</dt>
            <dd><MoneyText value={report.collectedGross} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.credits')}</dt>
            <dd><MoneyText value={report.creditNotesGross} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.advances')}</dt>
            <dd><MoneyText value={report.advancesGross} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.clientOpening')}</dt>
            <dd><MoneyText value={report.clientOpeningDebt} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.clientDebt')}</dt>
            <dd><MoneyText value={report.clientTotalDebt} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.held')}</dt>
            <dd><MoneyText value={report.clientHeld} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.available')}</dt>
            <dd><MoneyText value={report.clientAvailable} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.dueNow')}</dt>
            <dd><MoneyText value={report.clientDueNow} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.vendorOpening')}</dt>
            <dd><MoneyText value={report.vendorOpeningDebt} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.vendorDebt')}</dt>
            <dd><MoneyText value={report.vendorTotalDebt} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.vendorHeld')}</dt>
            <dd><MoneyText value={report.vendorHeld} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.vendorAvailable')}</dt>
            <dd><MoneyText value={report.vendorAvailable} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.vendorDueNow')}</dt>
            <dd><MoneyText value={report.vendorDueNow} /></dd>
          </div>
          {report.cashPaidGross ? (
            <div>
              <dt>{t('yearSummary.cashPaid')}</dt>
              <dd><MoneyText value={report.cashPaidGross} /></dd>
            </div>
          ) : null}
          {report.employerCostNet ? (
            <div>
              <dt>{t('yearSummary.employerCost')}</dt>
              <dd><MoneyText value={report.employerCostNet} /></dd>
            </div>
          ) : null}
          {report.contractProfitNet ? (
            <div>
              <dt>{t('yearSummary.contractProfit')}</dt>
              <dd><MoneyText value={report.contractProfitNet} /></dd>
            </div>
          ) : null}
          <div>
            <dt>{t('yearSummary.lifetimeCost')}</dt>
            <dd><MoneyText value={report.lifetimeRecognizedCostNet} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.incurredCost')}</dt>
            <dd><MoneyText value={report.incurredCostNet} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.liabilities')}</dt>
            <dd><MoneyText value={report.liabilitiesNet} /></dd>
          </div>
          {report.ownerSalaryNet ? (
            <div>
              <dt>{t('yearSummary.ownerSalary')}</dt>
              <dd><MoneyText value={report.ownerSalaryNet} /></dd>
            </div>
          ) : null}
          <div>
            <dt>{t('yearSummary.subcontractors')}</dt>
            <dd><MoneyText value={report.subcontractorsNet} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.generalExpenses')}</dt>
            <dd><MoneyText value={report.generalExpensesNet} /></dd>
          </div>
          {report.allocatedGeneralNet ? (
            <div>
              <dt>{t('yearSummary.allocatedGeneral')}</dt>
              <dd><MoneyText value={report.allocatedGeneralNet} /></dd>
            </div>
          ) : null}
          {report.cashFlowNet ? (
            <div>
              <dt>{t('yearSummary.cashFlow')}</dt>
              <dd><MoneyText value={report.cashFlowNet} /></dd>
            </div>
          ) : null}
          <div>
            <dt>{t('yearSummary.clientRetentionReleased')}</dt>
            <dd><MoneyText value={report.clientRetentionReleased} /></dd>
          </div>
          <div>
            <dt>{t('yearSummary.vendorRetentionReleased')}</dt>
            <dd><MoneyText value={report.vendorRetentionReleased} /></dd>
          </div>
        </dl>
      </MainAppSection>
    </MainAppPage>
  );
}
