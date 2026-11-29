import { describe, expect, it } from 'vitest';
import type { Boq, BoqLine } from '@/modules/electrical-takeoff/domain/contracts';
import { diffApprovedBoq } from '@/modules/electrical-takeoff/domain/revision-boq-diff';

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

describe('diffApprovedBoq', () => {
  it('reports added, removed, qty_changed and length_changed without mutating snapshots', () => {
    const socket = 'device_count|power.socket.single|קומה 1||count-each';
    const spot = 'fixture_count|lighting.spot|קומה 1||count-each';
    const tray = 'length|linear.tray|קומה 1||linear';
    const previous = boq([
      line({ key: socket, quantity: 3, lineKind: 'device_count' }),
      line({ key: spot, quantity: 2, lineKind: 'fixture_count', typeKey: 'lighting.spot', category: 'lighting' }),
      line({
        key: tray,
        quantity: 10,
        lineKind: 'length',
        typeKey: 'linear.tray',
        category: 'conduit_tray',
        unit: 'מ"א',
      }),
      line({
        key: tray,
        quantity: 2.5,
        lineKind: 'length',
        typeKey: 'linear.tray',
        category: 'conduit_tray',
        unit: 'מ"א',
      }),
    ]);
    const next = boq([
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
    const previousJson = JSON.stringify(previous);
    const nextJson = JSON.stringify(next);

    expect(diffApprovedBoq(previous, next)).toEqual([
      {
        kind: 'added',
        itemKey: 'device_count|power.socket.double|קומה 2||count-each',
        typeKey: 'power.socket.double',
        floorLabel: 'קומה 2',
        previousQty: null,
        nextQty: 1,
      },
      {
        kind: 'qty_changed',
        itemKey: socket,
        typeKey: 'power.socket.single',
        floorLabel: 'קומה 1',
        previousQty: 3,
        nextQty: 5,
      },
      {
        kind: 'removed',
        itemKey: spot,
        typeKey: 'lighting.spot',
        floorLabel: 'קומה 1',
        previousQty: 2,
        nextQty: null,
      },
      {
        kind: 'length_changed',
        itemKey: tray,
        typeKey: 'linear.tray',
        floorLabel: 'קומה 1',
        previousQty: 12.5,
        nextQty: 14,
        previousLengthMeters: 12.5,
        nextLengthMeters: 14,
      },
    ]);
    expect(JSON.stringify(previous)).toBe(previousJson);
    expect(JSON.stringify(next)).toBe(nextJson);
  });

  it('treats a floor move as added and removed, and ignores excluded rows', () => {
    const floor1 = 'device_count|power.socket.single|קומה 1||count-each';
    const floor2 = 'device_count|power.socket.single|קומה 2||count-each';
    const rows = diffApprovedBoq(
      boq([
        line({ key: floor1, quantity: 4, lineKind: 'device_count' }),
        line({ key: 'device_count|other|קומה 1||count-each', quantity: 9, lineKind: 'device_count', typeKey: 'other', excluded: true }),
      ]),
      boq([line({ key: floor2, quantity: 4, lineKind: 'device_count', floor: 'קומה 2' })]),
    );
    expect(rows.map((row) => row.kind)).toEqual(['removed', 'added']);
    expect(rows.find((row) => row.kind === 'added')?.floorLabel).toBe('קומה 2');
    expect(rows.find((row) => row.kind === 'removed')?.previousQty).toBe(4);
  });
});
