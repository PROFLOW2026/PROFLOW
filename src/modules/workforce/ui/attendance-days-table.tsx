import { getLocale, getTranslations } from 'next-intl/server';
import { Clock } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { StatusBadge } from '@/components/ui/status-badge';
import { MainAppTableShell } from '@/components/patterns/main-app';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AttendanceDayListItem } from '@/modules/workforce';
import { formatAttendanceClockTime } from '@/modules/workforce/domain/format-attendance-clock';
import { Link } from '@/shared/i18n/navigation';
import { WorkforcePeopleViewRoot } from './workforce-people-view-root';

interface AttendanceDaysTableProps {
  readonly days: readonly AttendanceDayListItem[];
  readonly timeZone: string;
}

function dayShape(status: AttendanceDayListItem['status']) {
  if (status === 'void') return 'void' as const;
  if (status === 'complete') return 'completed' as const;
  return 'active' as const;
}

export async function AttendanceDaysTable({ days, timeZone }: AttendanceDaysTableProps) {
  const [t, locale] = await Promise.all([
    getTranslations('workforce.attendance'),
    getLocale(),
  ]);

  if (days.length === 0) {
    return (
      <WorkforcePeopleViewRoot className="gap-4">
        <EmptyState
          icon={Clock}
          title={t('list.empty.title')}
          description={t('list.empty.description')}
        />
      </WorkforcePeopleViewRoot>
    );
  }

  return (
    <WorkforcePeopleViewRoot className="gap-4">
      <div data-pf-block="table" className="min-w-0 max-w-full">
        <MainAppTableShell>
          <Table layout="scroll">
            <TableHeader>
              <TableRow>
                <TableHead>{t('list.columns.date')}</TableHead>
                <TableHead>{t('list.columns.employee')}</TableHead>
                <TableHead>{t('list.columns.clockIn')}</TableHead>
                <TableHead>{t('list.columns.clockOut')}</TableHead>
                <TableHead>{t('list.columns.status')}</TableHead>
                <TableHead>{t('list.columns.events')}</TableHead>
                <TableHead className="text-end">{t('list.columns.actions')}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {days.map((day) => (
                <TableRow key={day.id}>
                  <TableCell>
                    <Link
                      href={`/workforce/attendance?dayId=${day.id}&employeeId=${day.employeeId}`}
                      className="font-medium text-[var(--pf-text-primary)] underline-offset-2 hover:underline"
                    >
                      {day.workDate}
                    </Link>
                  </TableCell>
                  <TableCell>{day.employeeName}</TableCell>
                  <TableCell className="whitespace-nowrap" dir="ltr">
                    {day.clockInAt ? formatAttendanceClockTime(day.clockInAt, locale, timeZone) : '—'}
                  </TableCell>
                  <TableCell className="whitespace-nowrap" dir="ltr">
                    {day.clockOutAt ? formatAttendanceClockTime(day.clockOutAt, locale, timeZone) : '—'}
                  </TableCell>
                  <TableCell>
                    <StatusBadge shape={dayShape(day.status)} label={t(`dayStatus.${day.status}`)} />
                  </TableCell>
                  <TableCell>{day.eventCount}</TableCell>
                  <TableCell className="text-end">
                    <Link
                      href={`/workforce/attendance?employeeId=${day.employeeId}&workDate=${day.workDate}&dayId=${day.id}&update=1`}
                      className="text-sm font-medium underline-offset-2 hover:underline"
                    >
                      {t('list.correct')}
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </MainAppTableShell>
      </div>
    </WorkforcePeopleViewRoot>
  );
}
