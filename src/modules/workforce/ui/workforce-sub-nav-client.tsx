'use client';

import {
  MainAppDetailTabsList,
  MainAppDetailTabsShell,
  MainAppDetailTabsTrigger,
} from '@/components/patterns/main-app/main-app-detail-tabs-shell';
import { Link, useRouter } from '@/shared/i18n/navigation';

export type WorkforceTab = 'employees' | 'time' | 'attendance' | 'approvals' | 'timesheets';

export interface WorkforceSubNavTab {
  readonly value: WorkforceTab;
  readonly href: string;
  readonly label: string;
}

interface WorkforceSubNavClientProps {
  readonly active: WorkforceTab;
  readonly tabs: readonly WorkforceSubNavTab[];
}

/**
 * Client tab strip: TabsTrigger `asChild` + Link must share a client boundary
 * (RSC-passed Link children break Radix Slot).
 */
export function WorkforceSubNavClient({ active, tabs }: WorkforceSubNavClientProps) {
  const router = useRouter();

  function prefetchTab(href: string) {
    router.prefetch(href);
  }

  return (
    <MainAppDetailTabsShell value={active}>
      <MainAppDetailTabsList>
        {tabs.map((tab) => (
          <MainAppDetailTabsTrigger key={tab.value} value={tab.value} asChild>
            <Link
              href={tab.href}
              prefetch={false}
              onPointerEnter={() => prefetchTab(tab.href)}
              onPointerDown={() => prefetchTab(tab.href)}
            >
              {tab.label}
            </Link>
          </MainAppDetailTabsTrigger>
        ))}
      </MainAppDetailTabsList>
    </MainAppDetailTabsShell>
  );
}
