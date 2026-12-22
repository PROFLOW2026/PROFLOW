import { getLocale, getTranslations } from 'next-intl/server';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { rtlFlipClassName } from '@/shared/i18n/ltr-island';
import { Link } from '@/shared/i18n/navigation';
import { cn } from '@/shared/ui/cn';
import { AttendanceCalendarDayButton } from './attendance-calendar-day-detail';
import type { AttendanceDayListItem } from '@/modules/workforce';
import type { AttendanceOutcomeListItem } from '@/modules/workforce/application/attendance-outcomes';
import type { BusinessDate } from '@/shared/dates';
import type { EmploymentRange } from '@/modules/workforce/domain/employment-active-range';
import { isWithinEmploymentRange } from '@/modules/workforce/domain/employment-active-range';
import { resolveIntlLocale } from '@/shared/i18n/intl-locale';

interface AttendanceMonthCalendarProps {
  readonly employeeId: string;
  readonly employeeName: string;
  readonly yearMonth: string;
  readonly attendanceDays: readonly AttendanceDayListItem[];
  readonly attendanceOutcomes: readonly AttendanceOutcomeListItem[];
  readonly employmentRange: EmploymentRange;
  readonly defaultWeekdays: readonly number[];
  readonly today: string;
  /** When false (owner_manager), missing workdays are not flagged. */
  readonly attendanceRequired?: boolean;
}

type DayStatus =
  | 'not_applicable'
  | 'nonWorkday'
  | 'outcome_worked'
  | 'outcome_absence_paid'
  | 'outcome_absence_unpaid'
  | 'complete'
  | 'open'
  | 'void'
  | 'missing'
  | 'exempt'
  | 'future';

function getDaysInMonth(yearMonth: string): number {
  const [year, month] = yearMonth.split('-').map(Number);
  return new Date(year!, month!, 0).getDate();
}

function getFirstDayOfWeek(yearMonth: string): number {
  const [year, month] = yearMonth.split('-').map(Number);
  return new Date(year!, month! - 1, 1).getDay();
}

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
  const date = new Date(year!, month! - 1, 1);
  return new Intl.DateTimeFormat(resolveIntlLocale(locale), { month: 'long', year: 'numeric' }).format(date);
}

function getDayStatus(
  dateStr: BusinessDate,
  today: string,
  isWorkday: boolean,
  employmentRange: EmploymentRange,
  dayMap: Map<string, AttendanceDayListItem>,
  outcomeMap: Map<string, AttendanceOutcomeListItem>,
  attendanceRequired: boolean,
): DayStatus {
  if (!isWithinEmploymentRange(dateStr, employmentRange)) {
    return 'not_applicable';
  }
  const recordEarly = dayMap.get(dateStr);
  const outcomeEarly = outcomeMap.get(dateStr);
  if (!isWorkday && !recordEarly && !outcomeEarly) return 'nonWorkday';

  const outcome = outcomeEarly ?? outcomeMap.get(dateStr);
  if (outcome) {
    if (outcome.outcome === 'worked') return 'outcome_worked';
    if (outcome.absenceCompensation === 'paid') return 'outcome_absence_paid';
    return 'outcome_absence_unpaid';
  }

  const record = recordEarly ?? dayMap.get(dateStr);
  if (record) {
    if (record.status === 'void') return 'void';
    if (record.status === 'complete') return 'complete';
    return 'open';
  }

  if (dateStr > today) return 'future';
  if (!isWorkday || !attendanceRequired) return 'exempt';
  return 'missing';
}

const DAY_CELL_STYLES: Record<DayStatus, string> = {
  outcome_worked:
    'bg-(--pf-lit-green-100) text-(--pf-lit-green-800) dark:bg-(--pf-lit-green-900)/30 dark:text-(--pf-lit-green-300) border-(--pf-lit-green-200) dark:border-(--pf-lit-green-800)',
  outcome_absence_paid:
    'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300 border-sky-200 dark:border-sky-800',
  outcome_absence_unpaid:
    'bg-orange-100 text-orange-800 dark:bg-orange-900/30 dark:text-orange-300 border-orange-200 dark:border-orange-800',
  complete:
    'bg-(--pf-lit-emerald-100) text-(--pf-lit-emerald-800) dark:bg-(--pf-lit-emerald-900)/30 dark:text-(--pf-lit-emerald-300) border-(--pf-lit-emerald-200) dark:border-(--pf-lit-emerald-800)',
  open:
    'bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-300 border-yellow-200 dark:border-yellow-700',
  void:
    'bg-(--pf-lit-gray-100) text-(--pf-lit-gray-400) dark:bg-(--pf-lit-gray-800)/50 dark:text-(--pf-lit-gray-500) border-(--pf-lit-gray-200) dark:border-(--pf-lit-gray-700) line-through',
  missing:
    'bg-(--pf-lit-red-50) text-(--pf-lit-red-700) dark:bg-(--pf-lit-red-900)/20 dark:text-(--pf-lit-red-400) border-(--pf-lit-red-200) dark:border-(--pf-lit-red-800)',
  exempt: 'bg-[var(--pf-bg-subtle)] text-[var(--pf-text-muted)] border-[var(--pf-border-default)]',
  future: 'bg-[var(--pf-bg-subtle)] text-[var(--pf-text-muted)] border-[var(--pf-border-default)]',
  nonWorkday: 'bg-transparent text-[var(--pf-text-muted)] border-transparent opacity-40',
  not_applicable:
    'bg-[var(--pf-bg-muted)] text-[var(--pf-text-muted)] border-[var(--pf-border-default)] opacity-60',
};

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export async function AttendanceMonthCalendar({
  employeeId,
  employeeName,
  yearMonth,
  attendanceDays,
  attendanceOutcomes,
  employmentRange,
  defaultWeekdays,
  today,
  attendanceRequired = true,
}: AttendanceMonthCalendarProps) {
  const [t, tWeekdays, locale] = await Promise.all([
    getTranslations('workforce.attendance.monthCalendar'),
    getTranslations('workforce.time.weekdays'),
    getLocale(),
  ]);
  const weekdayHeaders = WEEKDAY_KEYS.map((key) => tWeekdays(key));

  const daysInMonth = getDaysInMonth(yearMonth);
  const firstDayOfWeek = getFirstDayOfWeek(yearMonth);
  const workdaySet = new Set(defaultWeekdays);

  const dayMap = new Map<string, AttendanceDayListItem>();
  for (const day of attendanceDays) {
    if (day.workDate.startsWith(yearMonth)) {
      dayMap.set(day.workDate, day);
    }
  }

  const outcomeMap = new Map<string, AttendanceOutcomeListItem>();
  for (const outcome of attendanceOutcomes) {
    outcomeMap.set(outcome.workDate, outcome);
  }

  const prevMonth = prevMonthStr(yearMonth);
  const nextMonth = nextMonthStr(yearMonth);
  const [yearNum, monthNum] = yearMonth.split('-').map(Number);
  const monthTitle = formatMonthTitle(yearMonth, locale);

  const cells: Array<{ day: number | null; dateStr: BusinessDate | null; status: DayStatus | null }> =
    [];
  for (let i = 0; i < firstDayOfWeek; i++) {
    cells.push({ day: null, dateStr: null, status: null });
  }
  for (let day = 1; day <= daysInMonth; day++) {
    const dayStr = String(day).padStart(2, '0');
    const dateStr = `${yearMonth}-${dayStr}` as BusinessDate;
    const dayOfWeek = new Date(yearNum!, monthNum! - 1, day).getDay();
    const isWorkday = workdaySet.has(dayOfWeek);
    const status = getDayStatus(
      dateStr,
      today,
      isWorkday,
      employmentRange,
      dayMap,
      outcomeMap,
      attendanceRequired,
    );
    cells.push({ day, dateStr, status });
  }

  while (cells.length % 7 !== 0) {
    cells.push({ day: null, dateStr: null, status: null });
  }

  return (
    <div className="rounded-xl border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-4 shadow-sm">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-[var(--pf-text-primary)]">{t('title')}</h3>
          <p className="truncate text-sm text-[var(--pf-text-muted)]">{employeeName}</p>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-end">
          <Link
            href={`/workforce/attendance?employeeId=${employeeId}&month=${prevMonth}`}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-[var(--pf-border-default)] text-[var(--pf-text-secondary)] transition-colors hover:bg-[var(--pf-bg-subtle)] sm:size-11"
            scroll={false}
            aria-label={t('prevMonth')}
          >
            <ChevronLeft className={rtlFlipClassName('size-4')} />
          </Link>
          <span className="min-w-0 flex-1 truncate text-center text-sm font-medium text-[var(--pf-text-primary)] sm:min-w-[10rem] sm:flex-none">
            {monthTitle}
          </span>
          <Link
            href={`/workforce/attendance?employeeId=${employeeId}&month=${nextMonth}`}
            className="inline-flex size-9 shrink-0 items-center justify-center rounded-md border border-[var(--pf-border-default)] text-[var(--pf-text-secondary)] transition-colors hover:bg-[var(--pf-bg-subtle)] sm:size-11"
            scroll={false}
            aria-label={t('nextMonth')}
          >
            <ChevronRight className={rtlFlipClassName('size-4')} />
          </Link>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-x-3 gap-y-2 text-xs">
        <LegendItem color="bg-(--pf-lit-green-100) dark:bg-(--pf-lit-green-900)/30" label={t('worked')} />
        <LegendItem color="bg-sky-100 dark:bg-sky-900/30" label={t('absencePaid')} />
        <LegendItem color="bg-orange-100 dark:bg-orange-900/30" label={t('absenceUnpaid')} />
        <LegendItem color="bg-(--pf-lit-emerald-100) dark:bg-(--pf-lit-emerald-900)/30" label={t('approved')} />
        <LegendItem color="bg-yellow-100 dark:bg-yellow-900/30" label={t('pending')} />
        <LegendItem color="bg-(--pf-lit-red-50) dark:bg-(--pf-lit-red-900)/20" label={t('missing')} />
        <LegendItem color="bg-[var(--pf-bg-muted)]" label={t('notApplicable')} />
      </div>

      <div className="grid grid-cols-7 gap-1">
        {weekdayHeaders.map((hdr, i) => (
          <div
            key={i}
            className={cn(
              'py-1 text-center text-xs font-medium',
              workdaySet.has(i)
                ? 'text-[var(--pf-text-secondary)]'
                : 'text-[var(--pf-text-muted)] opacity-40',
            )}
          >
            {hdr}
          </div>
        ))}

        {cells.map((cell, idx) => {
          if (!cell.day || !cell.dateStr || !cell.status) {
            return <div key={idx} className="aspect-square" />;
          }

          const isToday = cell.dateStr === today;
          const statusLabel = t(`status.${cell.status}`);
          const showStatusText =
            cell.status !== 'not_applicable' && cell.status !== 'nonWorkday';

          const cellContent = (
            <div
              className={cn(
                'relative flex aspect-square flex-col items-center justify-center rounded-md border px-0.5 text-center text-[10px] font-medium leading-tight transition-opacity',
                DAY_CELL_STYLES[cell.status],
                isToday && 'ring-2 ring-[var(--pf-action-primary)] ring-offset-1',
              )}
              title={statusLabel}
            >
              <span className="text-xs">{cell.day}</span>
              {/* Desktop keeps status text; mobile relies on color + legend + title tooltip */}
              {showStatusText ? (
                <span className="mt-0.5 hidden max-w-full line-clamp-2 text-[9px] font-normal opacity-90 md:block">
                  {statusLabel}
                </span>
              ) : null}
            </div>
          );

          if (cell.status === 'not_applicable') {
            return <div key={idx}>{cellContent}</div>;
          }

          return (
            <AttendanceCalendarDayButton
              key={idx}
              employeeId={employeeId}
              employeeName={employeeName}
              workDate={cell.dateStr}
              className="block w-full hover:opacity-80"
              title={statusLabel}
            >
              {cellContent}
            </AttendanceCalendarDayButton>
          );
        })}
      </div>
    </div>
  );
}

function LegendItem({ color, label }: { color: string; label: string }) {
  return (
    <span className="flex items-center gap-1 text-[var(--pf-text-muted)]">
      <span className={cn('inline-block h-3 w-3 rounded-sm border', color)} />
      {label}
    </span>
  );
}
