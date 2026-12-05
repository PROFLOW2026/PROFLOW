'use client';

import dynamic from 'next/dynamic';

/** Client boundary so `ssr: false` is legal for the Design C Three accent. */
export const DsMotionAccentLazy = dynamic(
  () => import('@/shared/theme/ds/motion-c/ds-motion-accent').then((mod) => mod.DsMotionAccent),
  { ssr: false },
);
