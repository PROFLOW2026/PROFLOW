import { getTranslations } from 'next-intl/server';
import { MainAppSection } from '@/components/patterns/main-app';
import { MoneyText } from '@/components/patterns/money-text';
import { withOrgContext } from '@/shared/auth/session';
import { loadProjectCloseReport } from '../application/load-project-close-report';
import { saveProjectCloseSnapshotAction } from '../application/save-project-close-snapshot';
import { isOrganizationOwner } from '@/shared/business-change/org-owner';

export async function ProjectCloseReportSection({
  projectId,
  projectBasePath,
}: {
  readonly projectId: string;
  readonly projectBasePath?: string;
}) {
  const basePath = projectBasePath ?? `/projects/${projectId}`;
  const t = await getTranslations('closeout');
  const loaded = await withOrgContext(async (context) => ({
    report: await loadProjectCloseReport(context, projectId),
    canSave: isOrganizationOwner(context),
  })).catch(() => null);
  if (!loaded) return null;
  const { report, canSave } = loaded;

  return (
    <MainAppSection title={t('closeReport.title')} className="w-full min-w-0 gap-3">
      <p className="text-sm text-[var(--pf-text-secondary)]">
        {report.resultTemporary ? t('closeReport.temporary') : t('closeReport.final')}
      </p>
      <dl className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.project')}</dt>
          <dd>{report.projectName}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.client')}</dt>
          <dd>{report.clientName ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.start')}</dt>
          <dd>{report.startDate ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.executionEnd')}</dt>
          <dd>{report.executionCompletedOn ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.handover')}</dt>
          <dd>{report.handedOverOn ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.duration')}</dt>
          <dd>{report.durationDays ?? '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.originalContract')}</dt>
          <dd>{report.originalContract ? <MoneyText value={report.originalContract} /> : '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.currentContract')}</dt>
          <dd>{report.currentContract ? <MoneyText value={report.currentContract} /> : '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.approvedChanges')}</dt>
          <dd>{report.approvedChanges ? <MoneyText value={report.approvedChanges} /> : '—'}</dd>
        </div>
        {report.budgetAmount ? (
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.budget')}</dt>
            <dd><MoneyText value={report.budgetAmount} /></dd>
          </div>
        ) : null}
        {report.budgetVariance ? (
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.budgetVariance')}</dt>
            <dd><MoneyText value={report.budgetVariance} /></dd>
          </div>
        ) : null}
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.billed')}</dt>
          <dd><MoneyText value={report.billed} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.collected')}</dt>
          <dd><MoneyText value={report.collected} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.unbilled')}</dt>
          <dd>{report.unbilled ? <MoneyText value={report.unbilled} /> : '—'}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.openDebt')}</dt>
          <dd>
            <MoneyText value={report.outstanding} />
          </dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.held')}</dt>
          <dd><MoneyText value={report.held} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.available')}</dt>
          <dd><MoneyText value={report.available} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.recognizedCost')}</dt>
          <dd>
            <MoneyText value={report.lifetimeCost} />
          </dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.warrantyCost')}</dt>
          <dd>
            <MoneyText value={report.warrantyCost} />
          </dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.materials')}</dt>
          <dd><MoneyText value={report.materialsNet} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.labor')}</dt>
          <dd><MoneyText value={report.laborActual} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.laborHours')}</dt>
          <dd>{report.laborHours}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.laborDays')}</dt>
          <dd>{report.laborDays}</dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.vendors')}</dt>
          <dd><MoneyText value={report.vendorActual} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.expectedCost')}</dt>
          <dd><MoneyText value={report.expectedCost} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.allocatedGeneral')}</dt>
          <dd><MoneyText value={report.allocatedGeneral} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.committedOpen')}</dt>
          <dd><MoneyText value={report.committedOpen} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.openAp')}</dt>
          <dd><MoneyText value={report.openApPayable} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.lateIncome')}</dt>
          <dd><MoneyText value={report.lateIncome} /></dd>
        </div>
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.cashFlow')}</dt>
          <dd><MoneyText value={report.cashCollected} /></dd>
        </div>
        {report.estimatedProfit ? (
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.expectedProfit')}</dt>
            <dd><MoneyText value={report.estimatedProfit} /></dd>
          </div>
        ) : null}
        {report.actualProfit ? (
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.profit')}</dt>
            <dd><MoneyText value={report.actualProfit} /></dd>
          </div>
        ) : null}
        {report.actualMarginPercent ? (
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.margin')}</dt>
            <dd>{report.actualMarginPercent}</dd>
          </div>
        ) : null}
        <div>
          <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.profitAtClose')}</dt>
          <dd>{report.profitAtClose ? <MoneyText value={report.profitAtClose} /> : '—'}</dd>
        </div>
        {report.privateWorksVisible && report.privateAgreedNet ? (
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.privateWorks')}</dt>
            <dd><MoneyText value={report.privateAgreedNet} /></dd>
          </div>
        ) : null}
        {report.privateWorksVisible && report.internalValueNet ? (
          <div>
            <dt className="text-sm text-[var(--pf-text-muted)]">{t('closeReport.internalValue')}</dt>
            <dd><MoneyText value={report.internalValueNet} /></dd>
          </div>
        ) : null}
      </dl>
      {report.yearSlices.length > 0 ? (
        <ul className="mt-2 flex min-w-0 flex-col gap-1 text-sm">
          {report.yearSlices.map((slice) => (
            <li key={slice.year} className="flex min-w-0 justify-between gap-2">
              <span>{slice.year}</span>
              <MoneyText value={slice.recognizedExpenseNet} />
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex min-w-0 flex-wrap gap-3">
        <a
          href={`${basePath}/closeout/print`}
          className="inline-flex min-h-11 items-center text-sm underline"
        >
          {t('closeReport.print')}
        </a>
        <a
          href={`${basePath}/closeout/export`}
          className="inline-flex min-h-11 items-center text-sm underline"
        >
          {t('closeReport.export')}
        </a>
      </div>
      {canSave ? (
        <form
          action={async () => {
            'use server';
            await saveProjectCloseSnapshotAction(projectId);
          }}
        >
          <button
            type="submit"
            className="min-h-11 rounded-md border border-[var(--pf-border-strong)] px-4 text-sm"
          >
            {t('closeReport.saveSnapshot')}
          </button>
        </form>
      ) : null}
    </MainAppSection>
  );
}
