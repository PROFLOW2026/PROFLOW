'use client';

/** Parked. The public homepage does not mount this. */

import type { ReactNode } from 'react';
import { useDs } from '@/shared/theme/ds/ds-context';
import { MarketingPageA, MarketingPageB, MarketingPageC } from './marketing-design-pages';

/** Off keeps the original homepage tree. A/B/C replace that tree with their own structure. */
export function MarketingDsFrame({
  showDemo,
  children,
}: {
  showDemo: boolean;
  children: ReactNode;
}) {
  const { ds } = useDs();
  if (ds === 'a') return <MarketingPageA showDemo={showDemo} />;
  if (ds === 'b') return <MarketingPageB showDemo={showDemo} />;
  if (ds === 'c') return <MarketingPageC showDemo={showDemo} />;
  return children;
}
