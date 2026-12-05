import { getLocale, getTranslations } from 'next-intl/server';
import { intlDateTimeFormat } from '@/shared/i18n/intl-locale';
import { formatDecimalDisplay } from '@/shared/number/display';
import { AlertCircle, CheckCircle2, Clock, UserPlus } from 'lucide-react';
import { StatusBadge } from '@/components/ui/status-badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Link } from '@/shared/i18n/navigation';
import type { TodayAttendanceOverview } from '../application/attendance-owner-views';
import { WorkforcePeopleViewRoot } from './workforce-people-view-root';

interface AttendanceDailyRosterProps {
  readonly overview: TodayAttendanceOverview;
}

function formatStartTime(value: Date | null, locale: string): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  return intlDateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

function formatHours(hours: number | null, locale?: string): string {
  if (hours == null) return '—';
  return formatDecimalDisplay(hours, locale);
}

export async function AttendanceDailyRoster({ overview }: AttendanceDailyRosterProps) {
  const [t, locale] = await Promise.all([
    getTranslations('workforce.attendance'),
    getLocale(),
  ]);

  return (
    <WorkforcePeopleViewRoot className="gap-4">
    <section
      className="rounded-xl border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-4 shadow-sm"
      aria-label={t('dailyRoster.title')}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 data-pf-block="title" className="text-base font-semibold text-[var(--pf-text-primary)]">
            {t('dailyRoster.title')} ·{' '}
            <span className="font-normal text-[var(--pf-text-muted)]" dir="ltr">
              {overview.workDate}
            </span>
          </h2>
          <p className="mt-1 text-sm text-[var(--pf-text-secondary)]">{t('todayView.hint')}</p>
        </div>
        <Link
          href="/workforce/attendance/monthly"
          className="text-sm font-medium underline-offset-2 hover:underline"
        >
          {t('monthlyGrid.navLink')}
        </Link>
      </div>

      <div className="mt-3 flex flex-wrap gap-4 text-sm">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-5 w-5 flex-shrink-0 text-(--pf-lit-green-500)" />
          <span>
            <span className="font-semibold">{overview.reportedCount}</span> {t('dailyRoster.reported')}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <AlertCircle
            className={`h-5 w-5 flex-shrink-0 ${overview.missingCount > 0 ? 'text-(--pf-lit-red-500)' : 'text-(--pf-lit-green-500)'}`}
          />
          <span>
            <span className="font-semibold">{overview.missingCount}</span> {t('dailyRoster.notReported')}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Clock className="h-5 w-5 flex-shrink-0 text-(--pf-lit-amber-500)" />
          <span>
            <span className="font-semibold">{overview.awaitingCount}</span> {t('todayView.awaiting')}
          </span>
        </div>
      </div>

      <div data-pf-block="table" className="mt-4 min-w-0 max-w-full">
        {/* Keep compact one-row-per-employee layout; do not use global mobile card stacking. */}
        <Table layout="scroll">
          <TableHeader>
            <TableRow>
              <TableHead>{t('todayView.columns.employee')}</TableHead>
              <TableHead>{t('todayView.columns.project')}</TableHead>
              <TableHead>{t('todayView.columns.start')}</TableHead>
              <TableHead>{t('todayView.columns.hours')}</TableHead>
              <TableHead>{t('todayView.columns.approval')}</TableHead>
              <TableHead>{t('todayView.columns.action')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {overview.rows.map((row) => (
              <TableRow
                key={row.employeeId}
                className={
                  row.reported
                    ? undefined
                    : 'bg-(--pf-lit-red-50)/70 dark:bg-(--pf-lit-red-950)/20'
                }
              >
                <TableCell className="font-medium whitespace-nowrap">{row.employeeName}</TableCell>
                <TableCell className="text-[var(--pf-text-secondary)]">
                  {row.projectNames.length > 0
                    ? row.projectNames.join(', ')
                    : row.reported
                      ? t('todayView.noProject')
                      : '—'}
                </TableCell>
                <TableCell className="whitespace-nowrap" dir="ltr">
                  {formatStartTime(row.startTime, locale)}
                </TableCell>
                <TableCell className="whitespace-nowrap" dir="ltr">
                  {formatHours(row.hours, locale)}
                </TableCell>
                <TableCell>
                  <StatusBadge
                    shape={
                      row.approvalStatus === 'approved'
                        ? 'approved'
                        : row.approvalStatus === 'submitted'
                          ? 'pending'
                          : row.approvalStatus === 'missing'
                            ? 'cancelled'
                            : row.approvalStatus === 'awaiting'
                              ? 'onHold'
                              : 'draft'
                    }
                    label={t(`todayView.approval.${row.approvalStatus}`)}
                  />
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {row.dayId ? (
                    <Link
                      href={`/workforce/attendance?dayId=${row.dayId}&employeeId=${row.employeeId}`}
                      className="text-sm font-medium underline-offset-2 hover:underline"
                    >
                      {t('todayView.openDay')}
                    </Link>
                  ) : (
                    <Link
                      href={`/workforce/attendance?employeeId=${row.employeeId}&update=1&workDate=${overview.workDate}`}
                      className="inline-flex items-center gap-1 text-sm font-medium text-(--pf-lit-red-700) underline-offset-2 hover:underline dark:text-(--pf-lit-red-300)"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                      {t('dailyRoster.addAttendance')}
                    </Link>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </section>
    </WorkforcePeopleViewRoot>
  );
}
