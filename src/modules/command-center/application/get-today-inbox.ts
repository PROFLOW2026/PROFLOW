import type { OrgContext } from '@/shared/auth/context';
import type { CommandCenterInbox } from '../domain/types';
import { getActionableInbox } from './get-actionable-inbox';

/**
 * Aggregates actionable Today items for anyone with `command_center.read`.
 * Visibility is permission-gated, not an optional-module toggle.
 *
 * Today reads the same snapshot as the notification bell. A live collect runs
 * only on a miss, under the shared badge lease.
 */
export async function getTodayInbox(context: OrgContext): Promise<CommandCenterInbox> {
  const { readOrRefreshCommandCenterInbox } = await import(
    '@/modules/notifications/application/badge-refresh'
  );
  const synced = await readOrRefreshCommandCenterInbox(context);
  if (synced) return synced;
  return getActionableInbox(context);
}
