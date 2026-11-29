import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrgContext } from '@/shared/auth/context';
import type { Boq, BoqLine } from '@/modules/electrical-takeoff/domain/contracts';
import { freezeApprovedBoq } from '@/modules/electrical-takeoff/domain/approved-boq';

vi.mock('@/modules/electrical-takeoff/application/access', () => ({
  assertAnalysisAccess: vi.fn(async () => undefined),
  internalActorFrom: (ctx: unknown) => ctx,
}));

const findApproval = vi.fn();

vi.mock('@/modules/electrical-takeoff/data/takeoff.repository', () => ({
  findApproval: (...args: unknown[]) => findApproval(...args),
  listApprovalsForAnalysis: vi.fn(),
}));

const { compareApprovalBoqUseCase } = await import(
  '@/modules/electrical-takeoff/application/approval-revisions'
);

function line(overrides: Partial<BoqLine> & Pick<BoqLine, 'key' | 'quantity' | 'lineKind'>): BoqLine {
  return {
    typeKey: 'power.socket.single',
    label: 'שקע',
    category: 'power',
    unit: 'יח',
    floor: 'קומה 1',
    areaId: null,
    ruleId: 'count-each',
    detectionIds: [],
    breakdown: { high: 0, medium: 0, low: 0, unclassified: 0, userAdded: 0, userConfirmed: 0 },
    verified: true,
    excluded: false,
    ...overrides,
  };
}

function boq(lines: BoqLine[]): Boq {
  return {
    lines,
    unclassifiedCount: 0,
    needsReviewCount: 0,
    completeness: {
      sheetsTotal: 1,
      sheetsFullyAnalyzed: 1,
      partialSheets: [],
      skippedSheets: [],
      xrefsMissing: [],
      scaleUnverifiedSheets: [],
    },
    warnings: [],
    state: 'approved',
  };
}

function orgContext(): OrgContext {
  return {
    organizationId: 'org-a',
    userId: 'user-a',
    permissions: new Set(),
    db: {},
  } as unknown as OrgContext;
}

function approvalRow(
  id: string,
  analysisId: string,
  snapshot: Boq,
  restoreComplete: boolean,
) {
  return {
    id,
    analysisId,
    organizationId: 'org-a',
    boqJson: snapshot,
    restoreComplete,
    librarySnapshot: restoreComplete ? [{ typeKey: 'power.socket.single' }] : [],
    catalogSnapshot: [],
    detectionsSnapshot: [],
    linearSnapshot: [],
  };
}

describe('compareApprovalBoqUseCase', () => {
  beforeEach(() => {
    findApproval.mockReset();
  });

  it('diffs qty, length, added, and removed from boq_json only (ignores restore_complete / library_snapshot)', async () => {
    const analysisId = 'analysis-3643';
    const socket = 'device_count|power.socket.single|קומה 1||count-each';
    const spot = 'fixture_count|lighting.spot|קומה 1||count-each';
    const tray = 'length|linear.tray|קומה 1||linear';
    const previousBoq = boq([
      line({ key: socket, quantity: 3, lineKind: 'device_count' }),
      line({
        key: spot,
        quantity: 2,
        lineKind: 'fixture_count',
        typeKey: 'lighting.spot',
        category: 'lighting',
      }),
      line({
        key: tray,
        quantity: 12.5,
        lineKind: 'length',
        typeKey: 'linear.tray',
        category: 'conduit_tray',
        unit: 'מ"א',
      }),
    ]);
    const nextBoq = boq([
      line({ key: socket, quantity: 5, lineKind: 'device_count' }),
      line({
        key: tray,
        quantity: 14,
        lineKind: 'length',
        typeKey: 'linear.tray',
        category: 'conduit_tray',
        unit: 'מ"א',
      }),
      line({
        key: 'device_count|power.socket.double|קומה 2||count-each',
        quantity: 1,
        lineKind: 'device_count',
        typeKey: 'power.socket.double',
        floor: 'קומה 2',
      }),
    ]);
    findApproval.mockImplementation(async (_db, _orgId, approvalId: string) => {
      if (approvalId === 'historic') {
        return approvalRow('historic', analysisId, previousBoq, false);
      }
      if (approvalId === 'current') {
        return approvalRow('current', analysisId, nextBoq, true);
      }
      return null;
    });

    const rows = await compareApprovalBoqUseCase(orgContext(), analysisId, 'historic', 'current');
    expect(rows.map((row) => row.kind).sort()).toEqual(['added', 'length_changed', 'qty_changed', 'removed']);
  });

  it('returns an empty diff when both approval ids are the same', async () => {
    await expect(
      compareApprovalBoqUseCase(orgContext(), 'analysis-1', 'same', 'same'),
    ).resolves.toEqual([]);
    expect(findApproval).not.toHaveBeenCalled();
  });
});

describe('historical approval read-only contract', () => {
  it('freezeApprovedBoq still serves export/open from boq_json when library_snapshot is empty', () => {
    const approvedSnapshot = boq([line({ key: 'device_count|power.socket.single|קומה 1||count-each', quantity: 7, lineKind: 'device_count' })]);
    const live = boq([
      line({ key: 'device_count|power.socket.single|קומה 1||count-each', quantity: 99, lineKind: 'device_count', label: 'שם חי' }),
    ]);
    const frozen = freezeApprovedBoq(approvedSnapshot, live);
    expect(frozen.lines[0]?.quantity).toBe(7);
    expect(frozen.lines[0]?.label).toBe('שקע');
    expect(frozen.state).toBe('approved');
  });
});