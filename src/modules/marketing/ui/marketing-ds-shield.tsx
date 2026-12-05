'use client';

import { useLayoutEffect } from 'react';
import { holdMarketingDs } from '@/shared/theme/ds/ds-document-hold';

const BOOT =
  "document.documentElement.setAttribute('data-pf-ds','off');document.querySelectorAll('link[data-pf-ds-sheet]').forEach(function(n){n.remove();});";

/** Keeps the public homepage on the original tokens, whatever the in-app DS cookie is. */
export function MarketingDsShield() {
  useLayoutEffect(() => holdMarketingDs(), []);
  return <script suppressHydrationWarning dangerouslySetInnerHTML={{ __html: BOOT }} />;
}
