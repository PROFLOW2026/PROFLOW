'use client';

import { useDs } from '@/shared/theme/ds/ds-context';
import type { DsPreference } from '@/shared/theme/ds/resolve';

const OPTIONS: readonly { value: DsPreference; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'a', label: 'Design A' },
  { value: 'b', label: 'Design B' },
  { value: 'c', label: 'Design C' },
];

/** Public marketing switch. Uses the existing DS cookie. Visible before sign-in. */
export function MarketingDsPicker({ className }: { className?: string }) {
  const { ds, setDs } = useDs();
  return (
    <label className={className} data-pf-mkt-picker="">
      <span className="sr-only">מערכת עיצוב</span>
      <select
        aria-label="מערכת עיצוב"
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
