import { getLocale, getTranslations } from 'next-intl/server';
import { Receipt } from 'lucide-react';
import { MoneyText } from '@/components/patterns/money-text';
import { BillingNetPrimaryDisplay } from '@/components/patterns/billing-net-primary-display';
import { ResponsiveTable } from '@/components/patterns/responsive-table';
import { Button } from '@/components/ui/button';
import { MainAppSection, MainAppTableShell } from '@/components/patterns/main-app';
import { EmptyState } from '@/components/ui/empty-state';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  loadProjectBillingTabPayload,
} from '@/modules/billing';
import { withOrgContext } from '@/shared/auth/session';
import { PrefetchOnIntentLink } from '@/components/ui/prefetch-on-intent-link';
import { Link } from '@/shared/i18n/navigation';
import { formatBusinessDate } from '@/shared/dates/format';
import { subtractMoney } from '@/shared/money';
import { BillingStatusBadge } from './billing-status-badge';
import { PaymentHistoryTable } from './payment-history-panel';
import { pressableCardLinkClassName, textNavLinkClassName } from '@/components/ui/pressable';
import { cn } from '@/shared/ui/cn';

interface ProjectBillingPanelProps {
  projectId: string;
  contractId?: string | null;
}

export async function ProjectBillingPanel({ projectId, contractId }: ProjectBillingPanelProps) {
  const t = await getTranslations('billing');
  const tFinancial = await getTranslations('financial');
  const locale = await getLocale();

  const { position, records, unbilledChanges, canManage, payments, contracts } =
    await withOrgContext((context) =>
      loadProjectBillingTabPayload(context, projectId, contractId),
    );

  const selectedContractId = contractId ?? null;
  const newBillingHref = selectedContractId
    ? `/billing/new?projectId=${projectId}&contractId=${selectedContractId}`
    : `/billing/new?projectId=${projectId}`;

  const billedVat = subtractMoney(position.invoiced, position.netInvoiced);

  return (
    <div className="flex w-full min-w-0 flex-col gap-4">
      <p className="text-xs text-[var(--pf-text-muted)]">{t('statutoryDisclosure')}</p>
      {contracts.length > 1 ? (
        <nav data-pf-slot="tabs-list" className="flex min-w-0 flex-wrap gap-2" aria-label={t('list.contract')}>
          <PrefetchOnIntentLink
            data-pf-slot="tab" href={`/projects/${projectId}?tab=billing`}
            className={
              !selectedContractId
                ? 'rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-muted)] px-3 py-2 text-sm font-medium'
                : 'rounded-md border border-transparent px-3 py-2 text-sm text-[var(--pf-text-secondary)]'
            }
          >
            {t('list.allContracts')}
          </PrefetchOnIntentLink>
          {contracts.map((contract) => {
            const href = `/projects/${projectId}?tab=billing&contractId=${contract.id}`;
            const selected = selectedContractId === contract.id;
            return (
              <PrefetchOnIntentLink
                key={contract.id}
                data-pf-slot="tab" href={href}
                className={
                  selected
                    ? 'rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-muted)] px-3 py-2 text-sm font-medium'
                    : 'rounded-md border border-transparent px-3 py-2 text-sm text-[var(--pf-text-secondary)]'
                }
              >
                {contract.name ??
                  contract.contractNumber ??
                  (contract.isPrimary ? t('form.contractPrimary') : contract.id.slice(0, 8))}
              </PrefetchOnIntentLink>
            );
          })}
        </nav>
      ) : null}
      <MainAppSection title={t('panel.positionTitle')} className="w-full min-w-0">
        <div data-pf-slot="kpi-grid" className="grid min-w-0 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div data-pf-slot="kpi-card" className="min-w-0 text-start">
            <p className="text-xs text-[var(--pf-text-muted)]">{tFinancial('invoiced')}</p>
            <BillingNetPrimaryDisplay
              netAmount={position.netInvoiced}
              grossAmount={position.invoiced}
              netLabel={t('list.beforeVat')}
              grossLabel={t('list.includingVat')}
              netClassName="text-lg"
            />
          </div>
          <div data-pf-slot="kpi-card" className="min-w-0 text-start">
            <p className="text-xs text-[var(--pf-text-muted)]">{tFinancial('kpis.billedVat')}</p>
            <p className="text-lg font-semibold">
              <MoneyText value={billedVat} />
            </p>
          </div>
          <div data-pf-slot="kpi-card" className="min-w-0 text-start">
            <p className="text-xs text-[var(--pf-text-muted)]">{tFinancial('kpis.billedGross')}</p>
            <p className="text-lg font-semibold">
              <MoneyText value={position.invoiced} />
            </p>
            <p className="text-xs text-[var(--pf-text-secondary)]">{tFinancial('kpis.billedGrossHint')}</p>
          </div>
          <div data-pf-slot="kpi-card" className="min-w-0 text-start">
            <p className="text-xs text-[var(--pf-text-muted)]">{tFinancial('paid')}</p>
            <p className="text-lg font-semibold">
              <MoneyText value={position.paid} />
            </p>
            <p className="text-xs text-[var(--pf-text-secondary)]">{tFinancial('kpis.paidHint')}</p>
          </div>
          <div data-pf-slot="kpi-card" className="min-w-0 text-start">
            <p className="text-xs text-[var(--pf-text-muted)]">{tFinancial('outstanding')}</p>
            <p className="text-lg font-semibold">
              <MoneyText value={position.outstanding} colorizeNegative />
            </p>
            <p className="text-xs text-[var(--pf-text-secondary)]">{tFinancial('kpis.outstandingHint')}</p>
          </div>
          <p className="sm:col-span-2 lg:col-span-3 text-start text-xs text-[var(--pf-text-secondary)]">
            {t('panel.integrityHint')}
          </p>
        </div>
      </MainAppSection>

      {unbilledChanges.length > 0 ? (
        <MainAppSection title={t('panel.unbilledChangesTitle')} className="w-full min-w-0">
            <ul className="flex flex-col gap-2 text-sm">
              {unbilledChanges.map((change) => (
                <li
                  key={change.id}
                  className="flex min-h-11 min-w-0 items-center justify-between gap-2 text-start"
                >
                  <span className="min-w-0 truncate" dir="ltr">
                    {change.reference ?? change.id.slice(0, 8)}
                  </span>
                  <MoneyText value={change.amount} />
                </li>
              ))}
            </ul>
        </MainAppSection>
      ) : null}

      {records.length === 0 ? (
        <EmptyState
          icon={Receipt}
          title={t('panel.emptyTitle')}
          description={t('panel.emptyBody')}
          action={
            canManage ? (
              <Button asChild>
                <Link href={newBillingHref}>{t('panel.emptyAction')}</Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <MainAppSection
          title={t('panel.recordsTitle')}
          className="w-full min-w-0 gap-3"
          actions={
            canManage ? (
              <Button asChild size="sm" variant="secondary" className="min-h-11 max-w-full md:min-h-8">
                <Link href={newBillingHref}>{t('panel.addBilling')}</Link>
              </Button>
            ) : undefined
          }
        >
            <ResponsiveTable
              items={records}
              getRowKey={(record) => record.id}
              desktop={
                <div data-pf-block="table" className="min-w-0 max-w-full">
                <MainAppTableShell>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('list.issueDate')}</TableHead>
                        <TableHead>{t('list.kind')}</TableHead>
                        <TableHead>{t('list.contract')}</TableHead>
                        <TableHead numeric>{t('list.amount')}</TableHead>
                        <TableHead numeric>{t('list.outstanding')}</TableHead>
                        <TableHead>{t('list.status')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {records.map((record) => (
                        <TableRow key={record.id}>
                          <TableCell>
                            <Link href={`/billing/${record.id}`} className={textNavLinkClassName}>
                              <span dir="ltr">{formatBusinessDate(record.issueDate, locale)}</span>
                            </Link>
                          </TableCell>
                          <TableCell>{t(`kinds.${record.kind}`)}</TableCell>
                          <TableCell className="max-w-[8rem] truncate">
                            {record.contractName ?? '-'}
                          </TableCell>
                          <TableCell numeric>
                            <BillingNetPrimaryDisplay
                              netAmount={record.subtotalAmount ?? record.totalAmount}
                              grossAmount={record.totalAmount}
                              netLabel={t('list.beforeVat')}
                              grossLabel={t('list.includingVat')}
                            />
                          </TableCell>
                          <TableCell numeric>
                            <MoneyText
                              value={record.outstandingGrossAmount ?? record.outstandingAmount}
                              className="font-semibold tabular-nums"
                              colorizeNegative
                            />
                          </TableCell>
                          <TableCell>
                            <BillingStatusBadge
                              status={record.status}
                              collectionStatus={record.collectionStatus}
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </MainAppTableShell>
                </div>
              }
              renderMobileCard={(record) => (
                <Link
                  href={`/billing/${record.id}`}
                  className={cn(pressableCardLinkClassName, 'text-start')}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="min-w-0 flex-1 font-semibold" dir="ltr">
                      {formatBusinessDate(record.issueDate, locale)}
                    </span>
                    <BillingStatusBadge
                      className="shrink-0"
                      status={record.status}
                      collectionStatus={record.collectionStatus}
                    />
                  </div>
                  <p className="mt-1 text-sm text-[var(--pf-text-secondary)]">
                    {t(`kinds.${record.kind}`)}
                    {record.contractName ? ` · ${record.contractName}` : ''}
                  </p>
                  <div className="mt-2">
                    <BillingNetPrimaryDisplay
                      netAmount={record.subtotalAmount ?? record.totalAmount}
                      grossAmount={record.totalAmount}
                      netLabel={t('list.beforeVat')}
                      grossLabel={t('list.includingVat')}
                    />
                    <p className="mt-1 text-sm text-[var(--pf-text-secondary)]">
                      {t('list.outstanding')}:{' '}
                      <MoneyText
                        value={record.outstandingGrossAmount ?? record.outstandingAmount}
                        className="inline font-semibold"
                        colorizeNegative
                      />
                    </p>
                  </div>
                </Link>
              )}
              mobileListClassName="px-3 pb-3 sm:px-4 sm:pb-4"
            />
        </MainAppSection>
      )}

      {payments.length > 0 ? (
        <MainAppSection
          title={t('paymentHistory.title')}
          description={t('paymentHistory.subtitle')}
          className="w-full min-w-0 gap-3"
        >
          <PaymentHistoryTable rows={payments} locale={locale} hideProject />
        </MainAppSection>
      ) : null}
    </div>
  );
}
