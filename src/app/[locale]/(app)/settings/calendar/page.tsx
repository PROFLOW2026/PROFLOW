import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { withOrgContext } from '@/shared/auth/session';
import { canAccessSection, SETTINGS_SECTIONS } from '../_lib/access';
import { SettingsNotAllowed } from '../settings-not-allowed';
import { SettingsPageShell, settingsMetadata } from '../settings-shell';
import { listOrganizationCalendarDays } from '@/modules/tenancy/data/calendar-days.repository';
import { CalendarDaysPanel } from './calendar-days-panel';

export async function generateMetadata(): Promise<Metadata> {
  return settingsMetadata('calendar');
}

export default async function CalendarSettingsPage() {
  const t = await getTranslations('settings.calendar');
  const section = SETTINGS_SECTIONS.find((item) => item.key === 'calendar')!;
  const allowed = await withOrgContext(async (context) => canAccessSection(context, section));
  if (!allowed) return <SettingsNotAllowed />;
  const days = await withOrgContext((context) =>
    listOrganizationCalendarDays(context.db, context.organizationId),
  );

  return (
    <SettingsPageShell title={t('title')} description={t('description')}>
      <CalendarDaysPanel days={days} />
    </SettingsPageShell>
  );
}
