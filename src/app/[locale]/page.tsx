import type { Metadata } from 'next';
import { Suspense } from 'react';
import { getLocale, getTranslations, setRequestLocale } from 'next-intl/server';
import { UnusedCapabilityDashboardTip } from '@/components/shell/unused-capability-dashboard-tip';
import { ProductMark } from '@/components/brand/product-mark';
import { PageHeader } from '@/components/ui/page-header';
import { PublicHomepage } from '@/modules/marketing/ui';
import { parseWorkKindFilter } from '@/modules/financials';
import { loadHomeDashboardForRequest } from '@/modules/financials/application/home-dashboard-cache';
import { HomeDashboardContent } from '@/modules/financials/ui';
import { WorkKindFilterChrome } from '@/modules/financials/ui/work-kind-filter-chrome';
import { DashboardQuickAccessBar } from '@/modules/external-storage/ui/dashboard-quick-access-bar';
import { PwaInstallCta } from '@/modules/offline/ui/pwa-install-cta';
import {
  DASHBOARD_UNUSED_CAPABILITY_TIP_VISIBLE,
  getUnusedCapabilityDismissals,
  isOptionalModuleKey,
  suggestUnusedCapabilities,
  type OptionalModuleKey,
} from '@/modules/tenancy';
import { getSessionState, withOrgContext } from '@/shared/auth/session';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { isLocale } from '@/shared/i18n/config';
import { preLaunchHomepageRobots } from '@/shared/seo/pre-launch';
import { redirect } from '@/shared/i18n/navigation';
import { MARKETING_CLIENT_MESSAGE_NAMESPACES } from '@/shared/i18n/config';
import { WithAppClientMessages, WithClientMessages } from '@/shared/i18n/with-client-messages';
import { DashboardSkeleton } from './(app)/(home)/dashboard-skeleton';
import { listModulePreferencesForOrg } from './(app)/settings/_lib/module-preferences';

/** Keep a just-loaded dashboard in the client router cache for instant return visits. */
export const unstable_dynamicStaleTime = 30;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  // Do not await the session here - it serializes first HTML (PWA splash)
  // behind Auth. `/[locale]` is the public homepage URL; signed-in title
  // is set by the dashboard heading itself.
  const t = await getTranslations({ locale, namespace: 'marketing' });
  const title = t('meta.title');
  const description = t('meta.description');
  const ogTitle = t('meta.ogTitle');
  const ogDescription = t('meta.ogDescription');
  const canonicalPath = isLocale(locale) ? `/${locale}` : '/he-IL';
  const ogLocale =
    locale === 'en'
      ? 'en_US'
      : locale === 'ar'
        ? 'ar_IL'
        : locale === 'ru'
          ? 'ru_IL'
          : 'he_IL';

  return {
    title: { absolute: title },
    description,
    alternates: { canonical: canonicalPath },
    openGraph: {
      title: ogTitle,
      description: ogDescription,
      locale: ogLocale,
      type: 'website',
      url: canonicalPath,
    },
    twitter: {
      card: 'summary_large_image',
      title: ogTitle,
      description: ogDescription,
    },
    robots: preLaunchHomepageRobots(),
  };
}

/**
 * Locale root (`/he-IL`, `/en`) - outside the `(app)` route group.
 *
 * Signed-out → public homepage (no AppShell; no access to product routes).
 * Signed-in with org → AppShell + Dashboard.
 * Signed-in without org → onboarding.
 * Unconfigured → setup.
 *
 * Product routes under `(app)` always use AppShell, which rejects anonymous
 * users - avoiding auth holes from an anonymous layout pass-through.
 */
export default async function LocaleRootPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ workKind?: string; month?: string }>;
}) {
  const [{ locale }, query, session] = await Promise.all([
    params,
    searchParams,
    getSessionState(),
  ]);
  setRequestLocale(locale);

  if (session.status === 'unconfigured') {
    redirect({ href: '/setup', locale });
  }

  if (session.status === 'anonymous') {
    return (
      <WithClientMessages namespaces={[...MARKETING_CLIENT_MESSAGE_NAMESPACES]}>
        <div data-pf-region="marketing">
          <PublicHomepage />
        </div>
      </WithClientMessages>
    );
  }

  if (!session.activeOrganizationId) {
    redirect({ href: '/onboarding', locale });
  }

  await withOrgContext(async (context) => {
    const { isEmployeeAppUser } = await import(
      '@/modules/employee-app/application/load-employee-app-context'
    );
    if (isEmployeeAppUser(context)) {
      redirect({ href: '/employee', locale });
    }
  });

  // Suspense around the dashboard body so AppShell (nav) can stream first paint
  // without waiting for org financial rollup — PWA splash dismisses on shell paint.
  const tCommon = await getTranslations('common');
  return (
    <Suspense fallback={<DashboardSkeleton showTitle label={tCommon('states.loading')} />}>
      <AuthenticatedDashboardHome
        workKind={query.workKind}
        month={query.month}
        displayName={session.user.displayName}
      />
    </Suspense>
  );
}

async function AuthenticatedDashboardHome({
  workKind,
  month,
  displayName,
}: {
  workKind?: string;
  month?: string;
  displayName: string | null;
}) {
  const [t, tCommon] = await Promise.all([
    getTranslations('dashboard'),
    getTranslations('common'),
  ]);
  const name = displayName;
  const workKindFilter = parseWorkKindFilter(workKind);

  return (
    <div className="flex min-w-0 max-w-full flex-col gap-6" data-pf-dashboard-home>
      <PageHeader
        title={name ? t('greeting', { name }) : t('greetingNoName')}
        startAccessory={
          <ProductMark
            variant="compact"
            label={tCommon('appName')}
            className="origin-left max-sm:scale-[0.88]"
          />
        }
      />
      <Suspense fallback={null}>
        <DashboardQuickAccessBar />
      </Suspense>
      <Suspense fallback={null}>
        <DashboardCapabilityTip />
      </Suspense>
      <PwaInstallCta variant="dashboard" />
      <WorkKindFilterChrome active={workKindFilter} pathname="/" month={month} />
      <Suspense
        key={`${workKindFilter}:${month ?? ''}`}
        fallback={<DashboardSkeleton showTitle={false} label={tCommon('states.loading')} />}
      >
        <HomeDashboardSection workKindFilter={workKindFilter} selectedMonth={month} />
      </Suspense>
    </div>
  );
}

async function DashboardCapabilityTip() {
  if (!DASHBOARD_UNUSED_CAPABILITY_TIP_VISIBLE) return null;

  const tip = await withOrgContext(async (context) => {
    if (!context.permissions.has(PERMISSIONS.SETTINGS_MANAGE)) {
      return null as OptionalModuleKey | null;
    }
    const [preferences, dismissals] = await Promise.all([
      listModulePreferencesForOrg(context),
      getUnusedCapabilityDismissals(context),
    ]);
    const suggestions = suggestUnusedCapabilities(preferences, {
      dismissedKeys: dismissals,
    });
    const key = suggestions[0];
    return key && isOptionalModuleKey(key) ? key : null;
  }).catch(() => null);

  if (!tip) return null;
  return (
    <WithAppClientMessages extra={['settings']}>
      <UnusedCapabilityDashboardTip moduleKey={tip} canEdit />
    </WithAppClientMessages>
  );
}

async function HomeDashboardSection({
  workKindFilter,
  selectedMonth,
}: {
  workKindFilter: string;
  selectedMonth?: string;
}) {
  const session = await getSessionState();
  if (session.status !== 'authenticated' || !session.activeOrganizationId) {
    redirect({ href: '/sign-in', locale: await getLocale() });
  }
  const locale = await getLocale();
  // Resolve allocation mode first and release the org transaction. The dashboard
  // cache miss opens its own connection; nesting that checkout deadlocks pool size 1.
  const allocationMode = await withOrgContext(async (context) => {
    const { resolveBusinessProfitabilityAllocationMode } = await import(
      '@/modules/financials/application/business-profitability-allocation-mode-preference'
    );
    return resolveBusinessProfitabilityAllocationMode(context);
  });
  const data = await loadHomeDashboardForRequest(
    {
      userId: session.user.id,
      organizationId: session.activeOrganizationId,
      locale,
    },
    { workKindFilter, selectedMonth },
  );
  const loaded = { data, allocationMode };
  return (
    <HomeDashboardContent data={loaded.data} allocationMode={loaded.allocationMode} />
  );
}
