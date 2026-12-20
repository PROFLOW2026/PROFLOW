import { getLocale, getTranslations } from 'next-intl/server';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { rtlFlipClassName } from '@/shared/i18n/ltr-island';
import { Link } from '@/shared/i18n/navigation';
import { cn } from '@/shared/ui/cn';
import type { MonthlyAttendanceGrid, MonthlyCellKind } from '../application/attendance-owner-views';
import {
  ATTENDANCE_WEEKDAY_KEYS,
  sundayFirstMonthGrid,
} from '../domain/attendance-month-grid';
import { AttendanceMonthlyGridFilter } from './attendance-monthly-grid-filter';
import { WorkforcePeopleViewRoot } from './workforce-people-view-root';
import { resolveIntlLocale } from '@/shared/i18n/intl-locale';

interface AttendanceMonthlyGridProps {
  readonly grid: MonthlyAttendanceGrid;
  readonly employees: readonly { id: string; name: string }[];
  readonly selectedEmployeeId?: string;
  readonly missingOnly?: boolean;
  readonly selectedDay?: string;
}

const CELL_STYLES: Record<MonthlyCellKind, string> = {
  approved:
    'bg-(--pf-lit-green-100) text-(--pf-lit-green-800) border-(--pf-lit-green-200) dark:bg-(--pf-lit-green-900)/30 dark:text-(--pf-lit-green-300) dark:border-(--pf-lit-green-800)',
  pending:
    'bg-(--pf-lit-amber-100) text-(--pf-lit-amber-900) border-(--pf-lit-amber-200) dark:bg-(--pf-lit-amber-900)/30 dark:text-(--pf-lit-amber-200) dark:border-(--pf-lit-amber-700)',
  worked:
    'bg-(--pf-lit-emerald-50) text-(--pf-lit-emerald-800) border-(--pf-lit-emerald-200) dark:bg-(--pf-lit-emerald-900)/20 dark:text-(--pf-lit-emerald-300) dark:border-(--pf-lit-emerald-800)',
  absence:
    'bg-sky-100 text-sky-900 border-sky-200 dark:bg-sky-900/30 dark:text-sky-200 dark:border-sky-700',
  missing:
    'bg-(--pf-lit-red-100) text-(--pf-lit-red-800) border-(--pf-lit-red-300) dark:bg-(--pf-lit-red-900)/40 dark:text-(--pf-lit-red-200) dark:border-(--pf-lit-red-700) font-semibold',
  exempt:
    'bg-[var(--pf-bg-subtle)] text-[var(--pf-text-muted)] border-[var(--pf-border-default)]',
  dayOff:
    'bg-(--pf-lit-gray-100) text-(--pf-lit-gray-400) border-(--pf-lit-gray-200) dark:bg-(--pf-lit-gray-800)/50 dark:text-(--pf-lit-gray-500) dark:border-(--pf-lit-gray-700)',
  future: 'bg-[var(--pf-bg-subtle)] text-[var(--pf-text-muted)] border-[var(--pf-border-default)]',
  void: 'bg-(--pf-lit-gray-100) text-(--pf-lit-gray-400) border-(--pf-lit-gray-200) line-through dark:bg-(--pf-lit-gray-800)/50 dark:text-(--pf-lit-gray-500)',
};

function prevMonthStr(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  if (month === 1) return `${year! - 1}-12`;
  return `${year!}-${String(month! - 1).padStart(2, '0')}`;
}

function nextMonthStr(yearMonth: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  if (month === 12) return `${year! + 1}-01`;
  return `${year!}-${String(month! + 1).padStart(2, '0')}`;
}

function formatMonthTitle(yearMonth: string, locale: string): string {
  const [year, month] = yearMonth.split('-').map(Number);
  return new Intl.DateTimeFormat(resolveIntlLocale(locale), { month: 'long', year: 'numeric' }).format(
    new Date(year!, month! - 1, 1),
  );
}

function monthlyHref(input: {
  yearMonth: string;
  employeeId?: string;
  missingOnly?: boolean;
  day?: string;
}): string {
  const params = new URLSearchParams();
  params.set('month', input.yearMonth);
  if (input.employeeId) params.set('employeeId', input.employeeId);
  if (input.missingOnly) params.set('missingOnly', '1');
  if (input.day) params.set('day', input.day);
  return `/workforce/attendance/monthly?${params.toString()}`;
}

export async function AttendanceMonthlyGrid({
  grid,
  employees,
  selectedEmployeeId,
  missingOnly,
  selectedDay,
}: AttendanceMonthlyGridProps) {
  const [t, tWeekdays, locale] = await Promise.all([
    getTranslations('workforce.attendance.monthlyGrid'),
    getTranslations('workforce.time.weekdays'),
    getLocale(),
  ]);
  const prevMonth = prevMonthStr(grid.yearMonth);
  const nextMonth = nextMonthStr(grid.yearMonth);
  const monthGrid = sundayFirstMonthGrid(grid.yearMonth);

  return (
    <WorkforcePeopleViewRoot className="gap-4">
    <section className="flex flex-col gap-4">
      <AttendanceMonthlyGridFilter
        yearMonth={grid.yearMonth}
        employees={employees}
        selectedEmployeeId={selectedEmployeeId ?? null}
        missingOnly={Boolean(missingOnly)}
        labels={{
          employee: t('employee'),
          allEmployees: t('allEmployees'),
          missingOnly: t('missingOnly'),
          apply: t('apply'),
        }}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <Link
            href={monthlyHref({ yearMonth: prevMonth, employeeId: selectedEmployeeId, missingOnly })}
            className="inline-flex size-11 items-center justify-center rounded-md border border-[var(--pf-border-default)]"
            scroll={false}
            aria-label={t('prevMonth')}
          >
            <ChevronLeft className={rtlFlipClassName('size-4')} />
          </Link>
          <span className="min-w-0 text-center text-sm font-medium sm:min-w-[10rem]">{formatMonthTitle(grid.yearMonth, locale)}</span>
          <Link
            href={monthlyHref({ yearMonth: nextMonth, employeeId: selectedEmployeeId, missingOnly })}
            className="inline-flex size-11 items-center justify-center rounded-md border border-[var(--pf-border-default)]"
            scroll={false}
            aria-label={t('nextMonth')}
          >
            <ChevronRight className={rtlFlipClassName('size-4')} />
          </Link>
        </div>
        <div className="flex flex-wrap gap-3 text-xs text-[var(--pf-text-muted)]">
          <Legend color="bg-(--pf-lit-green-100) dark:bg-(--pf-lit-green-900)/30" label={t('legend.approved')} />
          <Legend color="bg-(--pf-lit-amber-100) dark:bg-(--pf-lit-amber-900)/30" label={t('legend.pending')} />
          <Legend color="bg-(--pf-lit-red-100) dark:bg-(--pf-lit-red-900)/40" label={t('legend.missing')} />
          <Legend color="bg-(--pf-lit-gray-100) dark:bg-(--pf-lit-gray-800)/50" label={t('legend.dayOff')} />
        </div>
      </div>

      {grid.rows.length === 0 ? (
        <p className="text-sm text-[var(--pf-text-secondary)]">{t('empty')}</p>
      ) : (
        <>
        <div className="flex min-h-0 min-w-0 flex-col content-start gap-2 md:hidden">
          {grid.rows.map((row) => (
            <article
              key={row.employeeId}
              className="h-auto min-h-0 min-w-0 rounded-xl border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-3"
            >
              <div className="mb-2 font-medium">{row.employeeName}</div>
              {row.missingCount > 0 ? (
                <div className="mb-2 text-xs text-(--pf-lit-red-600) dark:text-(--pf-lit-red-400)">
                  {t('missingCount', { count: row.missingCount })}
                </div>
              ) : null}
              <div className="grid grid-cols-7 gap-1">
                {ATTENDANCE_WEEKDAY_KEYS.map((key) => (
                  <div
                    key={key}
                    className="py-0.5 text-center text-[10px] font-medium text-[var(--pf-text-muted)]"
                  >
                    {tWeekdays(key)}
                  </div>
                ))}
                {Array.from({ length: monthGrid.leadingEmpty }, (_, index) => (
                  <div key={`lead-${row.employeeId}-${index}`} className="min-h-11" />
                ))}
                {row.cells.map((cell) => {
                  const title = [
                    cell.workDate,
                    t(`legend.${cell.kind}`),
                    cell.projectNames.length > 0 ? cell.projectNames.join(', ') : null,
                    cell.hours != null ? `${cell.hours}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <Link
                      key={cell.workDate}
                      href={cellHref(grid.yearMonth, row.employeeId, cell)}
                      title={title}
                      className={cn(
                        'flex min-h-11 min-w-0 flex-col items-center justify-center rounded border text-xs leading-tight',
                        CELL_STYLES[cell.kind],
                        selectedDay === cell.workDate && 'ring-2 ring-[var(--pf-action-primary)]',
                      )}
                    >
                      <span dir="ltr">{Number(cell.workDate.slice(8, 10))}</span>
                      <span>{cell.kind === 'missing' ? '!' : cell.hours != null ? Math.round(cell.hours) : ''}</span>
                    </Link>
                  );
                })}
                {Array.from({ length: monthGrid.trailingEmpty }, (_, index) => (
                  <div key={`trail-${row.employeeId}-${index}`} className="min-h-11" />
                ))}
              </div>
            </article>
          ))}
        </div>
        <div
          data-pf-block="table"
          data-pf-table-scroll=""
          className="hidden min-w-0 max-w-full overflow-x-auto rounded-xl border border-[var(--pf-border-default)] md:block"
        >
          <table className="min-w-max border-collapse text-xs">
            <thead>
              <tr className="bg-[var(--pf-bg-subtle)]">
                <th className="sticky start-0 z-10 bg-[var(--pf-bg-subtle)] px-2 py-2 text-start font-medium">
                  {t('employee')}
                </th>
                {grid.days.map((day) => (
                  <th key={day} className="px-1 py-2 text-center font-medium" dir="ltr">
                    {Number(day.slice(8, 10))}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((row) => (
                <tr key={row.employeeId} className="border-t border-[var(--pf-border-default)]">
                  <td className="sticky start-0 z-10 bg-[var(--pf-bg-surface)] whitespace-nowrap px-2 py-1 font-medium">
                    <div>{row.employeeName}</div>
                    {row.missingCount > 0 ? (
                      <div className="text-[10px] text-(--pf-lit-red-600) dark:text-(--pf-lit-red-400)">
                        {t('missingCount', { count: row.missingCount })}
                      </div>
                    ) : null}
                  </td>
                  {row.cells.map((cell) => {
                    const href =
                      cell.dayId
                        ? `/workforce/attendance?dayId=${cell.dayId}&employeeId=${row.employeeId}&month=${grid.yearMonth}`
                        : `/workforce/attendance?employeeId=${row.employeeId}&workDate=${cell.workDate}&update=1&month=${grid.yearMonth}`;
                    const title = [
                      cell.workDate,
                      t(`legend.${cell.kind}`),
                      cell.projectNames.length > 0 ? cell.projectNames.join(', ') : null,
                      cell.hours != null ? `${cell.hours}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ');
                    return (
                      <td key={cell.workDate} className="p-0.5">
                        <Link
                          href={href}
                          title={title}
                          className={cn(
                            'flex h-8 w-8 items-center justify-center rounded border',
                            CELL_STYLES[cell.kind],
                            selectedDay === cell.workDate && 'ring-2 ring-[var(--pf-action-primary)]',
                          )}
                        >
                          {cell.kind === 'missing' ? '!' : cell.hours != null ? Math.round(cell.hours) : ''}
                        </Link>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        </>
      )}
    </section>
    </WorkforcePeopleViewRoot>
  );
}

function cellHref(
  yearMonth: string,
  employeeId: string,
  cell: { dayId: string | null; workDate: string },
): string {
  return cell.dayId
    ? `/workforce/attendance?dayId=${cell.dayId}&employeeId=${employeeId}&month=${yearMonth}`
    : `/workforce/attendance?employeeId=${employeeId}&workDate=${cell.workDate}&update=1&month=${yearMonth}`;
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <span className={cn('inline-block h-3 w-3 rounded-sm border', color)} />
      {label}
    </span>
  );
}
