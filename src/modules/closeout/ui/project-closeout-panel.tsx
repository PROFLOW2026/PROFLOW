import { getTranslations } from 'next-intl/server';
import { MainAppSection } from '@/components/patterns/main-app';
import { MoneyText } from '@/components/patterns/money-text';
import { Alert } from '@/components/ui/alert';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge, type StatusShape } from '@/components/ui/status-badge';
import { getEntityDocumentPanelData } from '@/modules/documents';
import { DocumentAttachments } from '@/modules/documents/ui';
import { withOrgContext } from '@/shared/auth/session';
import { formatPercentDisplay } from '@/shared/number/display';
import { fromNumericString } from '@/shared/money';
import { todayInTimeZone } from '@/shared/dates';
import { getCloseoutWorkspace } from '../application/get-closeout';
import { hasHardBlockers } from '../domain/readiness';
import type {
  CloseoutEventKind,
  CloseoutFinancialSnapshot,
  CloseoutStatus,
  ReadinessItem,
  ReadinessSeverity,
} from '../domain/types';
import { CloseoutActions } from './closeout-forms';
import { ProjectCloseReportSection } from './project-close-report-section';
import { PrepareMessageLink } from '@/modules/communications/ui/prepare-message-link';

function lifecycleShape(status: CloseoutStatus | 'none'): StatusShape {
  switch (status) {
    case 'ready':
      return 'pending';
    case 'closed':
      return 'completed';
    case 'reopened':
      return 'onHold';
    case 'open':
      return 'active';
    default:
      return 'draft';
  }
}

function severityShape(severity: ReadinessSeverity): StatusShape {
  if (severity === 'hard') return 'rejected';
  if (severity === 'warning') return 'onHold';
  return 'draft';
}

function SnapshotCard({
  label,
  amount,
  currency,
}: {
  label: string;
  amount: string | null | undefined;
  currency: string;
}) {
  const value = amount ? fromNumericString(amount, currency) : null;
  return (
    <div data-pf-slot="kpi-card" className="min-w-0">
      <p className="text-xs text-[var(--pf-text-muted)]">{label}</p>
      {value ? <MoneyText value={value} /> : <p className="text-sm">—</p>}
    </div>
  );
}

function SnapshotGrid({
  snapshot,
  canReadProfit,
  t,
}: {
  snapshot: CloseoutFinancialSnapshot;
  canReadProfit: boolean;
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  const currency = snapshot.currency;
  const hideProfit = snapshot.profitHidden || !canReadProfit;
  return (
    <div data-pf-slot="kpi-grid" className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
      <SnapshotCard
        label={t('snapshot.originalContract')}
        amount={snapshot.originalContract?.amount}
        currency={snapshot.originalContract?.currency ?? currency}
      />
      <SnapshotCard
        label={t('snapshot.currentContract')}
        amount={snapshot.currentContract?.amount}
        currency={snapshot.currentContract?.currency ?? currency}
      />
      <SnapshotCard
        label={t('snapshot.approvedChanges')}
        amount={snapshot.approvedChanges?.amount}
        currency={snapshot.approvedChanges?.currency ?? currency}
      />
      <SnapshotCard
        label={t('snapshot.actualCost')}
        amount={snapshot.actualCost?.amount}
        currency={snapshot.actualCost?.currency ?? currency}
      />
      <SnapshotCard
        label={t('snapshot.remainingCommitments')}
        amount={snapshot.remainingCommitments?.amount}
        currency={snapshot.remainingCommitments?.currency ?? currency}
      />
      <SnapshotCard
        label={t('snapshot.totalBilling')}
        amount={snapshot.totalBilling?.amount}
        currency={snapshot.totalBilling?.currency ?? currency}
      />
      <SnapshotCard
        label={t('snapshot.paymentsReceived')}
        amount={snapshot.paymentsReceived?.amount}
        currency={snapshot.paymentsReceived?.currency ?? currency}
      />
      <SnapshotCard
        label={t('snapshot.outstandingClient')}
        amount={snapshot.outstandingClient?.amount}
        currency={snapshot.outstandingClient?.currency ?? currency}
      />
      <SnapshotCard
        label={t('snapshot.supplierOutstanding')}
        amount={snapshot.supplierOutstanding?.amount}
        currency={snapshot.supplierOutstanding?.currency ?? currency}
      />
      <SnapshotCard
        label={t('snapshot.retentionHeld')}
        amount={snapshot.retentionHeld?.amount}
        currency={snapshot.retentionHeld?.currency ?? currency}
      />
      {hideProfit ? (
        <div className="min-w-0 sm:col-span-2">
          <p className="text-xs text-[var(--pf-text-muted)]">{t('snapshot.expectedProfit')}</p>
          <p className="text-sm text-[var(--pf-text-secondary)]">{t('snapshot.unavailable')}</p>
        </div>
      ) : (
        <>
          <SnapshotCard
            label={t('snapshot.expectedProfit')}
            amount={snapshot.expectedProfit?.amount}
            currency={snapshot.expectedProfit?.currency ?? currency}
          />
          <div className="min-w-0">
            <p className="text-xs text-[var(--pf-text-muted)]">{t('snapshot.margin')}</p>
            <p className="text-sm">{snapshot.marginPercent ? formatPercentDisplay(snapshot.marginPercent) : '—'}</p>
          </div>
        </>
      )}
    </div>
  );
}

function ReadinessGroup({
  title,
  items,
  empty,
  t,
}: {
  title: string;
  items: readonly ReadinessItem[];
  empty: string;
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  return (
    <div className="min-w-0">
      <h3 className="text-sm font-medium">{title}</h3>
      {items.length === 0 ? (
        <p className="mt-1 text-sm text-[var(--pf-text-secondary)]">{empty}</p>
      ) : (
        <ul className="mt-2 flex flex-col gap-1">
          {items.map((item) => (
            <li key={item.key} className="flex min-w-0 items-center justify-between gap-2">
              <span className="min-w-0 text-sm">{t(`readiness.items.${item.key}`)}</span>
              <StatusBadge shape={severityShape(item.severity)} label={String(item.count)} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export async function ProjectCloseoutPanel({
  projectId,
  projectBasePath,
}: {
  readonly projectId: string;
  readonly projectBasePath?: string;
}) {
  const basePath = projectBasePath ?? `/projects/${projectId}`;
  const t = await getTranslations('closeout');
  const { workspace, documentsPanel } = await withOrgContext(async (context) => {
    const loaded = await getCloseoutWorkspace(context, projectId);
    const panel = loaded.closeout
      ? await getEntityDocumentPanelData(context, 'closeout', loaded.closeout.id).catch(() => null)
      : null;
    return { workspace: loaded, documentsPanel: panel };
  });

  if (!workspace.closeoutEligible) {
    return (
      <MainAppSection title={t('title')} className="w-full min-w-0">
        <p className="text-sm text-[var(--pf-text-secondary)]">{t('actions.jobsHint')}</p>
      </MainAppSection>
    );
  }

  const lifecycle = workspace.closeout?.status ?? 'none';
  const blocked = hasHardBlockers(workspace.items);
  const hard = workspace.items.filter((item) => item.severity === 'hard');
  const warnings = workspace.warningItems;
  const info = workspace.items.filter((item) => item.severity === 'info');
  const defaultExecutionEndDate = await withOrgContext(async (context) =>
    todayInTimeZone(context.organization.timezone),
  );

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <MainAppSection
        title={t('title')}
        description={t('description')}
        className="w-full min-w-0 gap-3"
        actions={
          <StatusBadge
            shape={lifecycleShape(lifecycle)}
            label={t(`lifecycle.${lifecycle === 'none' ? 'active' : lifecycle}`)}
          />
        }
      >
        <PrepareMessageLink
          entityType="closeout"
          entityId={workspace.closeout?.id}
          projectId={projectId}
        />
      </MainAppSection>

      {lifecycle === 'none' ? (
        <EmptyState title={t('empty.title')} description={t('empty.body')} />
      ) : null}

      <MainAppSection title={t('readiness.title')} className="w-full min-w-0 gap-4">
        {blocked ? <Alert tone="danger">{t('actions.blocked')}</Alert> : null}
        <ReadinessGroup title={t('readiness.hard')} items={hard} empty={t('readiness.empty')} t={t} />
        <ReadinessGroup title={t('readiness.warning')} items={warnings} empty={t('readiness.empty')} t={t} />
        <ReadinessGroup title={t('readiness.info')} items={info} empty={t('readiness.empty')} t={t} />
      </MainAppSection>

      {workspace.templateRequirementKeys.length > 0 ? (
        <MainAppSection
          title={t('templateRequirements.title')}
          description={t('templateRequirements.hint')}
          className="w-full min-w-0 gap-3"
        >
          <ul className="flex flex-col gap-1">
            {workspace.templateRequirementKeys.map((key) => (
              <li key={key} className="text-sm">
                {t(`templateRequirements.keys.${key}` as 'templateRequirements.keys.handover_photos', {
                  default: key,
                })}
              </li>
            ))}
          </ul>
        </MainAppSection>
      ) : null}

      <MainAppSection title={t('lifecycleForm.datesTitle')} className="w-full min-w-0 gap-2">
        <dl className="grid min-w-0 gap-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-[var(--pf-text-muted)]">{t('lifecycleForm.executionEndDate')}</dt>
            <dd>{workspace.executionCompletedOn ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-[var(--pf-text-muted)]">{t('lifecycleForm.handoverDate')}</dt>
            <dd>{workspace.handedOverOn ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-[var(--pf-text-muted)]">{t('lifecycleForm.financialCloseDate')}</dt>
            <dd>{workspace.financialClose?.closedOn ?? '—'}</dd>
          </div>
        </dl>
        {workspace.activityPeriods.length > 0 ? (
          <ul className="mt-3 flex min-w-0 flex-col gap-2">
            {workspace.activityPeriods.map((period) => (
              <li
                key={period.id}
                className="rounded-md border border-[var(--pf-border-default)] px-3 py-2 text-sm"
              >
                <p className="font-medium">
                  {t('lifecycleForm.cycleLabel', { number: period.cycleNumber })}
                </p>
                <p className="mt-1 text-[var(--pf-text-secondary)]">
                  {t('lifecycleForm.cycleStart')}: {period.startedOn ?? '—'}
                  {' · '}
                  {t('lifecycleForm.executionEndDate')}:{' '}
                  {period.missingEndDate ? t('lifecycleForm.missingEndDate') : (period.executionCompletedOn ?? '—')}
                  {' · '}
                  {t('lifecycleForm.handoverDate')}: {period.handedOverOn ?? '—'}
                </p>
              </li>
            ))}
          </ul>
        ) : null}
      </MainAppSection>

      {workspace.privateWorks ? (
        <MainAppSection title={t('lifecycleForm.privateWorksTitle')} className="w-full min-w-0 gap-3">
          <div data-pf-slot="kpi-grid" className="grid min-w-0 gap-3 sm:grid-cols-2">
            <SnapshotCard
              label={t('lifecycleForm.privateWorksAgreed')}
              amount={workspace.privateWorks.agreedNet}
              currency={workspace.privateWorks.currency}
            />
            <SnapshotCard
              label={t('lifecycleForm.privateWorksOpen')}
              amount={workspace.privateWorks.openNet}
              currency={workspace.privateWorks.currency}
            />
          </div>
        </MainAppSection>
      ) : null}

      <ProjectCloseReportSection projectId={projectId} projectBasePath={basePath} />

      {workspace.snapshot ? (
        <MainAppSection title={t('snapshot.title')} className="w-full min-w-0 gap-3">
          <SnapshotGrid
            snapshot={workspace.snapshot}
            canReadProfit={workspace.canReadProfit}
            t={t}
          />
        </MainAppSection>
      ) : null}

      <CloseoutActions
        projectId={projectId}
        lifecycle={lifecycle}
        canUpdate={workspace.canUpdate}
        canClose={workspace.canClose}
        hasHardBlockers={blocked}
        defaultExecutionEndDate={defaultExecutionEndDate}
        executionCompletedOn={workspace.executionCompletedOn}
        handedOverOn={workspace.handedOverOn}
        financiallyClosed={Boolean(workspace.financialClose)}
        projectCompleted={workspace.projectStatus === 'completed'}
      />

      {lifecycle === 'closed' && !workspace.hasWarrantyCoverage ? (
        <MainAppSection className="w-full min-w-0 gap-2 border-[var(--pf-border-info)] bg-[var(--pf-bg-info-subtle)]">
          <p className="text-sm text-[var(--pf-text-default)]">{t('warranty.setupHint')}</p>
          <a
            href={
              basePath.startsWith('/employee/')
                ? workspace.projectActualEndDate
                  ? `${basePath}/warranty?startDate=${workspace.projectActualEndDate}`
                  : `${basePath}/warranty`
                : workspace.projectActualEndDate
                  ? `${basePath}?tab=warranty&startDate=${workspace.projectActualEndDate}`
                  : `${basePath}?tab=warranty`
            }
            className="text-sm font-medium text-[var(--pf-link-default)] hover:underline"
          >
            {t('warranty.setupLink')}
          </a>
        </MainAppSection>
      ) : null}

      <MainAppSection title={t('history.title')} className="w-full min-w-0 gap-3">
        {workspace.events.length === 0 ? (
          <p className="text-sm text-[var(--pf-text-secondary)]">{t('history.empty')}</p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-2">
            {workspace.events.map((event) => (
              <li
                key={event.id}
                className="rounded-md border border-[var(--pf-border-default)] px-3 py-2 text-sm"
              >
                <p className="font-medium">{t(`lifecycle.${eventKindLifecycle(event.eventKind)}`)}</p>
                {event.reason ? <p className="mt-1 text-[var(--pf-text-secondary)]">{event.reason}</p> : null}
                <p className="mt-1 text-xs text-[var(--pf-text-muted)]">
                  {event.actorName ? t('history.actor', { name: event.actorName }) : null}
                  {event.actorName ? ' · ' : null}
                  {t('history.at', { date: event.createdAt.toISOString().slice(0, 10) })}
                </p>
              </li>
            ))}
          </ul>
        )}
      </MainAppSection>

      {workspace.closeout && documentsPanel ? (
        <DocumentAttachments
          ownerType="closeout"
          ownerId={workspace.closeout.id}
          documents={documentsPanel.documents}
          linkCandidates={documentsPanel.linkCandidates}
          canRead={documentsPanel.canRead}
          canManage={documentsPanel.canManage}
          storageConfigured={documentsPanel.storageConfigured}
        />
      ) : null}
    </div>
  );
}

function eventKindLifecycle(kind: CloseoutEventKind): 'active' | 'ready' | 'closed' | 'reopened' {
  switch (kind) {
    case 'marked_ready':
      return 'ready';
    case 'closed':
      return 'closed';
    case 'reopened':
      return 'reopened';
    default:
      return 'active';
  }
}
