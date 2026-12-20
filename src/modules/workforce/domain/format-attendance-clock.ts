import { intlDateTimeFormat } from '@/shared/i18n/intl-locale';

const DEFAULT_ATTENDANCE_TIME_ZONE = 'Asia/Jerusalem';

/** Clock time in the organization zone. Storage stays a UTC instant. */
export function formatAttendanceClockTime(
  value: Date | string | null | undefined,
  locale: string,
  timeZone: string | null | undefined,
): string {
  if (value == null || value === '') return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return intlDateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: timeZone?.trim() || DEFAULT_ATTENDANCE_TIME_ZONE,
  }).format(date);
}

export function formatAttendanceClockDateTime(
  value: Date | string | null | undefined,
  locale: string,
  timeZone: string | null | undefined,
): string {
  if (value == null || value === '') return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return intlDateTimeFormat(locale, {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone: timeZone?.trim() || DEFAULT_ATTENDANCE_TIME_ZONE,
  }).format(date);
}
