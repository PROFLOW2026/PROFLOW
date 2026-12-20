import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './owner-density.css';
import './main-app-list.css';

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};
import { assertOwnerAppSurface } from '@/modules/employee-app/application/session-guard';
import { withOrgContext } from '@/shared/auth/session';

/**
 * Authenticated application frame for all product routes under (app).
 * The public homepage lives at `[locale]/page.tsx` (outside this group)
 * so anonymous visitors never enter AppShell - and never reach ungated
 * product pages through an anonymous layout pass-through.
 *
 * Employee App sessions are redirected server-side before AppShell renders.
 */
export default async function AppLayout({ children }: { children: ReactNode }) {
  await withOrgContext(async (context) => {
    assertOwnerAppSurface(context);
  });

  return children;
}
