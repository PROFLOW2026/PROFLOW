'use client';

import { useState, type ReactNode } from 'react';
import type { DesignRouteFamily } from '../route-family';

const FAMILY_LABEL: Record<DesignRouteFamily, string> = {
  'dev-harness': '',
  'public-auth': '',
  'public-live': '',
  'home-dual': 'לוח',
  engine: '',
  print: '',
  settings: 'הגדרות',
  finance: 'כספים',
  'surface-home': 'היום',
  'project-home': 'פרויקט',
  form: 'טופס',
  detail: 'פירוט',
  list: 'רשימה',
};

function hasSecondaryContent(secondary: ReactNode): boolean {
  if (secondary == null || secondary === false || secondary === true) return false;
  if (typeof secondary === 'string') return secondary.trim().length > 0;
  if (Array.isArray(secondary)) return secondary.some((item) => hasSecondaryContent(item));
  return true;
}

/**
 * Structural chrome for one family. Rendered after the page body so the body
 * stays the first child and a design switch does not remount fields or filters.
 * It does not invent money, tasks, or navigation.
 * V10 secondary detail is shown only when a screen supplies real content.
 */
export function DesignFamilyChrome({
  family,
  design,
  secondary,
}: {
  family: DesignRouteFamily;
  design: 'v9' | 'v10';
  secondary?: ReactNode;
}) {
  const [secondaryOpen, setSecondaryOpen] = useState(false);
  const label = FAMILY_LABEL[family];
  if (!label) return null;

  if (design === 'v9') {
    return (
      <header data-pf-design-landmark="v9-family" className="pf-design-family-band pf-design-finance-chrome">
        <p className="pf-design-kicker">{label}</p>
        {family === 'list' ? <p data-pf-design-landmark="v9-table-note">טבלה מלאה. אין קיפול עמודות.</p> : null}
      </header>
    );
  }

  const showSecondary =
    (family === 'detail' || family === 'list' || family === 'project-home') &&
    hasSecondaryContent(secondary);

  return (
    <div data-pf-design-landmark="v10-family" className="pf-design-family-band pf-design-finance-chrome">
      <p className="pf-design-kicker">{label}</p>
      {showSecondary ? (
        <>
          <button
            type="button"
            className="pf-design-fold-toggle"
            aria-expanded={secondaryOpen}
            onClick={() => setSecondaryOpen((open) => !open)}
          >
            {secondaryOpen ? 'הסתר פירוט משני' : 'פירוט משני'}
          </button>
          {secondaryOpen ? (
            <div data-pf-design-landmark="v10-secondary">{secondary}</div>
          ) : (
            <div data-pf-design-landmark="v10-secondary" hidden>
              {secondary}
            </div>
          )}
        </>
      ) : null}
    </div>
  );
}
