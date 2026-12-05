'use client';

import { useDs } from '@/shared/theme/ds/ds-context';
import type { DsPreference } from '@/shared/theme/ds/resolve';

const OPTIONS: readonly { value: DsPreference; label: string }[] = [
  { value: 'off', label: 'רגיל' },
  { value: 'a', label: 'עיצוב A' },
  { value: 'b', label: 'עיצוב B' },
  { value: 'c', label: 'עיצוב C' },
];

/** Public marketing switch. Uses the existing DS cookie. Visible before sign-in. */
export function MarketingDsPicker({ className }: { className?: string }) {
  const { ds, setDs } = useDs();
  return (
    <label className={className} data-pf-mkt-picker="">
      <span className="sr-only">מערכת עיצוב</span>
      <select
        aria-label="מערכת עיצוב"
        className="min-h-11 max-w-[9.5rem] rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] px-2 text-sm text-[var(--pf-text-primary)]"
        value={ds}
        onChange={(event) => setDs(event.target.value as DsPreference)}
      >
        {OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
