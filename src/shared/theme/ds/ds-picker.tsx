'use client';

import { useLocale } from 'next-intl';
import { DS_PREFERENCES, type DsPreference } from './resolve';
import { useDs } from './ds-context';

const LABELS: Record<string, Record<DsPreference, string>> = {
  he: { off: 'כבוי', a: 'עיצוב A', b: 'עיצוב B', c: 'עיצוב C' },
  ar: { off: 'إيقاف', a: 'تصميم A', b: 'تصميم B', c: 'تصميم C' },
  en: { off: 'Off', a: 'Design A', b: 'Design B', c: 'Design C' },
  ru: { off: 'Выкл', a: 'Дизайн A', b: 'Дизайн B', c: 'Дизайн C' },
};

const GROUP: Record<string, string> = {
  he: 'מערכת עיצוב',
  ar: 'نظام التصميم',
  en: 'Design system',
  ru: 'Система оформления',
};

export function DsPicker({ className }: { className?: string }) {
  const { ds, setDs } = useDs();
  const locale = useLocale();
  const lang = locale.startsWith('ar') ? 'ar' : locale.startsWith('ru') ? 'ru' : locale.startsWith('en') ? 'en' : 'he';
  const labels: Record<DsPreference, string> = LABELS[lang] ?? {
    off: 'Off',
    a: 'Design A',
    b: 'Design B',
    c: 'Design C',
  };
  const groupLabel = GROUP[lang] ?? GROUP.en ?? 'Design system';

  return (
    <label className={className} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.75rem' }}>
      <span className="sr-only">{groupLabel}</span>
      <select
        aria-label={groupLabel}
        value={ds}
        onChange={(event) => setDs(event.target.value as DsPreference)}
        style={{
          font: 'inherit',
          padding: '0.25rem 0.4rem',
          borderRadius: 'var(--pf-radius-md, 6px)',
          border: '1px solid var(--pf-border-default)',
          background: 'var(--pf-bg-surface)',
          color: 'var(--pf-text-primary)',
        }}
      >
        {DS_PREFERENCES.map((value) => (
          <option key={value} value={value}>
            {labels[value]}
          </option>
        ))}
      </select>
    </label>
  );
}
