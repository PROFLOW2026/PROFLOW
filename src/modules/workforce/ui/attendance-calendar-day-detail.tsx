'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { loadAttendanceCalendarDayDetailAction } from '@/app/[locale]/(app)/workforce/attendance/day-detail-actions';
import { voidAttendanceDayAction } from '@/app/[locale]/(app)/workforce/attendance/actions';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { StatusBadge } from '@/components/ui/status-badge';
import { Link } from '@/shared/i18n/navigation';
import { formatAttendanceClockTime } from '@/modules/workforce/domain/format-attendance-clock';
import { formatWorkHoursValue } from '@/modules/workforce/domain/format-work-hours';
import type { AttendanceCalendarDayDetail } from '@/modules/workforce/application/attendance-calendar-day-detail';
import { AttendanceVoidDayButton } from './attendance-void-day-button';

interface OpenDayInput {
  readonly employeeId: string;
  readonly employeeName: string;
  readonly workDate: string;
}

interface AttendanceCalendarDayDetailContextValue {
  readonly openDay: (input: OpenDayInput) => void;
}

const AttendanceCalendarDayDetailContext =
  createContext<AttendanceCalendarDayDetailContextValue | null>(null);

export function useAttendanceCalendarDayDetail(): AttendanceCalendarDayDetailContextValue {
  const value = useContext(AttendanceCalendarDayDetailContext);
  if (!value) {
    throw new Error('AttendanceCalendarDayDetailProvider is required');
  }
  return value;
}

export function AttendanceCalendarDayDetailProvider({
  children,
  timeZone,
  yearMonth,
  canManage,
}: {
  readonly children: ReactNode;
  readonly timeZone: string;
  readonly yearMonth: string;
  readonly canManage: boolean;
}) {
  const t = useTranslations('workforce.attendance.dayDetail');
  const tAttendance = useTranslations('workforce.attendance');
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<OpenDayInput | null>(null);
  const [detail, setDetail] = useState<AttendanceCalendarDayDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  const openDay = useCallback((input: OpenDayInput) => {
    setSelection(input);
    setDetail(null);
    setError(false);
    setLoading(true);
    setOpen(true);
    void loadAttendanceCalendarDayDetailAction({
      employeeId: input.employeeId,
      workDate: input.workDate,
    }).then((result) => {
      if (!result.ok) {
        setError(true);
        setLoading(false);
        return;
      }
      setDetail(result.detail);
      setLoading(false);
    });
  }, []);

  const value = useMemo(() => ({ openDay }), [openDay]);

  const correctHref = selection
    ? `/workforce/attendance?employeeId=${selection.employeeId}&workDate=${selection.workDate}&update=1&month=${yearMonth}${
        detail?.dayId ? `&dayId=${detail.dayId}` : ''
      }`
    : '/workforce/attendance';
  const eventsHref =
    selection && detail?.dayId
      ? `/workforce/attendance?dayId=${detail.dayId}&employeeId=${selection.employeeId}&month=${yearMonth}`
      : null;

  const attendanceLabel = detail?.attendanceStatus
    ? tAttendance(`dayStatus.${detail.attendanceStatus}`)
    : detail?.outcome === 'not_worked'
      ? detail.absenceCompensation === 'paid'
        ? tAttendance('monthCalendar.absencePaid')
        : tAttendance('monthCalendar.absenceUnpaid')
      : detail?.outcome === 'worked'
        ? tAttendance('monthCalendar.worked')
        : t('noAttendance');

  const approvalLabel = detail
    ? tAttendance(`todayView.approval.${detail.approvalStatus}`)
    : null;

  return (
    <AttendanceCalendarDayDetailContext.Provider value={value}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent mobileSheet className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{t('title')}</DialogTitle>
            <DialogDescription>
              {selection ? `${selection.employeeName} · ${selection.workDate}` : t('title')}
            </DialogDescription>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-3">
            {loading ? (
              <p className="text-sm text-[var(--pf-text-secondary)]" aria-live="polite">
                {t('loading')}
              </p>
            ) : null}
            {error ? (
              <p className="text-sm text-[var(--pf-status-danger-fg)]">{t('loadError')}</p>
            ) : null}
            {detail ? (
              <dl className="grid grid-cols-1 gap-3 text-sm">
                <DetailRow label={t('employee')} value={detail.employeeName} />
                <DetailRow label={t('date')} value={detail.workDate} ltr />
                <div>
                  <dt className="text-xs text-[var(--pf-text-muted)]">{t('workplace')}</dt>
                  <dd className="mt-1">
                    {detail.workplaces.length > 0 ? (
                      <ul className="flex flex-col gap-1.5">
                        {detail.workplaces.map((line) => (
                          <li
                            key={line.key}
                            className="flex items-start justify-between gap-3 rounded-md border border-[var(--pf-border-default)] px-3 py-2"
                          >
                            <span className="min-w-0 break-words font-medium">{line.name}</span>
                            <span className="shrink-0 tabular-nums" dir="ltr">
                              {formatWorkHoursValue(line.hours)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : detail.unassigned ? (
                      <p>{t('unassigned')}</p>
                    ) : (
                      <p className="text-[var(--pf-text-muted)]">{t('noWorkplace')}</p>
                    )}
                  </dd>
                </div>
                <DetailRow
                  label={t('start')}
                  value={
                    detail.clockInAt
                      ? formatAttendanceClockTime(detail.clockInAt, locale, timeZone)
                      : t('notRecorded')
                  }
                  ltr
                />
                <DetailRow
                  label={t('end')}
                  value={
                    detail.clockOutAt
                      ? formatAttendanceClockTime(detail.clockOutAt, locale, timeZone)
                      : t('notRecorded')
                  }
                  ltr
                />
                <DetailRow
                  label={t('totalHours')}
                  value={
                    detail.totalHours != null ? formatWorkHoursValue(detail.totalHours) : t('notRecorded')
                  }
                  ltr
                />
                <div className="flex flex-wrap gap-2">
                  <StatusBadge
                    shape={
                      detail.attendanceStatus === 'void'
                        ? 'void'
                        : detail.attendanceStatus === 'complete'
                          ? 'completed'
                          : detail.attendanceStatus === 'open'
                            ? 'active'
                            : 'pending'
                    }
                    label={`${t('attendanceStatus')}: ${attendanceLabel}`}
                  />
                  {approvalLabel ? (
                    <StatusBadge
                      shape={detail.approvalStatus === 'approved' ? 'completed' : 'pending'}
                      label={`${t('approvalStatus')}: ${approvalLabel}`}
                    />
                  ) : null}
                </div>
              </dl>
            ) : null}
          </DialogBody>
          {detail && (canManage || eventsHref) ? (
            <DialogFooter>
              {eventsHref ? (
                <Button asChild variant="secondary" size="sm">
                  <Link href={eventsHref}>{t('events')}</Link>
                </Button>
              ) : null}
              {canManage && detail.attendanceStatus !== 'void' ? (
                <Button asChild variant="secondary" size="sm">
                  <Link href={correctHref}>{tAttendance('list.correct')}</Link>
                </Button>
              ) : null}
              {canManage && detail.dayId && detail.attendanceStatus !== 'void' ? (
                <AttendanceVoidDayButton dayId={detail.dayId} action={voidAttendanceDayAction} />
              ) : null}
            </DialogFooter>
          ) : canManage && selection && !loading && !error ? (
            <DialogFooter>
              <Button asChild variant="secondary" size="sm">
                <Link href={correctHref}>{tAttendance('list.correct')}</Link>
              </Button>
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>
    </AttendanceCalendarDayDetailContext.Provider>
  );
}

function DetailRow({
  label,
  value,
  ltr,
}: {
  readonly label: string;
  readonly value: string;
  readonly ltr?: boolean;
}) {
  return (
    <div>
      <dt className="text-xs text-[var(--pf-text-muted)]">{label}</dt>
      <dd className="mt-0.5 font-medium" dir={ltr ? 'ltr' : undefined}>
        {value}
      </dd>
    </div>
  );
}

export function AttendanceCalendarDayButton({
  employeeId,
  employeeName,
  workDate,
  className,
  title,
  children,
}: {
  readonly employeeId: string;
  readonly employeeName: string;
  readonly workDate: string;
  readonly className?: string;
  readonly title?: string;
  readonly children: ReactNode;
}) {
  const { openDay } = useAttendanceCalendarDayDetail();
  return (
    <button
      type="button"
      title={title}
      className={className}
      onClick={() => openDay({ employeeId, employeeName, workDate })}
    >
      {children}
    </button>
  );
}
