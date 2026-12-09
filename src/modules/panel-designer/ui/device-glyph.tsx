import type { DeviceFamily } from '../domain/catalog';

/** Physical DIN face. This is not the single-line electrical symbol. Width is estimated. */
export function DeviceFace({
  family,
  tag,
  rating,
  poles,
}: {
  family: DeviceFamily;
  tag: string;
  rating: string;
  poles: number;
}) {
  const levers = Math.max(1, Math.min(poles, 4));
  return (
    <svg viewBox="0 0 80 120" className="h-full w-full" aria-hidden="true">
      <rect x="2" y="2" width="76" height="116" rx="4" fill="var(--pf-surface)" stroke="currentColor" strokeWidth="2" />
      <rect x="8" y="8" width="64" height="14" rx="2" fill="var(--pf-surface-muted)" />
      <text x="40" y="18" textAnchor="middle" fontSize="9" fill="currentColor">{tag}</text>
      {Array.from({ length: levers }, (_, index) => {
        const x = 12 + index * (56 / levers);
        return (
          <g key={index}>
            <rect x={x} y="30" width={Math.max(8, 48 / levers)} height="36" rx="2" fill="var(--pf-surface-muted)" stroke="currentColor" />
            <rect x={x + 2} y="34" width={Math.max(4, 48 / levers - 4)} height="14" rx="1" fill="currentColor" />
          </g>
        );
      })}
      {family === 'rcd' || family === 'rcbo' ? <circle cx="40" cy="78" r="6" fill="none" stroke="currentColor" strokeWidth="1.5" /> : null}
      {family === 'indicator' ? <circle cx="40" cy="78" r="7" fill="currentColor" /> : null}
      {family === 'spd' ? <path d="M28 72 L40 88 L52 72" fill="none" stroke="currentColor" strokeWidth="1.5" /> : null}
      {family === 'contactor' || family === 'relay' ? <rect x="26" y="70" width="28" height="14" fill="none" stroke="currentColor" /> : null}
      {family === 'timer' ? <circle cx="40" cy="78" r="8" fill="none" stroke="currentColor" /> : null}
      {family === 'terminal' ? <rect x="30" y="70" width="20" height="16" fill="currentColor" opacity="0.25" /> : null}
      <text x="40" y="108" textAnchor="middle" fontSize="8" fill="currentColor">{rating}</text>
    </svg>
  );
}

/** Electrical symbol for the single-line drawing. Separate from the physical face. */
export function SingleLineSymbol({ family }: { family: DeviceFamily | 'source' }) {
  if (family === 'source') {
    return (
      <svg viewBox="0 0 48 28" className="h-7 w-12" aria-hidden="true">
        <path d="M4 14 H44" stroke="currentColor" strokeWidth="1.5" />
        <path d="M16 6 L24 14 L16 22" fill="none" stroke="currentColor" />
      </svg>
    );
  }
  if (family === 'rcd' || family === 'rcbo') {
    return (
      <svg viewBox="0 0 48 36" className="h-9 w-12" aria-hidden="true">
        <path d="M24 2 V10" stroke="currentColor" />
        <circle cx="24" cy="18" r="8" fill="none" stroke="currentColor" />
        <path d="M24 26 V34" stroke="currentColor" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 48 36" className="h-9 w-12" aria-hidden="true">
      <path d="M24 2 V10" stroke="currentColor" />
      <rect x="12" y="10" width="24" height="16" fill="none" stroke="currentColor" />
      <path d="M24 26 V34" stroke="currentColor" />
    </svg>
  );
}
