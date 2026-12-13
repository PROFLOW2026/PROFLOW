import { getTranslations } from 'next-intl/server';
import { Link } from '@/shared/i18n/navigation';
import { MainAppSection } from '@/components/patterns/main-app';
import { MoneyText } from '@/components/patterns/money-text';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { DocumentAttachments } from '@/modules/documents/ui/document-attachments';
import { getEntityDocumentPanelData } from '@/modules/documents/application/entity-document-panel';
import { resolveApplicableDefaultTax } from '@/modules/tax';
import { withOrgContext } from '@/shared/auth/session';
import { todayInTimeZone } from '@/shared/dates';
import type { MoneyValue } from '@/shared/money';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { loadPrivateWorksScreen } from '../application/service';
import { displayAgreedVat } from '../domain/vat-display';
import type { PrivateWorkCard } from '../domain/view';
import { unlinkCostAction, unlinkLaborAction } from './actions';
import { CreatePrivateWorkForm, PrivateWorkLinkForms, PrivateWorkMoneyForms } from './private-works-forms';

function Line({ label, value }: { label: string; value: MoneyValue }) {
  return (
    <div className="flex min-w-0 items-baseline justify-between gap-3 text-sm">
      <span className="text-[var(--pf-text-secondary)]">{label}</span>
      <MoneyText value={value} />
    </div>
  );
}

function modeLabel(t: Awaited<ReturnType<typeof getTranslations>>, mode: PrivateWorkCard['vatMode']): string {
  if (mode === 'inclusive') return t('vatInclusive');
  if (mode === 'zero') return t('vatZero');
  return t('vatExclusive');
}

export async function PrivateWorksPanel({
  projectId,
  focusWorkId = null,
  returnTo,
}: {
  projectId: string;
  focusWorkId?: string | null;
  returnTo?: string;
}) {
  const t = await getTranslations('projects.privateWorks');
  const loaded = await withOrgContext(async (context) => {
    if (!hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ)) return null;
    const today = todayInTimeZone(context.organization.timezone);
    const screen = await loadPrivateWorksScreen(context, projectId, focusWorkId);
    const documents =
      focusWorkId && hasPermission(context, PERMISSIONS.DOCUMENTS_READ)
        ? await getEntityDocumentPanelData(context, 'private_work', focusWorkId).catch(() => null)
        : null;
    let taxRatePercent: string | null = null;
    try {
      const tax = await resolveApplicableDefaultTax(context, today);
      const resolved = tax.resolved;
      taxRatePercent =
        resolved?.method === 'percentage' && resolved.ratePercent ? resolved.ratePercent : null;
    } catch {
      taxRatePercent = null;
    }
    return { screen, today, documents, taxRatePercent };
  });
  if (!loaded) return null;

  const back = returnTo ?? `/projects/${projectId}?tab=privateWorks`;
  const focus = loaded.screen.works.find((work) => work.id === focusWorkId) ?? null;
  const others = loaded.screen.works.filter((work) => work.id !== focus?.id);
  const workHref = (id: string) => `${back}${back.includes('?') ? '&' : '?'}privateWork=${id}`;

  return (
    <div className="grid min-w-0 gap-4 overflow-x-hidden">
      {focus ? (
        <WorkDetail
          projectId={projectId}
          work={focus}
          back={back}
          today={loaded.today}
          taxRatePercent={loaded.taxRatePercent}
          canManage={loaded.screen.canManage}
          documents={loaded.documents}
          t={t}
        />
      ) : (
        <MainAppSection title={t('title')} description={t('intro')}>
          {loaded.screen.unavailable ? <Alert tone="warning">{t('unavailable')}</Alert> : null}
          {loaded.screen.canManage && !loaded.screen.unavailable ? (
            <CreatePrivateWorkForm
              projectId={projectId}
              returnTo={back}
              currency={loaded.screen.currency}
              taxRatePercent={loaded.taxRatePercent}
              copy={{
                newWork: t('newWork'),
                label: t('label'),
                labelPlaceholder: t('labelPlaceholder'),
                save: t('save'),
                saving: t('saving'),
                closedMonth: t('closedMonth'),
              }}
            />
          ) : null}
          {loaded.screen.works.length === 0 && !loaded.screen.unavailable ? (
            <p className="text-sm text-[var(--pf-text-secondary)]">{t('empty')}</p>
          ) : null}
        </MainAppSection>
      )}

      {others.length > 0 ? (
        <div className="grid min-w-0 gap-2">
          {focus ? <p className="text-sm text-[var(--pf-text-secondary)]">{t('otherWorks')}</p> : null}
          {others.map((work) =>
            focus ? (
              <Link
                key={work.id}
                href={workHref(work.id)}
                className="grid min-w-0 gap-1 rounded-md border border-[var(--pf-border)] p-3 text-sm"
              >
                <span className="break-words font-medium">{work.label}</span>
                <span className="text-[var(--pf-text-secondary)]">
                  {t(`status.${work.status}`)} · {modeLabel(t, work.vatMode)}
                </span>
              </Link>
            ) : (
              <WorkSummary
                key={work.id}
                work={work}
                href={workHref(work.id)}
                statusLabel={`${t(`status.${work.status}`)} · ${modeLabel(t, work.vatMode)}`}
                taxRatePercent={loaded.taxRatePercent}
                t={t}
              />
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}

function WorkDetail({
  projectId,
  work,
  back,
  today,
  taxRatePercent,
  canManage,
  documents,
  t,
}: {
  projectId: string;
  work: PrivateWorkCard;
  back: string;
  today: string;
  taxRatePercent: string | null;
  canManage: boolean;
  documents: Awaited<ReturnType<typeof getEntityDocumentPanelData>> | null;
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  return (
    <MainAppSection
      title={work.label}
      description={`${t(`status.${work.status}`)} · ${modeLabel(t, work.vatMode)}`}
      descriptionMode="inline"
    >
      <Link href={back} className="text-sm text-[var(--pf-text-secondary)]">
        {t('backToList')}
      </Link>
      <WorkFigures work={work} taxRatePercent={taxRatePercent} t={t} />
      {canManage ? (
        <PrivateWorkMoneyForms
          projectId={projectId}
          work={work}
          today={today}
          taxRatePercent={taxRatePercent}
          links={
            <div className="grid min-w-0 gap-2 text-sm">
              <p className="text-[var(--pf-text-secondary)]">{t('analyticalNote')}</p>
              {work.labor.some((row) => !row.costAvailable) ? <Alert tone="info">{t('noCost')}</Alert> : null}
              {work.costs.some((row) => row.note === 'replaced') ? <Alert tone="info">{t('costMoved')}</Alert> : null}
              {work.labor.map((row) => (
                <div key={row.linkId} className="flex min-w-0 items-start justify-between gap-2">
                  <p className="break-words">
                    {row.employeeName} · {row.workDate} · {row.linkedHours}
                    {row.costAvailable && row.cost ? '' : ` · ${t('noCost')}`}
                    {row.inactiveReason ? ` · ${t('inactiveEntry')}` : ''}
                  </p>
                  {canManage ? (
                    <form action={unlinkLaborAction}>
                      <input type="hidden" name="projectId" value={projectId} />
                      <input type="hidden" name="linkId" value={row.linkId} />
                      <Button type="submit" variant="ghost" size="sm">{t('remove')}</Button>
                    </form>
                  ) : null}
                </div>
              ))}
              {work.costs.map((row) => (
                <div key={row.linkId} className="flex min-w-0 items-start justify-between gap-2">
                  <p className="break-words">
                    {row.sourceKind === 'ap_bill' ? t('supplierBill') : t('expense')} · <MoneyText value={row.amount} />
                    {row.counts ? '' : ` · ${t('costMoved')}`}
                  </p>
                  {canManage ? (
                    <form action={unlinkCostAction}>
                      <input type="hidden" name="projectId" value={projectId} />
                      <input type="hidden" name="linkId" value={row.linkId} />
                      <Button type="submit" variant="ghost" size="sm">{t('remove')}</Button>
                    </form>
                  ) : null}
                </div>
              ))}
              <PrivateWorkLinkForms
                projectId={projectId}
                work={work}
                copy={{
                  hours: t('hours'),
                  linkHours: t('linkHours'),
                  linkCost: t('linkCost'),
                  amount: t('amount'),
                  source: t('source'),
                  save: t('save'),
                  saving: t('saving'),
                  noCost: t('noCost'),
                }}
              />
            </div>
          }
          documents={
            documents ? (
              <DocumentAttachments
                ownerType="private_work"
                ownerId={work.id}
                documents={documents.documents}
                linkCandidates={documents.linkCandidates}
                canRead={documents.canRead}
                canManage={documents.canManage && canManage}
                storageConfigured={documents.storageConfigured}
                projectId={projectId}
                suppressCardHeader
              />
            ) : null
          }
          copy={{
            newBill: t('newBill'),
            recordPayment: t('recordPayment'),
            paymentHint: t('paymentHint'),
            paymentNeedsBill: t('paymentNeedsBill'),
            vatSaved: t('vatSaved'),
            received: t('received'),
            receivedHint: t('receivedHint'),
            amount: t('amount'),
            date: t('date'),
            billChoice: t('billChoice'),
            credit: t('credit'),
            adjust: t('adjust'),
            reason: t('reason'),
            closedMonth: t('closedMonth'),
            save: t('save'),
            saving: t('saving'),
            done: t('done'),
            cancel: t('cancel'),
            reopen: t('reopen'),
            confirmCancel: t('confirmCancel'),
            phone: t('phone'),
            email: t('email'),
            notes: t('notes'),
            optional: t('optional'),
            moreActions: t('moreActions'),
            history: t('history'),
            editDetails: t('editDetails'),
            noHistory: t('noHistory'),
            billed: t('billedBasis'),
            balance: t('openBasis'),
            links: t('links'),
            documents: t('documents'),
          }}
        />
      ) : documents ? (
        <details className="min-w-0">
          <summary className="cursor-pointer text-sm text-[var(--pf-text-secondary)]">{t('documents')}</summary>
          <DocumentAttachments
            ownerType="private_work"
            ownerId={work.id}
            documents={documents.documents}
            linkCandidates={documents.linkCandidates}
            canRead={documents.canRead}
            canManage={false}
            storageConfigured={documents.storageConfigured}
            projectId={projectId}
            suppressCardHeader
          />
        </details>
      ) : null}
    </MainAppSection>
  );
}

function WorkFigures({
  work,
  taxRatePercent,
  t,
  basis = true,
}: {
  work: PrivateWorkCard;
  taxRatePercent: string | null;
  t: Awaited<ReturnType<typeof getTranslations>>;
  basis?: boolean;
}) {
  const shown = displayAgreedVat({
    agreedNet: work.agreed,
    vatMode: work.vatMode,
    ratePercent: taxRatePercent,
  });
  return (
    <div className="grid min-w-0 gap-1">
      <Line label={t('net')} value={work.agreed} />
      {shown.known ? <Line label={t('tax')} value={shown.tax} /> : null}
      {shown.known ? <Line label={t('gross')} value={shown.gross} /> : null}
      {shown.known ? null : <p className="text-xs text-[var(--pf-text-muted)]">{t('taxUnknown')}</p>}
      <Line label={t('billedBasis')} value={work.billed} />
      <Line label={t('collectedBasis')} value={work.collected} />
      <Line label={t('openBasis')} value={work.open} />
      <Line label={t('unbilledBasis')} value={work.unbilled} />
      {basis ? <p className="pt-1 text-xs text-[var(--pf-text-muted)]">{t('amountsBasis')}</p> : null}
    </div>
  );
}

function WorkSummary({
  work,
  href,
  statusLabel,
  taxRatePercent,
  t,
}: {
  work: PrivateWorkCard;
  href: string;
  statusLabel: string;
  taxRatePercent: string | null;
  t: Awaited<ReturnType<typeof getTranslations>>;
}) {
  return (
    <Link href={href} className="grid min-w-0 gap-1 rounded-md border border-[var(--pf-border)] p-3 text-sm">
      <span className="break-words font-medium">{work.label}</span>
      <span className="text-[var(--pf-text-secondary)]">{statusLabel}</span>
      <WorkFigures work={work} taxRatePercent={taxRatePercent} t={t} basis={false} />
    </Link>
  );
}
