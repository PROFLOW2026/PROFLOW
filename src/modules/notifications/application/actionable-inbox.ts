import type { OrgContext } from '@/shared/auth/context';
import { getActionableInboxIfAllowed } from '@/modules/command-center/application/get-actionable-inbox';
import type { NotificationInbox } from '../domain/types';
import { listNotifications } from './list';
import { persistAttentionBadgeSnapshot } from './attention-badge';
import { buildMergedNotificationInbox } from './merged-inbox';

export {
  ACTIONABLE_NOTIFICATION_ID_PREFIX,
  commandCenterItemToNotificationItem,
  isActionableNotificationId,
} from './merged-inbox';

export async function listMergedNotificationInbox(context: OrgContext): Promise<NotificationInbox> {
  const { readOrRefreshMergedInbox } = await import('./badge-refresh');
  const synced = await readOrRefreshMergedInbox(context);
  if (synced) return synced;
  // Collectors inside the actionable inbox take nested transactions on this
  // connection. A second query in parallel aborts the request transaction, so
  // the persisted list is read first. The badge upsert is isolated and must
  // not drop this result.
  const persisted = await listNotifications(context);
  let actionable: Awaited<ReturnType<typeof getActionableInboxIfAllowed>> = null;
  try {
    actionable = await getActionableInboxIfAllowed(context);
  } catch (error) {
    console.error('[notifications] command center inbox failed', error);
    actionable = { items: [], totalActive: 0, hiddenByState: 0, collectionDegraded: true };
  }

  const merged = buildMergedNotificationInbox(persisted, actionable);
  if (!merged.collectionDegraded) {
    await persistAttentionBadgeSnapshot(context, merged.unreadCount);
  }
  return merged;
}
