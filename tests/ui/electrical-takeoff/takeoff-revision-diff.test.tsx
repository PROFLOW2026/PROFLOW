import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import heTakeoff from '@/locales/he-IL/takeoff.json';
import heCommon from '@/locales/he-IL/common.json';
import { TakeoffApiProvider } from '@/modules/electrical-takeoff/ui/api-provider';
import { TakeoffRevisionDiffPanel } from '@/modules/electrical-takeoff/ui/takeoff-revision-diff-panel';
import { createMockTakeoffApi } from '@/modules/electrical-takeoff/ui/mock-api';
import type { RevisionBoqDiffRow, TakeoffClientApi } from '@/modules/electrical-takeoff/domain/contracts';

function wrap(ui: ReactNode) {
  return (
    <NextIntlClientProvider locale="he-IL" messages={{ takeoff: heTakeoff, common: heCommon }}>
      <div dir="rtl" className="min-w-0 max-w-full overflow-x-hidden">
        {ui}
      </div>
    </NextIntlClientProvider>
  );
}

describe('TakeoffRevisionDiffPanel', () => {
  it('shows diff rows without horizontal scroll containers', async () => {
    const approvals = [
      {
        id: 'a-new',
        approvedAtIso: '2026-01-02T10:00:00.000Z',
        reopenedAtIso: null,
        ruleSetVersion: 2,
        sequence: 2,
      },
      {
        id: 'a-old',
        approvedAtIso: '2026-01-01T10:00:00.000Z',
        reopenedAtIso: '2026-01-03T10:00:00.000Z',
        ruleSetVersion: 1,
        sequence: 1,
      },
    ];
    const diffRows: RevisionBoqDiffRow[] = [
      {
        kind: 'qty_changed',
        itemKey: 'device_count|power.socket.single|קומה 1||count-each',
        typeKey: 'power.socket.single',
        floorLabel: 'קומה 1',
        previousQty: 2,
        nextQty: 4,
      },
    ];
    const base = createMockTakeoffApi('default');
    const api: TakeoffClientApi = {
      ...base,
      listAnalysisApprovals: vi.fn().mockResolvedValue(approvals),
      compareApprovalBoq: vi.fn().mockResolvedValue(diffRows),
    };

    const { container } = render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffRevisionDiffPanel analysisId="analysis-demo" catalog={[]} />
        </TakeoffApiProvider>,
      ),
    );

    await waitFor(() => expect(screen.getByTestId('takeoff-revision-diff')).toBeVisible());
    await waitFor(() => expect(screen.getAllByTestId('takeoff-revision-diff-row').length).toBe(1));
    expect(container.querySelector('[data-testid="takeoff-revision-diff"]')?.className).toContain('min-w-0');
    const qtyChange = heTakeoff.revisions.qtyChange
      .replace('{previous}', '2')
      .replace('{next}', '4')
      .replace('{unit}', '');
    expect(screen.getByTestId('takeoff-revision-diff-row')).toHaveTextContent(qtyChange);
  });

  it('renders added, removed, qty_changed, and length_changed rows', async () => {
    const approvals = [
      {
        id: 'a-new',
        approvedAtIso: '2026-06-15T10:00:00.000Z',
        reopenedAtIso: null,
        ruleSetVersion: 2,
        sequence: 2,
      },
      {
        id: 'a-old',
        approvedAtIso: '2026-06-02T10:00:00.000Z',
        reopenedAtIso: null,
        ruleSetVersion: 1,
        sequence: 1,
      },
    ];
    const diffRows: RevisionBoqDiffRow[] = [
      { kind: 'added', itemKey: 'k-add', typeKey: 'power.socket.double', floorLabel: 'קומה 2', previousQty: null, nextQty: 1 },
      { kind: 'removed', itemKey: 'k-rem', typeKey: 'lighting.spot', floorLabel: 'קומה 1', previousQty: 3, nextQty: null },
      {
        kind: 'qty_changed',
        itemKey: 'k-qty',
        typeKey: 'power.socket.single',
        floorLabel: 'קומה 1',
        previousQty: 2,
        nextQty: 4,
      },
      {
        kind: 'length_changed',
        itemKey: 'k-len',
        typeKey: 'linear.tray',
        floorLabel: 'קומה 1',
        previousQty: 10,
        nextQty: 12.5,
        previousLengthMeters: 10,
        nextLengthMeters: 12.5,
      },
    ];
    const base = createMockTakeoffApi('default');
    const api: TakeoffClientApi = {
      ...base,
      listAnalysisApprovals: vi.fn().mockResolvedValue(approvals),
      compareApprovalBoq: vi.fn().mockResolvedValue(diffRows),
    };

    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffRevisionDiffPanel analysisId="analysis-demo" catalog={[]} />
        </TakeoffApiProvider>,
      ),
    );

    await waitFor(() => expect(screen.getAllByTestId('takeoff-revision-diff-row')).toHaveLength(4));
    const rowText = screen.getAllByTestId('takeoff-revision-diff-row').map((el) => el.textContent ?? '');
    const kinds = heTakeoff.revisions.kind;
    for (const label of [kinds.added, kinds.removed, kinds.qty_changed, kinds.length_changed]) {
      expect(rowText.some((text) => text.includes(label))).toBe(true);
    }
  });

  it('shows empty state when there are no approvals', async () => {
    const base = createMockTakeoffApi('default');
    const api: TakeoffClientApi = {
      ...base,
      listAnalysisApprovals: vi.fn().mockResolvedValue([]),
      compareApprovalBoq: vi.fn().mockResolvedValue([]),
    };
    render(
      wrap(
        <TakeoffApiProvider api={api}>
          <TakeoffRevisionDiffPanel analysisId="analysis-demo" catalog={[]} />
        </TakeoffApiProvider>,
      ),
    );
    await waitFor(() => expect(screen.getByTestId('takeoff-revision-diff-empty')).toBeVisible());
  });
});