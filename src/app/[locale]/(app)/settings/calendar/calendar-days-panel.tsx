'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { saveCalendarDayAction, deleteCalendarDayAction } from '@/modules/tenancy/application/calendar-days';

export function CalendarDaysPanel({
  days,
}: {
  readonly days: readonly { id: string; calendarDate: string; kind: string; name: string }[];
}) {
  const t = useTranslations('settings.calendar');
  const [pending, startTransition] = useTransition();
  const [date, setDate] = useState('');
  const [name, setName] = useState('');
  const [kind, setKind] = useState('holiday');

  return (
    <div className="flex w-full min-w-0 max-w-full flex-col gap-4">
      <p className="text-sm text-[var(--pf-text-secondary)]">{t('pastUnchanged')}</p>
      <form
        className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap"
        onSubmit={(event) => {
          event.preventDefault();
          startTransition(async () => {
            await saveCalendarDayAction({ calendarDate: date, kind, name });
          });
        }}
      >
        <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} required />
        <Input value={name} onChange={(event) => setName(event.target.value)} required placeholder={t('name')} />
        <select
          className="min-h-11 rounded-md border border-[var(--pf-border-default)] px-3"
          value={kind}
          onChange={(event) => setKind(event.target.value)}
        >
          <option value="holiday">{t('holiday')}</option>
          <option value="non_working">{t('nonWorking')}</option>
          <option value="working_override">{t('workingOverride')}</option>
        </select>
        <Button type="submit" disabled={pending}>
          {pending ? t('saving') : t('save')}
        </Button>
      </form>
      <ul className="flex min-w-0 flex-col gap-2">
        {days.map((day) => (
          <li key={day.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-sm">
            <span>
              {day.calendarDate} · {day.name}
            </span>
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => {
                startTransition(async () => {
                  await deleteCalendarDayAction(day.calendarDate);
                });
              }}
            >
              {t('remove')}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
