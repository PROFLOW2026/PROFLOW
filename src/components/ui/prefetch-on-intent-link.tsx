'use client';

import { Loader2 } from 'lucide-react';
import { useLinkStatus } from 'next/link';
import { useTranslations } from 'next-intl';
import * as React from 'react';
import { Link, usePathname } from '@/shared/i18n/navigation';
import { cn } from '@/shared/ui/cn';
import { useDelayedPending } from '@/components/ui/use-delayed-pending';
import type { ComponentProps } from 'react';

type LinkProps = ComponentProps<typeof Link>;

/**
 * Shared list/detail navigation link.
 *
 * Project workspaces are expensive, so this link does not prefetch on hover
 * or pointer-down. Pending feedback appears only if the navigation lasts
 * longer than ~300ms, and a second click is ignored while it is in flight.
 */
export function PrefetchOnIntentLink({
  href,
  className,
  children,
  onClick,
  prefetch = false,
  showPendingIndicator = true,
  ...rest
}: LinkProps & { readonly showPendingIndicator?: boolean }) {
  const pathname = usePathname();
  const t = useTranslations('common');
  const [pendingHref, setPendingHref] = React.useState<string | null>(null);
  const [seenPathname, setSeenPathname] = React.useState(pathname);
  const hrefKey = typeof href === 'string' ? href : '';

  if (pathname !== seenPathname) {
    setSeenPathname(pathname);
    if (pendingHref !== null) setPendingHref(null);
  }

  React.useEffect(() => {
    if (pendingHref === null) return;
    const timer = window.setTimeout(() => setPendingHref(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [pendingHref]);

  const busy = pendingHref !== null && pendingHref === hrefKey;

  return (
    <Link
      href={href}
      prefetch={prefetch}
      aria-busy={busy || undefined}
      data-pending={busy ? '' : undefined}
      onClick={(event) => {
        if (busy) {
          event.preventDefault();
          return;
        }
        if (hrefKey) setPendingHref(hrefKey);
        onClick?.(event);
      }}
      className={cn(busy && 'pointer-events-none', className)}
      {...rest}
    >
      {showPendingIndicator ? (
        <PrefetchOnIntentLinkBody forcePending={busy} pendingLabel={t('a11y.navigating')}>
          {children}
        </PrefetchOnIntentLinkBody>
      ) : (
        children
      )}
    </Link>
  );
}

function PrefetchOnIntentLinkBody({
  forcePending,
  pendingLabel,
  children,
}: {
  forcePending: boolean;
  pendingLabel: string;
  children: React.ReactNode;
}) {
  const { pending: linkPending } = useLinkStatus();
  const showPending = useDelayedPending(forcePending || linkPending);

  return (
    <>
      {children}
      {showPending ? (
        <>
          <Loader2 className="ms-1 inline size-3.5 shrink-0 animate-spin" aria-hidden />
          <span className="sr-only">{pendingLabel}</span>
        </>
      ) : null}
    </>
  );
}
