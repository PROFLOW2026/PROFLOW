'use client';

import { Loader2 } from 'lucide-react';
import { useLinkStatus } from 'next/link';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { pressableChromeClassName } from '@/components/ui/pressable';
import { Link, usePathname } from '@/shared/i18n/navigation';
import { cn } from '@/shared/ui/cn';
import { useDelayedPending } from '@/components/ui/use-delayed-pending';
import { NavIcon } from './nav-icon';
import type { NavIconKey } from './navigation';

export interface ShellNavLinkProps {
  href: string;
  label: string;
  iconKey: NavIconKey;
  active: boolean;
  variant: 'sidebar' | 'mobile';
  onNavigate?: () => void;
  className?: string;
  /** Soften the icon color (overflow sheet idle rows). */
  muteIcon?: boolean;
  /**
   * When set, forces Next.js Link prefetch on or off. When omitted, prefetch
   * starts only after hover, focus, or pointer down.
   */
  prefetch?: boolean;
}

/**
 * Main-nav link with same-interaction pending feedback.
 *
 * Pending state clears when the pathname updates or the route becomes active.
 * Avoid setState during render and avoid disabling the anchor during click —
 * both can interrupt App Router client transitions.
 */
export function ShellNavLink({
  href,
  label,
  iconKey,
  active,
  variant,
  onNavigate,
  className,
  muteIcon = false,
  prefetch,
}: ShellNavLinkProps) {
  const pathname = usePathname();
  const t = useTranslations('common');
  const [pending, setPending] = React.useState<{ href: string; path: string } | null>(null);
  const [intentPrefetch, setIntentPrefetch] = React.useState(false);
  const resolvedPrefetch = prefetch ?? intentPrefetch;

  React.useEffect(() => {
    if (pending === null) return;
    const timer = window.setTimeout(() => setPending(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [pending]);

  const busy = !active && pending?.href === href && pending.path === pathname;

  return (
    <Link
      href={href}
      prefetch={resolvedPrefetch}
      onPointerEnter={() => setIntentPrefetch(true)}
      onFocus={() => setIntentPrefetch(true)}
      onPointerDown={() => setIntentPrefetch(true)}
      data-pf-slot={variant === 'mobile' ? 'bottom-nav-item' : 'sidebar-item'}
      aria-current={active ? 'page' : undefined}
      aria-busy={busy || undefined}
      data-pending={busy ? '' : undefined}
      onClick={(event) => {
        if (active) {
          onNavigate?.();
          return;
        }
        if (busy) {
          event.preventDefault();
          return;
        }
        React.startTransition(() => setPending({ href, path: pathname }));
        onNavigate?.();
      }}
      className={cn(
        pressableChromeClassName,
        variant === 'sidebar'
          ? cn(
              'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pf-focus-ring)]',
              active || busy
                ? 'bg-[var(--pf-accent-soft)] text-[var(--pf-text-brand)]'
                : 'text-[var(--pf-text-secondary)] hover:bg-[var(--pf-bg-muted)] hover:text-[var(--pf-text-primary)] active:bg-[var(--pf-action-subtle-active)] active:text-[var(--pf-text-primary)]',
            )
          : cn(
              'flex h-[var(--pf-bottomnav-height)] w-full min-w-0 flex-col items-center justify-center gap-1 px-1 text-[0.6875rem] font-medium',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pf-focus-ring)]',
              active || busy
                ? 'text-[var(--pf-text-brand)]'
                : 'text-[var(--pf-text-secondary)] active:bg-[var(--pf-action-subtle-active)] active:text-[var(--pf-text-primary)]',
            ),
        busy && 'opacity-90',
        className,
      )}
    >
      <ShellNavLinkBody
        label={label}
        iconKey={iconKey}
        variant={variant}
        pending={busy}
        pendingLabel={t('a11y.navigating')}
        muteIcon={muteIcon && !active && !busy}
      />
    </Link>
  );
}

function ShellNavLinkBody({
  label,
  iconKey,
  variant,
  pending,
  pendingLabel,
  muteIcon,
}: {
  label: string;
  iconKey: NavIconKey;
  variant: 'sidebar' | 'mobile';
  pending: boolean;
  pendingLabel: string;
  muteIcon: boolean;
}) {
  const { pending: linkPending } = useLinkStatus();
  const showPending = useDelayedPending(pending || linkPending);
  const iconClass = variant === 'sidebar' ? 'size-4.5 shrink-0' : 'size-5 shrink-0';
  const slotClass = variant === 'sidebar' ? 'size-4.5' : 'size-5';

  return (
    <>
      <span className={cn('relative inline-flex shrink-0 items-center justify-center', slotClass)}>
        <NavIcon
          iconKey={iconKey}
          className={cn(iconClass, showPending && 'opacity-0', muteIcon && 'text-[var(--pf-text-muted)]')}
        />
        <Loader2
          className={cn(
            'absolute inset-0 m-auto animate-spin text-current',
            iconClass,
            showPending ? 'opacity-100' : 'opacity-0',
          )}
          aria-hidden
        />
      </span>
      <span className={cn('truncate', variant === 'mobile' && 'max-w-full')}>{label}</span>
      {showPending ? <span className="sr-only">{pendingLabel}</span> : null}
    </>
  );
}
