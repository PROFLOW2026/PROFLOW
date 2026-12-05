/** @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MarketingDsFrame } from '@/modules/marketing/ui/marketing-ds-frame';
import { MarketingDsPicker } from '@/modules/marketing/ui/marketing-ds-picker';
import heMarketing from '@/locales/he-IL/marketing.json';
import { DsProvider } from '@/shared/theme/ds/ds-provider';
import type { DsPreference } from '@/shared/theme/ds/resolve';

vi.mock('@/shared/i18n/navigation', () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => <a href={href}>{children}</a>,
}));

beforeEach(() => {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

afterEach(() => cleanup());

function mount(ds: DsPreference) {
  return render(
    <NextIntlClientProvider locale="he-IL" messages={{ marketing: heMarketing }}>
      <DsProvider ds={ds}>
        <MarketingDsPicker />
        <MarketingDsFrame showDemo={false}>
          <p data-pf-original="">דף מקורי</p>
        </MarketingDsFrame>
      </DsProvider>
    </NextIntlClientProvider>,
  );
}

describe('public marketing design picker', () => {
  it('keeps the original homepage when Off is selected', () => {
    mount('off');
    expect(screen.getByRole('combobox', { name: 'מערכת עיצוב' })).toHaveValue('off');
    expect(screen.getByText('דף מקורי')).toBeVisible();
    expect(document.querySelector('[data-pf-mkt="a"]')).toBeNull();
  });

  it('renders a distinct structure for Design A, B, and C', () => {
    const { rerender } = mount('a');
    expect(document.querySelector('[data-pf-mkt="a"] .pf-mkt-a-frame')).not.toBeNull();
    expect(screen.queryByText('דף מקורי')).not.toBeInTheDocument();

    rerender(
      <NextIntlClientProvider locale="he-IL" messages={{ marketing: heMarketing }}>
        <DsProvider ds="b">
          <MarketingDsFrame showDemo={false}>
            <p>דף מקורי</p>
          </MarketingDsFrame>
        </DsProvider>
      </NextIntlClientProvider>,
    );
    expect(document.querySelector('[data-pf-mkt="b"] table')).not.toBeNull();
    expect(document.querySelector('[data-pf-mkt="a"]')).toBeNull();

    rerender(
      <NextIntlClientProvider locale="he-IL" messages={{ marketing: heMarketing }}>
        <DsProvider ds="c">
          <MarketingDsFrame showDemo={false}>
            <p>דף מקורי</p>
          </MarketingDsFrame>
        </DsProvider>
      </NextIntlClientProvider>,
    );
    expect(document.querySelector('[data-pf-mkt="c"] [data-pf-mkt-stage]')).not.toBeNull();
    expect(document.querySelector('[data-pf-mkt-webgl="on"]')).toBeNull();
  });
});
