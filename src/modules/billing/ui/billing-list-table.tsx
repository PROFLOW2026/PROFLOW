'use client';

import { useTranslations } from 'next-intl';
import { MoneyText } from '@/components/patterns/money-text';
import { BillingNetPrimaryDisplay } from '@/components/patterns/billing-net-primary-display';
import { LegacyListTableShell, MainAppTableShell } from '@/components/patterns/main-app';
import { ResponsiveTable } from '@/components/patterns/responsive-table';
import { pressableCardLinkClassName, textNavLinkClassName } from '@/components/ui/pressable';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Link } from '@/shared/i18n/navigation';
import { cn } from '@/shared/ui/cn';
import { formatBusinessDate } from '@/shared/dates/format';
import type { BillingRecordSummary } from '@/modules/billing/domain/types';
import { BillingStatusBadge } from './billing-status-badge';

interface BillingListTableProps {
  records: readonly BillingRecordSummary[];
  locale: string;
  routeBase?: string;
  listKit?: boolean;
}

export function BillingListTable({
  records,
  locale,
  routeBase = '/billing',
  listKit = true,
}: BillingListTableProps) {
  const t = useTranslations('billing');
  const tKind = useTranslations('billing.kinds');

  if (records.length === 0) {
    return null;
  }

  const TableShell = listKit ? MainAppTableShell : LegacyListTableShell;

  return (
    <div data-pf-block="table" className="min-w-0 max-w-full">
    <ResponsiveTable
      items={records}
      getRowKey={(record) => record.id}
      desktop={
        <TableShell>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('list.project')}</TableHead>
                <TableHead>{t('list.contract')}</TableHead>
                <TableHead>{t('list.reference')}</TableHead>
                <TableHead>{t('list.kind')}</TableHead>
                <TableHead>{t('list.issueDate')}</TableHead>
                <TableHead numeric>{t('list.amount')}</TableHead>
                <TableHead numeric>{t('list.paid')}</TableHead>
                <TableHead numeric>{t('list.outstanding')}</TableHead>
                <TableHead>{t('list.status')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {records.map((record) => (
                <TableRow key={record.id}>
                  <TableCell className="max-w-[12rem] truncate">
                    <Link
                      href={`${routeBase}/${record.id}`}
                      className={cn(textNavLinkClassName, 'font-medium')}
                    >
                      {record.projectName ?? t('list.unknownProject')}
                    </Link>
                  </TableCell>
                  <TableCell className="max-w-[10rem] truncate">
                    {record.contractName ?? '-'}
                  </TableCell>
                  <TableCell className="max-w-[8rem] truncate">{record.reference ?? '-'}</TableCell>
                  <TableCell>
                    <span className="text-sm">{tKind(record.kind)}</span>
                  </TableCell>
                  <TableCell>
                    <span dir="ltr">{formatBusinessDate(record.issueDate, locale, 'short')}</span>
                  </TableCell>
                  <TableCell numeric>
                    <BillingNetPrimaryDisplay
                      netAmount={record.subtotalAmount ?? record.totalAmount}
                      grossAmount={record.totalAmount}
                      grossLabel={t('list.includingVat')}
                      netClassName="text-sm"
                    />
                  </TableCell>
                  <TableCell numeric>
                    <BillingNetPrimaryDisplay
                      netAmount={record.paidAmount}
                      grossAmount={record.paidGrossAmount ?? record.paidAmount}
                      grossLabel={t('list.includingVat')}
                      netClassName="text-sm"
                    />
                  </TableCell>
                  <TableCell numeric>
                    <MoneyText
                      value={record.outstandingGrossAmount ?? record.outstandingAmount}
                      className="text-sm font-semibold tabular-nums"
                      colorizeNegative
                    />
                  </TableCell>
                  <TableCell>
                    <BillingStatusBadge status={record.status} collectionStatus={record.collectionStatus} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableShell>
      }
      renderMobileCard={(record) => (
        <Link
          href={`${routeBase}/${record.id}`}
          className={cn(pressableCardLinkClassName, 'text-start')}
        >
          <div className="flex items-start justify-between gap-2">
            <span className="min-w-0 flex-1 truncate font-semibold">
              {record.projectName ?? t('list.unknownProject')}
            </span>
            <BillingStatusBadge
              className="shrink-0"
              status={record.status}
              collectionStatus={record.collectionStatus}
            />
          </div>
          <p className="mt-1 text-start text-sm text-[var(--pf-text-secondary)]">
            {record.reference ?? '-'}
            {record.contractName ? ` · ${record.contractName}` : ''}
            {' · '}
            {tKind(record.kind)}
            {' · '}
            <span dir="ltr">{formatBusinessDate(record.issueDate, locale, 'short')}</span>
          </p>
          <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-sm">
            <BillingNetPrimaryDisplay
              netAmount={record.subtotalAmount ?? record.totalAmount}
              grossAmount={record.totalAmount}
              grossLabel={t('list.includingVat')}
            />
            <span>
              {t('list.outstanding')}:{' '}
              <MoneyText
                value={record.outstandingGrossAmount ?? record.outstandingAmount}
                colorizeNegative
              />
            </span>
          </div>
        </Link>
      )}
    />
    </div>
  );
}
