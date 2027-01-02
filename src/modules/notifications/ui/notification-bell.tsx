'use client';

import { Bell } from 'lucide-react';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { pressableChromeClassName } from '@/components/ui/pressable';
import { cn } from '@/shared/ui/cn';
import {
  getShellNotificationBadgeCountAction,
  listNotificationsAction,
  markAllNotificationsReadAction,
  markNotificationReadAction,
  runNotificationScanAction,
} from '../application/actions';
import {
  badgeChannelName,
  badgeScopesMatch,
  nextBadgePollDelay,
} from '../domain/badge-sync';
import {
  notificationInboxLoadStatus,
  type NotificationInboxDto,
} from '../application/serialize';
import { withNotificationInboxDeadline } from './inbox-deadline';
import { NotificationPanel } from './notification-panel';

function inboxOrEmpty(value: NotificationInboxDto | null | undefined): NotificationInboxDto {
  return value ?? { items: [], unreadCount: 0 };
}

/** While the tab is visible, at most one cheap badge read per interval. Hidden tabs do not poll. */
const BADGE_REFRESH_MS = 90_000;

export function NotificationBell({
  initialInbox,
  loadInbox,
  inboxHref = '/notifications',
  scope,
}: {
  readonly initialInbox?: NotificationInboxDto;
  readonly loadInbox?: () => Promise<NotificationInboxDto>;
  readonly inboxHref?: string;
  readonly scope?: { readonly organizationId: string; readonly userId: string };
} = {}) {
  const t = useTranslations('notifications');
  const [open, setOpen] = React.useState(false);
  const [status, setStatus] = React.useState<'idle' | 'loading' | 'error' | 'ready' | 'partial'>(
    initialInbox ? notificationInboxLoadStatus(initialInbox) : 'idle',
  );
  const [inbox, setInbox] = React.useState<NotificationInboxDto>(inboxOrEmpty(initialInbox));
  const [scanning, setScanning] = React.useState(false);
  const inFlightRef = React.useRef(false);
  const badgeFlightRef = React.useRef(false);
  const lastBadgeAtRef = React.useRef(0);
  const allowImmediateRef = React.useRef(false);
  const openRef = React.useRef(false);
  React.useEffect(() => {
    openRef.current = open;
  }, [open]);

  const scopeKey = scope ? badgeChannelName(scope.organizationId, scope.userId) : '';
  const scopeRef = React.useRef(scope);
  const [seenScope, setSeenScope] = React.useState(scopeKey);
  const badgePending = initialInbox?.badgePending === true;
  const [busy, setBusy] = React.useState(badgePending);
  if (scopeKey !== seenScope) {
    setSeenScope(scopeKey);
    setInbox(inboxOrEmpty(initialInbox));
    setStatus(initialInbox ? notificationInboxLoadStatus(initialInbox) : 'idle');
    setBusy(initialInbox?.badgePending === true);
  }
  React.useEffect(() => {
    scopeRef.current = scope;
  }, [scope]);

  const serverUnread = initialInbox?.unreadCount;
  React.useEffect(() => {
    if (typeof serverUnread !== 'number') return;
    if (!badgePending) lastBadgeAtRef.current = Date.now();
    if (openRef.current) return;
    setInbox((prev) => (prev.unreadCount === serverUnread ? prev : { ...prev, unreadCount: serverUnread }));
  }, [badgePending, serverUnread]);

  const refreshBadgeCount = React.useCallback(async (): Promise<number | null> => {
    if (badgeFlightRef.current || openRef.current || inFlightRef.current) return null;
    const now = Date.now();
    if (!allowImmediateRef.current && now - lastBadgeAtRef.current < BADGE_REFRESH_MS) return null;
    allowImmediateRef.current = false;
    badgeFlightRef.current = true;
    lastBadgeAtRef.current = now;
    try {
      const count = await getShellNotificationBadgeCountAction();
      if (typeof count === 'number') {
        setBusy(false);
        if (!openRef.current) {
          setInbox((prev) => (prev.unreadCount === count ? prev : { ...prev, unreadCount: count }));
        }
      } else {
        setBusy(true);
        allowImmediateRef.current = true;
        lastBadgeAtRef.current = Date.now() - (BADGE_REFRESH_MS - 2_000);
      }
      return count;
    } catch {
      setBusy(true);
      allowImmediateRef.current = true;
      lastBadgeAtRef.current = Date.now() - (BADGE_REFRESH_MS - 2_000);
      return null;
    } finally {
      badgeFlightRef.current = false;
    }
  }, []);

  React.useEffect(() => {
    if (!badgePending) lastBadgeAtRef.current = Date.now();
    const current = scopeRef.current;
    const channel =
      current && typeof BroadcastChannel !== 'undefined'
        ? new BroadcastChannel(badgeChannelName(current.organizationId, current.userId))
        : null;
    channel?.addEventListener('message', (event: MessageEvent<{ type?: string; count?: number; at?: number; organizationId?: string; userId?: string }>) => {
      const data = event.data;
      if (!data || !current || !scopeRef.current) return;
      if (!badgeScopesMatch(current, scopeRef.current)) return;
      if (data.organizationId !== current.organizationId || data.userId !== current.userId) return;
      if (data.type === 'count' && typeof data.count === 'number') {
        lastBadgeAtRef.current = data.at ?? Date.now();
        if (!openRef.current) {
          setInbox((prev) => (prev.unreadCount === data.count ? prev : { ...prev, unreadCount: data.count ?? prev.unreadCount }));
        }
      }
    });
    let stopped = false;
    const publish = (count: number) => {
      if (!current) return;
      channel?.postMessage({
        type: 'count',
        count,
        at: Date.now(),
        organizationId: current.organizationId,
        userId: current.userId,
      });
    };
    const leaderLoop = async () => {
      while (!stopped && document.visibilityState === 'visible') {
        const wait = nextBadgePollDelay(lastBadgeAtRef.current, Date.now());
        await new Promise<void>((resolve) => {
          const finish = () => {
            window.clearTimeout(timer);
            document.removeEventListener('visibilitychange', onHide);
            resolve();
          };
          const onHide = () => {
            if (document.visibilityState === 'hidden') finish();
          };
          const timer = window.setTimeout(finish, wait);
          document.addEventListener('visibilitychange', onHide);
        });
        if (stopped || document.visibilityState !== 'visible') return;
        const count = await refreshBadgeCount();
        if (typeof count === 'number') publish(count);
      }
    };
    const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
    const controller = new AbortController();
    let holding = false;
    const holdLeader = () => {
      if (!channel || !locks || !current || holding || stopped) return;
      if (document.visibilityState !== 'visible') return;
      holding = true;
      void locks
        .request(
          badgeChannelName(current.organizationId, current.userId),
          { signal: controller.signal },
          async () => {
            try {
              await leaderLoop();
            } finally {
              holding = false;
            }
          },
        )
        .catch(() => {
          holding = false;
        });
    };
    holdLeader();
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      if (channel && locks) return;
      void refreshBadgeCount();
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      if (channel && locks) {
        holdLeader();
        return;
      }
      void refreshBadgeCount();
    };
    if (!(channel && locks)) tick();
    const id = window.setInterval(tick, BADGE_REFRESH_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      controller.abort();
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      channel?.close();
    };
  }, [badgePending, refreshBadgeCount, scopeKey]);

  const fetchInbox = React.useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setStatus('loading');
    try {
      const next = await withNotificationInboxDeadline(
        loadInbox ? loadInbox() : listNotificationsAction(),
      );
      if (notificationInboxLoadStatus(next) === 'partial') {
        setInbox((prev) => ({
          ...next,
          items: next.items.length > 0 ? next.items : prev.items,
          unreadCount: prev.unreadCount,
        }));
        setStatus('partial');
      } else {
        setInbox(next);
        setStatus(notificationInboxLoadStatus(next));
      }
    } catch {
      setStatus('error');
    } finally {
      inFlightRef.current = false;
    }
  }, [loadInbox]);

  function handleOpenChange(next: boolean) {
    setOpen(next);
    if (next) void fetchInbox();
  }

  async function handleMarkRead(id: string) {
    try {
      const next = await markNotificationReadAction(id);
      setInbox(next);
      setStatus(notificationInboxLoadStatus(next));
    } catch {
      setStatus('error');
    }
  }

  async function handleMarkAllRead() {
    try {
      const next = await markAllNotificationsReadAction();
      setInbox(next);
      setStatus(notificationInboxLoadStatus(next));
    } catch {
      setStatus('error');
    }
  }

  async function handleScan() {
    setScanning(true);
    try {
      const result = await runNotificationScanAction();
      setInbox(result.inbox);
      setStatus(notificationInboxLoadStatus(result.inbox));
    } catch {
      setStatus('error');
    } finally {
      setScanning(false);
    }
  }

  const unread = inbox.unreadCount;
  const label = unread > 0 ? `${t('bellLabel')}. ${t('unreadCount', { count: unread })}` : t('bellLabel');

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            pressableChromeClassName,
            'relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-md px-2',
            'text-[var(--pf-text-secondary)] hover:bg-[var(--pf-bg-muted)] hover:text-[var(--pf-text-primary)]',
            'active:bg-[var(--pf-action-subtle-active)]',
            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pf-focus-ring)]',
          )}
          aria-label={label}
          aria-busy={busy}
        >
          <Bell className="size-4.5" aria-hidden />
          {unread > 0 ? (
            <span
              className="absolute top-1.5 end-1.5 flex min-w-4.5 justify-center rounded-full bg-[var(--pf-action-danger)] px-1 text-[0.65rem] font-semibold leading-4 text-[var(--pf-text-inverse)]"
              aria-hidden
            >
              {unread > 99 ? '99+' : unread}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        sideOffset={8}
        className="w-[min(100dvw-2rem,22rem)] max-w-[calc(100%-1.5rem)] p-0"
        aria-label={t('title')}
      >
        <NotificationPanel
          density="compact"
          items={inbox.items}
          unreadCount={inbox.unreadCount}
          status={status === 'idle' ? 'ready' : status}
          onMarkRead={(id) => void handleMarkRead(id)}
          onMarkAllRead={() => void handleMarkAllRead()}
          onRetry={() => void fetchInbox()}
          onScan={() => void handleScan()}
          scanning={scanning}
          inboxHref={inboxHref}
          onNavigate={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
