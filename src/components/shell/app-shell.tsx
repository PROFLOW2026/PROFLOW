import { DemoModeBanner } from '@/modules/demo/ui/demo-mode-banner';
import { getLocale, getTranslations } from 'next-intl/server';
import { Suspense, type ReactNode } from 'react';
import { getShellContext } from '@/shared/auth/session';
import { redirect } from '@/shared/i18n/navigation';
import { ConnectivityBanner } from '@/modules/offline/ui/connectivity-banner';
import { OfflineSyncProvider } from '@/modules/offline/ui/offline-sync-provider';
import { NotificationBellLoader } from '@/modules/notifications/ui/notification-bell-loader';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { ExperiencePreviewSwitcher } from './experience-preview-switcher';
import { MobileNav } from './mobile-nav';
import { visibleNavItems } from './navigation';
import { QuickCreateDeferred } from './quick-create-deferred';
import { Sidebar } from './sidebar';
import { TopBar } from './top-bar';
import { UserMenu } from './user-menu';
import { ScrollToTop } from '@/components/ui/scroll-to-top';
import { HiddenCapabilityNotice } from './hidden-capability-notice';
import { DesignProductFrame } from '@/shared/theme/design/design-product-frame';
import { isDsFlagEnabled } from '@/shared/theme/ds/resolve';

/**
 * Authenticated application frame.
 *
 * Navigation and quick-create are derived from the viewer's permissions and
 * the organization's module visibility, so the chrome itself is the first
 * expression of Progressive Complexity rather than a filter applied later.
 */
export async function AppShell({
  children,
  contentClassName = 'mx-auto w-full min-w-0 max-w-6xl',
}: {
  children: ReactNode;
  /** Defaults to the dashboard width. The main app passes a wider column. */
  contentClassName?: string;
}) {
  const [tCommon, shell] = await Promise.all([getTranslations('common'), getShellContext()]);
  if (!shell) redirect({ href: '/onboarding', locale: await getLocale() });

  const workMix = shell.workMix ?? 'projects';
  const items = visibleNavItems(shell.permissions, shell.modules, {
    workMix,
    persona: shell.persona,
    roleSurface: shell.roleSurface,
    complexity: shell.complexity,
    experienceFamily: shell.experienceFamily,
    customizationMode: shell.customizationMode,
    experienceUiOverrides: shell.experienceUiOverrides,
  });

  const organizationLogoUrl = shell.organizationLogoUrl;
  const showDsPicker = isDsFlagEnabled() && shell.roleKeys.includes('owner');
  const experiencePreviewSwitcher = shell.experiencePreview.allowed ? (
    <ExperiencePreviewSwitcher
      selection={shell.experiencePreview.selection}
      active={shell.experiencePreview.active}
      labelKey={shell.experiencePreview.labelKey}
    />
  ) : null;

  return (
    <OfflineSyncProvider organizationId={shell.organizationId} userId={shell.user.id}>
      <div className="flex min-h-dvh min-w-0 w-full max-w-full" data-pf-shell="app">
        <Sidebar
          items={items}
          organizationName={shell.organization.name}
          organizationLogoUrl={organizationLogoUrl}
          organizationSwitcher={{
            organizationName: shell.organization.name,
            organizations: shell.memberships.map((membership) => ({
              id: membership.id,
              name: membership.name,
              openTaskCount: shell.organizationOpenTaskCounts[membership.id],
            })),
            activeOrganizationId: shell.organizationId,
          }}
          footer={experiencePreviewSwitcher}
        />

        <div className="relative flex min-w-0 max-w-full flex-1 flex-col">
          <a
            href="#main"
            className="absolute start-2 -top-[100vh] z-100 h-px w-px overflow-hidden border-0 p-0 whitespace-nowrap opacity-0 focus:top-2 focus:h-auto focus:w-auto focus:overflow-visible focus:opacity-100 focus:rounded-md focus:bg-[var(--pf-bg-surface)] focus:px-3 focus:py-2 focus:text-sm focus:outline-2 focus:outline-offset-2 focus:outline-[var(--pf-focus-ring)] focus:shadow-[var(--pf-shadow-md)]"
          >
            {tCommon('a11y.skipToContent')}
          </a>

          <DemoModeBanner active={shell.demoActive} />
          <ConnectivityBanner />

          <TopBar
            organizationName={shell.organization.name}
            organizationLogoUrl={organizationLogoUrl}
            notifications={
              shell.permissions.has(PERMISSIONS.NOTIFICATIONS_READ) ? (
                <NotificationBellLoader />
              ) : undefined
            }
            quickCreate={<QuickCreateDeferred shellCore={shell} />}
            showDsPicker={showDsPicker}
            userMenu={
              <UserMenu
                displayName={shell.user.displayName}
                email={shell.user.email}
                userId={shell.user.id}
                showDsPicker={showDsPicker}
              />
            }
          />

          <main
            id="main"
            className="min-w-0 w-full max-w-full flex-1 px-4 pt-5 pb-[var(--pf-mobile-content-bottom)] sm:px-6 lg:pb-8"
          >
            <div className={contentClassName}>
              <HiddenCapabilityNotice modules={shell.modules} />
              <DesignProductFrame>
                <Suspense fallback={null}>{children}</Suspense>
              </DesignProductFrame>
            </div>
          </main>
          <ScrollToTop />
        </div>

        <MobileNav items={items} moreFooter={experiencePreviewSwitcher} />
      </div>
    </OfflineSyncProvider>
  );
}
