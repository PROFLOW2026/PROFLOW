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
  notificationInboxLoadStatus,
  type NotificationInboxDto,
} from '../application/serialize';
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
}: {
  readonly initialInbox?: NotificationInboxDto;
  readonly loadInbox?: () => Promise<NotificationInboxDto>;
  readonly inboxHref?: string;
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
  const openRef = React.useRef(false);
  React.useEffect(() => {
    openRef.current = open;
  }, [open]);

  const serverUnread = initialInbox?.unreadCount;
  React.useEffect(() => {
    if (typeof serverUnread !== 'number') return;
    lastBadgeAtRef.current = Date.now();
    if (openRef.current) return;
    setInbox((prev) => (prev.unreadCount === serverUnread ? prev : { ...prev, unreadCount: serverUnread }));
  }, [serverUnread]);

  const refreshBadgeCount = React.useCallback(async () => {
    if (badgeFlightRef.current || openRef.current || inFlightRef.current) return;
    const now = Date.now();
    if (now - lastBadgeAtRef.current < BADGE_REFRESH_MS) return;
    badgeFlightRef.current = true;
    lastBadgeAtRef.current = now;
    try {
      const count = await getShellNotificationBadgeCountAction();
      if (openRef.current) return;
      setInbox((prev) => (prev.unreadCount === count ? prev : { ...prev, unreadCount: count }));
    } catch {
      lastBadgeAtRef.current = 0;
    } finally {
      badgeFlightRef.current = false;
    }
  }, []);

  React.useEffect(() => {
    lastBadgeAtRef.current = Date.now();
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      void refreshBadgeCount();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshBadgeCount();
    };
    const id = window.setInterval(tick, BADGE_REFRESH_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshBadgeCount]);

  const fetchInbox = React.useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setStatus('loading');
    try {
      const next = loadInbox ? await loadInbox() : await listNotificationsAction();
      setInbox(next);
      setStatus(notificationInboxLoadStatus(next));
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
