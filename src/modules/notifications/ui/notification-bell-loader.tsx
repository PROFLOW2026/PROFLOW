import type { NotificationInboxDto } from '../application/serialize';
import { withOrgContext } from '@/shared/auth/session';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { NotificationBell } from './notification-bell';

/**
 * Shell render reads the badge without collectors. A stale snapshot is pending,
 * and the visible tab polls once immediately, then returns to the 90s interval.
 */
export async function NotificationBellLoader({
  inboxHref = '/notifications',
}: {
  readonly inboxHref?: string;
} = {}) {
  const loaded = await withOrgContext(async (context): Promise<{
    inbox: NotificationInboxDto;
    scope: { organizationId: string; userId: string };
  }> => {
    const scope = { organizationId: context.organizationId, userId: context.userId };
    if (!hasPermission(context, PERMISSIONS.NOTIFICATIONS_READ)) {
      return { inbox: { items: [], unreadCount: 0 }, scope };
    }
    const { readShellBadgeCount } = await import('../application/badge-refresh');
    const badge = await readShellBadgeCount(context, { collect: false });
    return {
      inbox: {
        items: [],
        unreadCount: badge?.count ?? 0,
        badgePending: badge?.pending ?? false,
      },
      scope,
    };
  });
  return (
    <NotificationBell initialInbox={loaded.inbox} inboxHref={inboxHref} scope={loaded.scope} />
  );
}
