import type { CommandCenterItem, CommandCenterSeverity } from '@/modules/command-center/domain/types';
import type {
  NotificationDomain,
  NotificationInbox,
  NotificationListItem,
  NotificationSeverity,
} from '../domain/types';

export const ACTIONABLE_NOTIFICATION_ID_PREFIX = 'cc:';

function severityToNotification(severity: CommandCenterSeverity): NotificationSeverity {
  if (severity === 'critical') return 'urgent';
  if (severity === 'high') return 'warning';
  return 'info';
}

function domainForSourceType(sourceType: string): NotificationDomain {
  if (sourceType.startsWith('expense_') || sourceType.includes('vendor_bill')) return 'ap';
  if (
    sourceType.startsWith('payroll_') ||
    sourceType.includes('attendance') ||
    sourceType.includes('timesheet')
  ) {
    return 'workforce';
  }
  if (sourceType === 'storage_attention') return 'documents';
  if (
    sourceType === 'statutory_attention' ||
    sourceType.includes('billing') ||
    sourceType === 'overdue_ar'
  ) {
    return 'billing';
  }
  if (sourceType.includes('approval')) return 'approvals';
  if (sourceType.includes('boq')) return 'boq';
  if (sourceType.includes('safety')) return 'safety';
  if (sourceType.includes('warranty') || sourceType.includes('closeout')) return 'closeout';
  if (sourceType.includes('communication')) return 'communications';
  if (sourceType.includes('automation')) return 'automations';
  if (sourceType.includes('document') || sourceType.includes('compliance')) return 'documents';
  if (sourceType.includes('planning') || sourceType.includes('task')) return 'planning';
  return 'approvals';
}

export function commandCenterItemToNotificationItem(item: CommandCenterItem): NotificationListItem {
  return {
    id: `${ACTIONABLE_NOTIFICATION_ID_PREFIX}${item.itemKey}`,
    type: 'action_required',
    domain: domainForSourceType(item.sourceType),
    entityType: item.sourceType,
    entityId: item.sourceId,
    title: item.what,
    body: `${item.why} · ${item.where}`,
    severity: severityToNotification(item.severity),
    deepLink: item.href,
    readAt: null,
    createdAt: new Date(),
    metadata: null,
  };
}

export function isActionableNotificationId(id: string): boolean {
  return id.startsWith(ACTIONABLE_NOTIFICATION_ID_PREFIX);
}

export function actionableDeepLinks(items: readonly CommandCenterItem[]): Set<string> {
  const links = new Set<string>();
  for (const item of items) {
    links.add(item.href);
    const extra = item.meta?.dedupeHref;
    if (typeof extra === 'string' && extra.length > 0) links.add(extra);
  }
  return links;
}

/** Drop persisted rows only when Command Center already surfaces the same actionable entity. */
export function actionableReplacesPersistedNotification(
  persisted: NotificationListItem,
  actionable: readonly CommandCenterItem[],
): boolean {
  if (!persisted.deepLink) return false;

  for (const item of actionable) {
    const hrefMatches =
      item.href === persisted.deepLink ||
      (typeof item.meta?.dedupeHref === 'string' && item.meta.dedupeHref === persisted.deepLink);
    if (!hrefMatches) continue;

    if (persisted.type === 'billing_overdue' && persisted.entityType === 'billing_record') {
      if (item.sourceType === 'overdue_ar' && item.sourceId === persisted.entityId) {
        return true;
      }
      continue;
    }

    if (item.sourceId === persisted.entityId) return true;
  }

  return false;
}

export function sortMergedItems(items: readonly NotificationListItem[]): NotificationListItem[] {
  const severityWeight: Record<NotificationSeverity, number> = {
    urgent: 3,
    warning: 2,
    info: 1,
  };
  return [...items].sort((a, b) => {
    const severityDelta = severityWeight[b.severity] - severityWeight[a.severity];
    if (severityDelta !== 0) return severityDelta;
    return b.createdAt.getTime() - a.createdAt.getTime();
  });
}

export function buildMergedNotificationInbox(
  persisted: NotificationInbox,
  actionable:
    | {
        readonly items: readonly CommandCenterItem[];
        readonly collectionDegraded?: boolean;
      }
    | null,
): NotificationInbox {
  const collectionDegraded = Boolean(actionable?.collectionDegraded);
  if (!actionable || actionable.items.length === 0) {
    return collectionDegraded ? { ...persisted, collectionDegraded: true } : persisted;
  }

  const actionableItems = actionable.items.map(commandCenterItemToNotificationItem);
  const filteredPersisted = persisted.items.filter(
    (item) => !actionableReplacesPersistedNotification(item, actionable.items),
  );
  const merged = sortMergedItems([...actionableItems, ...filteredPersisted]);
  const unreadCount = merged.filter((item) => !item.readAt).length;
  return { items: merged, unreadCount, collectionDegraded };
}

/** Active attention count for the merged bell (not conventional unread for cc:* rows). */
export function computeMergedAttentionCount(
  persisted: NotificationInbox,
  actionable: { readonly items: readonly CommandCenterItem[] } | null,
): number {
  return buildMergedNotificationInbox(persisted, actionable).unreadCount;
}
