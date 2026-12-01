import type { OrgContext } from '@/shared/auth/context';
import {
  computeMergedAttentionCount,
  persistAttentionBadgeSnapshot,
} from '@/modules/notifications/application/attention-badge';
import { listNotifications } from '@/modules/notifications/application/list';
import { assertPermission, hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import {
  getBusinessProfileKeyForOrg,
  getModuleVisibility,
  getSuggestedDefaultsForOrg,
  personaForBusinessProfile,
  resolveExperienceRoleSurface,
  todayEmphasisUrgencyBump,
  todayItemVisibleForPersona,
  todayUrgencyBumpForPersona,
} from '@/modules/tenancy';
import {
  canUseExperiencePreview,
  resolveExperiencePreview,
} from '@/modules/tenancy/domain/experience-preview';
import { readExperiencePreviewCookie } from '@/modules/tenancy/application/experience-preview';
import { serverEnv } from '@/shared/env/server';
import { todayInTimeZone } from '@/shared/dates';
import { buildCollectContext, collectAllSources } from '../data/collect-sources';
import { isolateCommandCenterWork } from '../data/isolate-collector';
import { listCommandCenterItemStates } from '../data/item-states.repository';
import { dedupeCommandCenterItems } from '../domain/dedupe-command-center-items';
import { computeRankScore, sortCommandCenterItems } from '../domain/ranking';
import type {
  CommandCenterInbox,
  CommandCenterItem,
  CommandCenterItemStateRecord,
} from '../domain/types';

const MAX_INBOX_ITEMS = 80;

function isHiddenByState(
  state: CommandCenterItemStateRecord | undefined,
  now: Date,
): boolean {
  if (!state) return false;
  if (state.state === 'handled' || state.state === 'dismissed') return true;
  if (state.state === 'snoozed') {
    if (!state.snoozedUntil) return true;
    return state.snoozedUntil.getTime() > now.getTime();
  }
  return false;
}

/**
 * Shared actionable source for Today and the notification bell.
 * Same collectors, persona filter, and snooze/handle state as /today.
 */
export async function getActionableInbox(context: OrgContext): Promise<CommandCenterInbox> {
  assertPermission(context, PERMISSIONS.COMMAND_CENTER_READ);

  const [modulesRaw, suggestedDefaults, previewSelection, businessProfileKey] = await Promise.all([
    getModuleVisibility(context),
    getSuggestedDefaultsForOrg(context.db, context.organizationId),
    readExperiencePreviewCookie(),
    getBusinessProfileKeyForOrg(context.db, context.organizationId),
  ]);
  const env = serverEnv();
  const previewAllowed = canUseExperiencePreview(
    context.roleKeys,
    env.APP_ENV,
    env.PF_EXPERIENCE_PREVIEW,
  );
  const preview = resolveExperiencePreview(previewAllowed ? previewSelection : 'actual');
  const modules =
    preview.active && preview.modules ? preview.modules : modulesRaw;
  const todayEmphasis =
    (preview.active && preview.suggestedDefaults?.todayEmphasis) ||
    suggestedDefaults?.todayEmphasis ||
    null;
  const effectiveProfileKey =
    preview.active && preview.profileKey ? preview.profileKey : businessProfileKey;
  const persona = personaForBusinessProfile(effectiveProfileKey);
  const roleSurface = resolveExperienceRoleSurface(context.roleKeys);

  const today = todayInTimeZone(context.organization.timezone);
  const now = new Date();

  const collectCtx = await buildCollectContext({ context, modules, today });

  // Collectors run in nested transactions on this org-request connection.
  // They must finish before the state read; a parallel query on the same
  // connection aborts the transaction.
  const collected = await collectAllSources(collectCtx);
  const rawItems = dedupeCommandCenterItems(collected.items);
  let collectionDegraded = collected.degraded;
  let states: Awaited<ReturnType<typeof listCommandCenterItemStates>> = [];
  try {
    states = await isolateCommandCenterWork(context, (isolated) =>
      listCommandCenterItemStates(isolated.db, isolated.organizationId),
    );
  } catch (error) {
    collectionDegraded = true;
    console.error('[command-center] item states failed', error);
  }

  const stateByKey = new Map(states.map((row) => [row.itemKey, row]));
  let hiddenByState = 0;
  const visible: CommandCenterItem[] = [];

  for (const item of rawItems) {
    const state = stateByKey.get(item.itemKey);
    if (isHiddenByState(state, now)) {
      hiddenByState += 1;
      continue;
    }
    if (!todayItemVisibleForPersona(item.sourceType, persona, item.severity, roleSurface)) {
      continue;
    }
    const personaBump = todayUrgencyBumpForPersona(
      item.sourceType,
      persona,
      item.severity,
      roleSurface,
    );
    const emphasisBump = todayEmphasisUrgencyBump(item.sourceType, todayEmphasis);
    const bump = Math.max(personaBump, emphasisBump);
    if (bump > 0) {
      visible.push({
        ...item,
        rankScore: computeRankScore(item.severity, Math.min(99, bump)),
      });
    } else {
      visible.push(item);
    }
  }

  const items = sortCommandCenterItems(visible).slice(0, MAX_INBOX_ITEMS);

  if (!collectionDegraded && hasPermission(context, PERMISSIONS.NOTIFICATIONS_READ)) {
    const persisted = await listNotifications(context);
    await persistAttentionBadgeSnapshot(
      context,
      computeMergedAttentionCount(persisted, { items }),
    );
  }

  return {
    items,
    totalActive: items.length,
    hiddenByState,
    collectionDegraded,
  };
}

export async function getActionableInboxIfAllowed(
  context: OrgContext,
): Promise<CommandCenterInbox | null> {
  if (!hasPermission(context, PERMISSIONS.COMMAND_CENTER_READ)) return null;
  return getActionableInbox(context);
}
