/** @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DesignProvider } from '@/shared/theme/design/design-provider';
import {
  DesignFinanceSwitch,
  type DesignFinanceSnapshot,
} from '@/shared/theme/design/templates/design-finance-switch';
import { DsProvider } from '@/shared/theme/ds/ds-provider';
import type { DesignPreference } from '@/shared/theme/design/config';
import type { DsPreference } from '@/shared/theme/ds/resolve';

const SNAPSHOT: DesignFinanceSnapshot = {
  margin: null,
  marginRate: null,
  recognized: null,
  collected: null,
  receivable: null,
  contract: null,
  marginVat: null,
  recognizedTitle: null,
  monthCollected: null,
  monthCollectedLabel: null,
  monthCaption: null,
  marginLabel: null,
  marginHint: null,
  rateLabel: null,
  contractLabel: null,
  collectedLabel: null,
  receivableLabel: null,
  urgent: [],
  points: [
    {
      month: '2026-02',
      collected: '10',
      recognized: '20',
      collectedLabel: '10.00',
      recognizedLabel: '20.00',
    },
  ],
};

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('data-pf-ds');
});

function mount(design: DesignPreference, ds: DsPreference) {
  return render(
    <DsProvider ds={ds}>
      <DesignProvider design={design}>
        <DesignFinanceSwitch current={<p>גוף</p>} snapshot={SNAPSHOT} />
      </DesignProvider>
    </DsProvider>,
  );
}

describe('finance chart isolation', () => {
  it('keeps the original V9 chart only when DS is off', async () => {
    mount('v9', 'off');
    await waitFor(() => expect(document.querySelector('[data-pf-design-variant="v9"]')).not.toBeNull());
    expect(document.querySelector('[data-pf-design-landmark="v9-chart-full"]')).not.toBeNull();
    expect(document.querySelector('[data-pf-ds-chart]')).toBeNull();
    expect(screen.getByText('גוף')).toBeVisible();
  });

  it('keeps the original V10 chart only when DS is off', async () => {
    mount('v10', 'off');
    await waitFor(() => expect(document.querySelector('[data-pf-design-variant="v10"]')).not.toBeNull());
    expect(document.querySelector('[data-pf-design-landmark="v10-chart-beside"]')).not.toBeNull();
    expect(document.querySelector('[data-pf-ds-chart]')).toBeNull();
  });

  it('does not add a chart to Current when DS is off', async () => {
    mount('current', 'off');
    await waitFor(() => expect(document.querySelector('[data-pf-design-variant="current"]')).not.toBeNull());
    expect(document.querySelector('[data-pf-design-landmark="v9-chart-full"]')).toBeNull();
    expect(document.querySelector('[data-pf-design-landmark="v10-chart-beside"]')).toBeNull();
    expect(document.querySelector('[data-pf-ds-chart]')).toBeNull();
    expect(screen.getByText('גוף')).toBeVisible();
  });

  it('gives Design A its own chart and does not mount V9 or V10 chrome', async () => {
    mount('v9', 'a');
    await waitFor(() => expect(document.querySelector('[data-pf-ds-chart="a"]')).not.toBeNull());
    expect(document.querySelector('[data-pf-design-landmark="v9-chart-full"]')).toBeNull();
    expect(document.querySelector('[data-pf-design-landmark="v10-chart-beside"]')).toBeNull();
    expect(document.querySelector('.pf-design-finance-v9')).toBeNull();
    expect(document.querySelectorAll('[data-pf-ds-chart]')).toHaveLength(1);
    expect(screen.getByText('גוף')).toBeVisible();
  });

  it('gives Design B its own chart without the V10 chrome', async () => {
    mount('v10', 'b');
    await waitFor(() => expect(document.querySelector('[data-pf-ds-chart="b"]')).not.toBeNull());
    expect(document.querySelector('[data-pf-design-landmark="v10-chart-beside"]')).toBeNull();
    expect(document.querySelector('.pf-design-finance-v10')).toBeNull();
    expect(screen.getByText('10.00')).toBeVisible();
  });

  it('gives Design C one svg chart', async () => {
    mount('current', 'c');
    await waitFor(() => expect(document.querySelector('[data-pf-ds-chart="c"] svg')).not.toBeNull());
    expect(document.querySelector('[data-pf-design-landmark="v9-chart-full"]')).toBeNull();
    expect(document.querySelectorAll('[data-pf-ds-chart]')).toHaveLength(1);
  });
});
