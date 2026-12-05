'use client';

import { useLayoutEffect } from 'react';
import { useDs } from '@/shared/theme/ds/ds-context';
import type { DsPreference } from '@/shared/theme/ds/resolve';

export type PfDsNavMode = 'editorial' | 'workstation' | 'layers';

export function pfDsNavModeFromPreference(ds: DsPreference): PfDsNavMode | undefined {
  switch (ds) {
    case 'a':
      return 'editorial';
    case 'b':
      return 'workstation';
    case 'c':
      return 'layers';
    default:
      return undefined;
  }
}

/** Spread onto `nav` roots with `data-pf-slot="sidebar"` or `data-pf-slot="bottom-nav"`. Omits the attribute when DS is off. */
export function usePfDsNavProps(): { 'data-pf-ds-nav'?: PfDsNavMode } {
  const { ds } = useDs();
  const mode = pfDsNavModeFromPreference(ds);
  return mode ? { 'data-pf-ds-nav': mode } : {};
}

/**
 * Applies `data-pf-ds-nav` to an existing nav root when that root lives in a file
 * this wave cannot edit (contractor bottom nav). Prefer `usePfDsNavProps()` on the `<nav>` when allowed.
 */
export function PfDsNavRootSync({ rootSelector }: { rootSelector: string }) {
  const { ds } = useDs();
  const mode = pfDsNavModeFromPreference(ds);

  useLayoutEffect(() => {
    const root = document.querySelector(rootSelector);
    if (!root) return;
    if (mode) root.setAttribute('data-pf-ds-nav', mode);
    else root.removeAttribute('data-pf-ds-nav');
  }, [mode, rootSelector]);

  return null;
}