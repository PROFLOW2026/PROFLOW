'use client';

import * as React from 'react';

/** Show wait feedback only after the action is actually slow. */
export const DELAYED_PENDING_MS = 300;

/**
 * Shared wait flag for navigation and actions.
 * Immediate work stays quiet; anything still pending after ~300ms becomes visible.
 */
export function useDelayedPending(pending: boolean, delayMs = DELAYED_PENDING_MS): boolean {
  const [visible, setVisible] = React.useState(false);
  const [seenPending, setSeenPending] = React.useState(pending);

  if (pending !== seenPending) {
    setSeenPending(pending);
    if (!pending && visible) setVisible(false);
  }

  React.useEffect(() => {
    if (!pending) return;
    const timer = window.setTimeout(() => setVisible(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [pending, delayMs]);

  return pending && visible;
}
