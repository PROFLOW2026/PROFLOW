'use client';

import dynamic from 'next/dynamic';
import { useSyncExternalStore } from 'react';
import { shouldRunMotionC } from '@/shared/theme/ds/motion-c/motion-c-guard';

const MassingWebgl = dynamic(() => import('./marketing-massing-webgl').then((mod) => mod.MarketingMassingWebgl), {
  ssr: false,
});

function reducedMedia(): MediaQueryList | null {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null;
  return window.matchMedia('(prefers-reduced-motion: reduce)');
}

function subscribeReduced(onChange: () => void): () => void {
  const media = reducedMedia();
  if (!media) return () => {};
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

function readReduced(): boolean {
  return reducedMedia()?.matches ?? true;
}

/** Static floor-plate illustration. WebGL mounts only for Design C with motion on. */
export function MarketingMassing() {
  const reduce = useSyncExternalStore(subscribeReduced, readReduced, () => true);
  const live = shouldRunMotionC('c', reduce);
  return (
    <div className="pf-mkt-c-stage" data-pf-mkt-stage="" data-pf-mkt-webgl={live ? 'on' : 'off'}>
      <svg className="pf-mkt-c-massing" viewBox="0 0 420 300" role="img" aria-label="המחשת מסה סכמטית, לא תוצר כתב כמויות">
        <ellipse cx="210" cy="248" rx="118" ry="22" className="pf-mkt-c-shadow" />
        <rect x="24" y="232" width="372" height="36" rx="6" className="pf-mkt-c-ground" />
        <polygon points="92,218 210,178 328,218 210,258" className="pf-mkt-c-plate" />
        <polygon points="106,188 210,148 314,188 210,228" className="pf-mkt-c-plate" />
        <polygon points="118,158 210,118 302,158 210,198" className="pf-mkt-c-plate" />
        <polygon points="132,128 210,88 288,128 210,168" className="pf-mkt-c-plate pf-mkt-c-plate-top" />
        <rect x="198" y="78" width="24" height="150" className="pf-mkt-c-core" />
        <polygon points="278,58 318,78 318,210 278,190" className="pf-mkt-c-glass" />
      </svg>
      {live ? <MassingWebgl /> : null}
      <p className="pf-mkt-c-stage-note">המחשה סכמטית. לא מודל בניין ולא פלט כתב כמויות.</p>
    </div>
  );
}
