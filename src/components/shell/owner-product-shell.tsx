import type { ReactNode } from 'react';
import { AppShell } from '@/components/shell/app-shell';
import { isEmployeeAppUser } from '@/modules/employee-app/application/load-employee-app-context';
import { getSessionState, withOrgContext } from '@/shared/auth/session';
import { isOwnerDashboardPath, isOwnerProductPath } from '@/shared/auth/owner-product-path';
import { getRequestPathname } from '@/shared/http/request-pathname';
import { WithAppClientMessages } from '@/shared/i18n/with-client-messages';

/**
 * Shared owner chrome for the dashboard (`/[locale]`) and `(app)` routes.
 * Keeping AppShell in the locale layout prevents a full shell remount when
 * returning to a screen that was already loaded.
 */
export async function OwnerProductShell({ children }: { children: ReactNode }) {
  const pathname = await getRequestPathname();
  if (!pathname || !isOwnerProductPath(pathname)) return children;

  const session = await getSessionState();
  if (session.status !== 'authenticated' || !session.activeOrganizationId) {
    return children;
  }

  const employeeSession = await withOrgContext(async (context) => isEmployeeAppUser(context)).catch(
    () => false,
  );
  if (employeeSession) return children;

  const dashboard = isOwnerDashboardPath(pathname);
  return (
    <WithAppClientMessages extra={dashboard ? ['dashboard'] : []}>
      <div data-pf-owner-app="" className="contents">
        <AppShell
          contentClassName={
            dashboard
              ? 'mx-auto w-full min-w-0 max-w-6xl'
              : 'mx-auto w-full min-w-0 max-w-[88rem]'
          }
        >
          {children}
        </AppShell>
      </div>
    </WithAppClientMessages>
  );
}
