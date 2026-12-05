export const DS_COOKIE_NAME = 'pf-ui-ds';
export const DS_CHANNEL_NAME = 'pf-ui-ds';

export const DS_PREFERENCES = ['off', 'a', 'b', 'c'] as const;
export type DsPreference = (typeof DS_PREFERENCES)[number];

/** Empty ENABLED_DS keeps the product on the existing designs. */
export function isDsFlagEnabled(env?: string | undefined): boolean {
  // Explicit undefined/null means off. Omitting the argument reads the process env.
  const value = arguments.length === 0 ? process.env.NEXT_PUBLIC_ENABLED_DS : env;
  return typeof value === 'string' && value.trim().length > 0;
}

export function resolveProductDs(raw: string | null | undefined, flagOn: boolean): DsPreference {
  if (!flagOn) return 'off';
  if (raw === 'a' || raw === 'b' || raw === 'c') return raw;
  return 'off';
}

/** Null when DS is off, so the document does not request a design stylesheet. */
export function dsStylesheetPath(ds: DsPreference): string | null {
  if (ds === 'off') return null;
  // Static public assets (not an App Router route) — keeps Vercel under the 2048-route cap.
  return `/theme/ds/${ds}.css`;
}
