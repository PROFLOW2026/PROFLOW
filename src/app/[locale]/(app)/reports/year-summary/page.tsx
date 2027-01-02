import { MainAppPage, MainAppSection } from '@/components/patterns/main-app';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/page-header';
import { MoneyText } from '@/components/patterns/money-text';
import { withOrgContext } from '@/shared/auth/session';
import { todayInTimeZone } from '@/shared/dates';
import { loadYearSummary } from '@/modules/financials/application/load-year-summary';
import { resolveHomeLedgerStart } from '@/modules/financials/application/resolve-home-ledger-start';
import { saveYearSummarySnapshotAction } from '@/modules/financials/application/save-year-summary-snapshot';
import { isOrganizationOwner } from '@/shared/business-change/org-owner';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'reports' });
  return { title: t('yearSummary.title') };
}

export default async function YearSummaryPage({
  searchParams,
}: {
  searchParams: Promise<{
    year?: string;
    compare?: string;
    period?: string;
    from?: string;
    to?: string;
  }>;
}) {
  const [t, params] = await Promise.all([getTranslations('reports'), searchParams]);

  const { ensureOrgMorningFinancialsCurrent } = await import(
    '@/modules/financials/application/ensure-org-morning-financials'
  );
  await ensureOrgMorningFinancialsCurrent();

  const { report, compareReport, canSave } = await withOrgContext(async (context) => {
    const today = todayInTimeZone(context.organization.timezone);
    const currentYear = Number(today.slice(0, 4));
    const period = params.period ?? 'year';
    let year = Number(params.year) || currentYear;
    let from: string | undefined;
    let to: string | undefined;
    if (period === 'current') year = currentYear;
    if (period === 'previous') year = currentYear - 1;
    if (period === 'range' && params.from && params.to) {
      from = params.from;
      to = params.to;
      year = Number(params.from.slice(0, 4)) || year;
    }
    if (period === 'lifetime') {
      from = await resolveHomeLedgerStart(context);
      to = today;
      year = Number(from.slice(0, 4)) || year;
    }
    if (period === 'month' && params.from) {
      from = `${params.from}-01`;
      to = params.to ?? today;
      year = Number(params.from.slice(0, 4)) || year;
    }
    const loaded = await loadYearSummary(context, year, { from, to });
    const compareYear = params.compare ? Number(params.compare) : year - 1;
    return {
      report: loaded,
      compareReport:
        params.compare || period === 'compare'
          ? await loadYearSummary(context, compareYear)
          : null,
      canSave: isOrganizationOwner(context),
    };
  });

  return (
    <MainAppPage className="w-full min-w-0 max-w-full">
      <PageHeader title={t('yearSummary.title')} description={t('yearSummary.description')} />
      <form method="get" className="mb-4 flex min-w-0 flex-wrap items-end gap-2">
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span>{t('yearSummary.period')}</span>
          <select
            name="period"
            defaultValue={params.period ?? 'year'}
            className="min-h-11 rounded-md border border-[var(--pf-border-default)] px-3"
          >
            <option value="year">{t('yearSummary.periodYear')}</option>
            <option value="current">{t('yearSummary.periodCurrent')}</option>
            <option value="previous">{t('yearSummary.periodPrevious')}</option>
            <option value="lifetime">{t('yearSummary.periodLifetime')}</option>
            <option value="month">{t('yearSummary.periodMonth')}</option>
            <option value="range">{t('yearSummary.periodRange')}</option>
            <option value="compare">{t('yearSummary.periodCompare')}</option>
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span>{t('yearSummary.year')}</span>
          <input
            type="number"
            name="year"
            defaultValue={report.year}
            className="min-h-11 rounded-md border border-[var(--pf-border-default)] px-3"
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span>{t('yearSummary.from')}</span>
          <input
            type="date"
            name="from"
            className="min-h-11 rounded-md border border-[var(--pf-border-default)] px-3"
          />
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-sm">
          <span>{t('yearSummary.to')}</span>
          <input
            type="date"
            name="to"
            className="min-h-11 rounded-md border border-[var(--pf-border-default)] px-3"
          />
        </label>
        <button
          type="submit"
          className="min-h-11 rounded-md border border-[var(--pf-border-strong)] px-4 text-sm"
        >
          {t('yearSummary.show')}
        </button>
        <a
          href={`print?year=${report.year}`}
          className="inline-flex min-h-11 items-center rounded-md border border-[var(--pf-border-strong)] px-4 text-sm"
        >
          {t('yearSummary.print')}
        </a>
        <a
          href={`export?year=${report.year}`}
          className="inline-flex min-h-11 items-center rounded-md border border-[var(--pf-border-strong)] px-4 text-sm"
        >
          {t('yearSummary.export')}
        </a>
      </form>
      {canSave ? (
        <form
          action={async () => {
            'use server';
            await saveYearSummarySnapshotAction(report.year);
          }}
          className="mb-4"
        >
          <button
            type="submit"
            className="min-h-11 rounded-md border border-[var(--pf-border-strong)] px-4 text-sm"
          >
            {t('yearSummary.saveSnapshot')}
          </button>
        </form>
      ) : null}
      <MainAppSection title={t('yearSummary.liveTitle')} className="min-w-0">
        <p className="text-sm text-[var(--pf-text-secondary)]">
          {report.reconstructed ? t('yearSummary.reconstructed') : t('yearSummary.savedSnapshot')}
        </p>
        {report.snapshotSavedAt ? (
          <p className="text-sm text-[var(--pf-text-secondary)]">
            {t('yearSummary.snapshotSavedAt')}: {report.snapshotSavedAt}
            {report.snapshotVersion != null ? ` · v${report.snapshotVersion}` : ''}
          </p>
        ) : null}
        {report.snapshotChangedAfterCapture ? (
          <p className="text-sm text-[var(--pf-text-secondary)]">{t('yearSummary.changedAfterCapture')}</p>
        ) : null}
        <dl className="mt-3 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.recognizedCost')}</dt>
            <dd><MoneyText value={report.recognizedCostNet} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.previousYearCost')}</dt>
            <dd>
              {report.previousYearRecognizedCostNet ? (
                <MoneyText value={report.previousYearRecognizedCostNet} />
              ) : (
                '—'
              )}
            </dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.billed')}</dt>
            <dd><MoneyText value={report.billedGross} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.collected')}</dt>
            <dd><MoneyText value={report.collectedGross} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.credits')}</dt>
            <dd><MoneyText value={report.creditNotesGross} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.clientOpening')}</dt>
            <dd><MoneyText value={report.clientOpeningDebt} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.clientDebt')}</dt>
            <dd><MoneyText value={report.clientTotalDebt} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.held')}</dt>
            <dd><MoneyText value={report.clientHeld} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.available')}</dt>
            <dd><MoneyText value={report.clientAvailable} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.dueNow')}</dt>
            <dd><MoneyText value={report.clientDueNow} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.vendorOpening')}</dt>
            <dd><MoneyText value={report.vendorOpeningDebt} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.vendorDebt')}</dt>
            <dd><MoneyText value={report.vendorTotalDebt} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.vendorHeld')}</dt>
            <dd><MoneyText value={report.vendorHeld} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.vendorAvailable')}</dt>
            <dd><MoneyText value={report.vendorAvailable} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.vendorDueNow')}</dt>
            <dd><MoneyText value={report.vendorDueNow} /></dd>
          </div>
          {report.cashPaidGross ? (
            <div>
              <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.cashPaid')}</dt>
              <dd><MoneyText value={report.cashPaidGross} /></dd>
            </div>
          ) : null}
          {report.employerCostNet ? (
            <div>
              <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.employerCost')}</dt>
              <dd><MoneyText value={report.employerCostNet} /></dd>
            </div>
          ) : null}
          {report.contractProfitNet ? (
            <div>
              <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.contractProfit')}</dt>
              <dd><MoneyText value={report.contractProfitNet} /></dd>
            </div>
          ) : null}
          {report.privateWorksAgreedNet ? (
            <div>
              <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.privateWorks')}</dt>
              <dd><MoneyText value={report.privateWorksAgreedNet} /></dd>
            </div>
          ) : null}
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.materials')}</dt>
            <dd><MoneyText value={report.materialsNet} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.purchases')}</dt>
            <dd><MoneyText value={report.purchasesNet} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.advances')}</dt>
            <dd><MoneyText value={report.advancesGross} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.laborHours')}</dt>
            <dd>{report.laborHours}</dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.laborDays')}</dt>
            <dd>{report.laborDays}</dd>
          </div>
          {report.expectedCostNet ? (
            <div>
              <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.expectedCost')}</dt>
              <dd><MoneyText value={report.expectedCostNet} /></dd>
            </div>
          ) : null}
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.lifetimeCost')}</dt>
            <dd><MoneyText value={report.lifetimeRecognizedCostNet} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.incurredCost')}</dt>
            <dd><MoneyText value={report.incurredCostNet} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.liabilities')}</dt>
            <dd><MoneyText value={report.liabilitiesNet} /></dd>
          </div>
          {report.ownerSalaryNet ? (
            <div>
              <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.ownerSalary')}</dt>
              <dd><MoneyText value={report.ownerSalaryNet} /></dd>
            </div>
          ) : null}
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.subcontractors')}</dt>
            <dd><MoneyText value={report.subcontractorsNet} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.generalExpenses')}</dt>
            <dd><MoneyText value={report.generalExpensesNet} /></dd>
          </div>
          {report.allocatedGeneralNet ? (
            <div>
              <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.allocatedGeneral')}</dt>
              <dd><MoneyText value={report.allocatedGeneralNet} /></dd>
            </div>
          ) : null}
          {report.cashFlowNet ? (
            <div>
              <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.cashFlow')}</dt>
              <dd><MoneyText value={report.cashFlowNet} /></dd>
            </div>
          ) : null}
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.clientRetentionReleased')}</dt>
            <dd><MoneyText value={report.clientRetentionReleased} /></dd>
          </div>
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('yearSummary.vendorRetentionReleased')}</dt>
            <dd><MoneyText value={report.vendorRetentionReleased} /></dd>
          </div>
        </dl>
        {compareReport ? (
          <p className="mt-3 text-sm">
            {t('yearSummary.compareYear', { year: compareReport.year })}:{' '}
            <MoneyText value={compareReport.recognizedCostNet} />
          </p>
        ) : null}
        {report.months.length > 0 ? (
          <ul className="mt-3 flex min-w-0 flex-col gap-1 text-sm">
            {report.months.map((month) => (
              <li key={month.yearMonth} className="flex min-w-0 justify-between gap-2">
                <span>{month.yearMonth}</span>
                <MoneyText value={month.recognizedCostNet} />
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-3 text-sm">
          {t('yearSummary.started')}: {report.startedProjectIds.length} · {t('yearSummary.ended')}:{' '}
          {report.endedProjectIds.length} · {t('yearSummary.continuing')}:{' '}
          {report.continuingProjectIds.length} · {t('yearSummary.continuingNextYear')}:{' '}
          {report.continuingToNextYearProjectIds.length}
        </p>
        <p className="mt-2 text-xs text-[var(--pf-text-muted)]">{t('yearSummary.profitNote')}</p>
      </MainAppSection>
    </MainAppPage>
  );
}
