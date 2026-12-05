'use client';

import { useTranslations } from 'next-intl';
import { PwaInstallCta } from '@/modules/offline/ui/pwa-install-cta';
import { usePwaInstall } from '@/modules/offline/ui/use-pwa-install';

/** Compact install control — same ProjectFlow PWA flow as the Owner app. */
export function EmployeeInstallButton() {
  const t = useTranslations('employeeApp.home');
  const { capability } = usePwaInstall();
  // Match PwaInstallCta: render nothing when install is unavailable / already installed.
  if (capability !== 'prompt_available' && capability !== 'manual_ios') {
    return null;
  }
  return (
    <div data-pf-region="employee">
      <PwaInstallCta variant="inline" ctaLabel={t('installApp')} className="items-start" />
    </div>
  );
}
