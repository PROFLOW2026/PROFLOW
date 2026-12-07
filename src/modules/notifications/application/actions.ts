'use server';

import { revalidatePath } from 'next/cache';
import { getTranslations } from 'next-intl/server';
import { withOrgContext } from '@/shared/auth/session';
import { localizeNotificationInbox } from './localize-notifications';
import { isActionableNotificationId, listMergedNotificationInbox } from './actionable-inbox';
import { markNotificationRead } from './mark-read';
import { markAllNotificationsRead } from './mark-all-read';
import { runNotificationScan } from './scan-conditions';
import { isBadgeCollectAbort } from '../domain/badge-sync';
import { toNotificationInboxDto } from './serialize';
import type { NotificationInboxDto } from './serialize';
import type { NotificationScanResult } from '../domain/types';

export type { NotificationInboxDto } from './serialize';
export type { NotificationListItemDto } from './serialize';

async function settleBadgeAbort<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isBadgeCollectAbort(error)) {
      await withOrgContext(async (context) => {
        const { deferBadgeCollect } = await import('../data/badge-sync.repository');
        await deferBadgeCollect(context.db, context.organizationId, context.userId);
      }).catch(() => undefined);
    }
    throw error;
  }
}

async function shellBadgeCount(): Promise<number | null> {
  return settleBadgeAbort(() => withOrgContext(async (context) => {
    const { readShellBadgeCount } = await import('./badge-refresh');
    const synced = await readShellBadgeCount(context, { collect: true });
    if (!synced?.definitive) return null;
    return synced.count;
  }));
}

/** Badge poll. A fresh snapshot is one query. A stale snapshot collects once under the lease. */
export async function getShellNotificationBadgeCountAction(): Promise<number | null> {
  if (process.env.PF_TAB_PROFILE !== '1') return shellBadgeCount();
  return traceMeasured('badge-poll', shellBadgeCount);
}

/** Merged inbox (persisted + Command Center). Use on bell open and /notifications — not app shell. */
export async function listNotificationsAction(): Promise<NotificationInboxDto> {
  const load = async () => {
    const t = await getTranslations('notifications');
    return settleBadgeAbort(() =>
      withOrgContext(async (context) =>
        toNotificationInboxDto(localizeNotificationInbox(await listMergedNotificationInbox(context), t)),
      ),
    );
  };
  if (process.env.PF_TAB_PROFILE !== '1') return load();
  return traceMeasured('bell-open', load);
}

async function traceMeasured<T>(kind: string, fn: () => Promise<T>): Promise<T> {
  const { runWithTabProfile, getTabProfileSpans } = await import('@/shared/perf/tab-profile');
  const { flushProfileQueryStarts } = await import('@/shared/db/profile-sql');
  const started = Date.now();
  return runWithTabProfile(async () => {
    try {
      return await fn();
    } finally {
      flushProfileQueryStarts();
      const spans = getTabProfileSpans();
      const queries = spans.filter((span) => span.kind === 'query');
      const txs = spans.filter((span) => span.kind === 'tx' && !span.name.startsWith('tx:start'));
      const writes = queries.filter((span) => /^(insert|update|delete)\b/i.test(span.name.trim())).length;
      try {
        const { appendFileSync } = await import('node:fs');
        const { join } = await import('node:path');
        appendFileSync(
          join(process.cwd(), 'tests/e2e/.badge-trace.jsonl'),
          `${JSON.stringify({ t: Date.now(), kind, ms: Date.now() - started, queries: queries.length, txs: txs.length, writes })}\n`,
        );
      } catch {
        // Local measurement only. A trace write must not fail the request.
      }
    }
  });
}

export async function markNotificationReadAction(notificationId: string): Promise<NotificationInboxDto> {
  return settleBadgeAbort(() => withOrgContext(async (context) => {
    if (!isActionableNotificationId(notificationId)) {
      await markNotificationRead(context, { notificationId });
    }
    revalidatePath('/notifications');
    revalidatePath('/employee/notifications');
    const t = await getTranslations('notifications');
    return toNotificationInboxDto(
      localizeNotificationInbox(await listMergedNotificationInbox(context), t),
    );
  }));
}

export async function markAllNotificationsReadAction(): Promise<NotificationInboxDto> {
  const t = await getTranslations('notifications');
  return settleBadgeAbort(() => withOrgContext(async (context) => {
    await markAllNotificationsRead(context);
    revalidatePath('/notifications');
    revalidatePath('/employee/notifications');
    return toNotificationInboxDto(
      localizeNotificationInbox(await listMergedNotificationInbox(context), t),
    );
  }));
}

export async function runNotificationScanAction(): Promise<{
  readonly scan: NotificationScanResult;
  readonly inbox: NotificationInboxDto;
}> {
  return settleBadgeAbort(() => withOrgContext(async (context) => {
    const scan = await runNotificationScan(context, { maxMs: 4000, perScannerCap: 15 });
    revalidatePath('/notifications');
    const t = await getTranslations('notifications');
    return {
      scan,
      inbox: toNotificationInboxDto(
        localizeNotificationInbox(await listMergedNotificationInbox(context), t),
      ),
    };
  }));
}
