import { describe, expect, it } from 'vitest';
import {
  areaFromModelUnits,
  axisAlignedOverlapM2,
  circleAreaM2,
  distanceMeters,
  metersPerPxFromDistance,
  netAreaM2,
  pipeInsulationEnvelopeM2,
  polygonArea,
  straightDuctEnvelopeM2,
} from '@/modules/electrical-takeoff/domain/area-measure';
import { areaQuantityLines } from '@/modules/electrical-takeoff/domain/measurement-boq';
import { diffApprovedBoq } from '@/modules/electrical-takeoff/domain/revision-boq-diff';
import { applyLinearEdits, linearForBoq } from '@/modules/electrical-takeoff/domain/linear';
import { appendRoutePoint, joinRoutes } from '@/modules/electrical-takeoff/domain/route-measure';
import type { Boq, SheetDto, WorkerLinear } from '@/modules/electrical-takeoff/domain/contracts';

const TOL = 1e-9;

function expectClose(actual: number | null, expected: number, label: string) {
  expect(actual, label).not.toBeNull();
  const deviation = Math.abs((actual ?? 0) - expected);
  expect(deviation, `${label} expected ${expected} actual ${actual} deviation ${deviation}`).toBeLessThanOrEqual(TOL);
}

const sheet = {
  sheetKey: 'model',
  fileId: 'file',
  name: 'model',
  kind: 'dwg_model',
  index: 0,
  widthPx: 1000,
  heightPx: 1000,
  previewUrl: null,
  floorLabel: 'קומה 1',
  scale: { ratio: null, metersPerPreviewPx: 1, verified: true, source: 'user' },
  analyzed: 'full',
  xrefsMissing: [],
  hiddenByLayers: 0,
} satisfies SheetDto;

describe('area measure', () => {
  it('measures a 4 by 5 rectangle as 20 square metres', () => {
    const measured = polygonArea([[0, 0], [4, 0], [4, 5], [0, 5]], 1, { close: true });
    expect(measured.status).toBe('ok');
    expectClose(measured.areaM2, 20, 'rectangle');
  });

  it('measures a base-6 height-4 triangle as 12 square metres', () => {
    const measured = polygonArea([[0, 0], [6, 0], [0, 4]], 1, { close: true });
    expectClose(measured.areaM2, 12, 'triangle');
  });

  it('measures an L polygon as 16 square metres', () => {
    const measured = polygonArea([[0, 0], [6, 0], [6, 2], [2, 2], [2, 4], [0, 4]], 1, { close: true });
    expectClose(measured.areaM2, 16, 'L');
  });

  it('uses the analytic circle and reports the sampled deviation separately', () => {
    const exact = circleAreaM2(2);
    expectClose(exact, 4 * Math.PI, 'circle');
    const steps = 32;
    const ring: [number, number][] = [];
    for (let i = 0; i < steps; i++) {
      const angle = (i / steps) * Math.PI * 2;
      ring.push([2 * Math.cos(angle), 2 * Math.sin(angle)]);
    }
    const sampled = polygonArea(ring, 1, { close: true });
    const deviation = Math.abs((sampled.areaM2 ?? 0) - 4 * Math.PI);
    expect(deviation).toBeGreaterThan(0);
    expect(deviation).toBeLessThan(0.2);
  });

  it('subtracts an opening of 2 from a gross area of 20', () => {
    const net = netAreaM2(20, 2);
    expect(net).toEqual({ netM2: 18 });
  });

  it('keeps separate regions and reports their overlap', () => {
    const left = polygonArea([[0, 0], [4, 0], [4, 5], [0, 5]], 1, { close: true });
    const right = polygonArea([[2, 0], [6, 0], [6, 5], [2, 5]], 1, { close: true });
    expectClose(left.areaM2, 20, 'left region');
    expectClose(right.areaM2, 20, 'right region');
    expectClose(axisAlignedOverlapM2({ x: 0, y: 0, w: 4, h: 5 }, { x: 2, y: 0, w: 4, h: 5 }, 1), 10, 'overlap');
  });

  it('does not invent area for an open or self-intersecting polygon', () => {
    expect(polygonArea([[0, 0], [4, 0], [4, 5]], 1).status).toBe('open');
    expect(polygonArea([[0, 0], [1, 1], [0, 1], [1, 0]], 1, { close: true }).status).toBe('self_intersection');
  });

  it('converts square millimetres with the square of the unit factor', () => {
    expectClose(areaFromModelUnits(4_000 * 5_000, 0.001), 20, 'mm');
    expect(areaFromModelUnits(20, null)).toBeNull();
  });

  it('scales area by the square of a linear scale change', () => {
    const base = polygonArea([[0, 0], [4, 0], [4, 5], [0, 5]], 1, { close: true }).areaM2 ?? 0;
    const doubled = polygonArea([[0, 0], [4, 0], [4, 5], [0, 5]], 2, { close: true }).areaM2 ?? 0;
    expectClose(doubled, base * 4, 'scale square');
  });

  it('measures straight duct envelopes and refuses an unknown section', () => {
    expectClose(straightDuctEnvelopeM2({ shape: 'rect', widthM: 0.6, heightM: 0.4, lengthM: 10 }), 20, 'rect duct');
    expectClose(straightDuctEnvelopeM2({ shape: 'round', diameterM: 0.5, lengthM: 10 }), 5 * Math.PI, 'round duct');
    expect(straightDuctEnvelopeM2({ shape: 'transition' })).toBeNull();
    expect(pipeInsulationEnvelopeM2(null, 10)).toBeNull();
    expectClose(pipeInsulationEnvelopeM2(0.05, 10), 0.5 * Math.PI, 'pipe envelope');
  });

  it('calibrates from a known 4 metre distance and checks a second distance', () => {
    const factor = metersPerPxFromDistance(0, 0, 100, 0, 4);
    expectClose(factor, 0.04, 'calibration');
    expectClose(distanceMeters(0, 0, 250, 0, factor), 10, 'check distance');
    expect(metersPerPxFromDistance(0, 0, 0, 0, 4)).toBeNull();
  });

  it('applies a floor multiplier without merging metres and square metres', () => {
    const result = areaQuantityLines(
      [{ id: 'a1', sheetKey: 'model', name: 'אזור', polygon: [[0, 0], [4, 0], [4, 5], [0, 5]], source: 'user' }],
      [sheet],
      [{ op: 'set_sheet_multiplier', sheetKey: 'model', multiplier: 2 }],
      'draft',
    );
    expect(result.lines).toHaveLength(1);
    expect(result.lines[0]?.unit).toBe('מ"ר');
    expectClose(result.lines[0]?.measuredQuantity ?? null, 20, 'measured');
    expectClose(result.lines[0]?.quantity ?? null, 40, 'with multiplier');
  });

  it('reports an area change between revisions separately from a count', () => {
    const base = { state: 'approved', warnings: [], needsReviewCount: 0, completeness: { sheetsTotal: 1, sheetsFullyAnalyzed: 1, partialSheets: [], skippedSheets: [], xrefsMissing: [], scaleUnverifiedSheets: [] } } satisfies Partial<Boq>;
    const line = {
      key: 'area|null|קומה 1|a1|area',
      typeKey: null,
      label: 'אזור',
      category: 'other' as const,
      lineKind: 'area' as const,
      unit: 'מ"ר',
      floor: 'קומה 1',
      areaId: 'a1',
      ruleId: 'area',
      detectionIds: ['a1'],
      breakdown: { high: 0, medium: 0, low: 0, unclassified: 0, userAdded: 1, userConfirmed: 0 },
      verified: true,
      excluded: false,
    };
    const rows = diffApprovedBoq(
      { ...base, lines: [{ ...line, quantity: 20 }] } as unknown as Boq,
      { ...base, lines: [{ ...line, quantity: 18 }] } as unknown as Boq,
    );
    expect(rows[0]?.kind).toBe('area_changed');
    expect(rows[0]?.previousAreaM2).toBe(20);
    expect(rows[0]?.nextAreaM2).toBe(18);
  });
});

describe('route edits', () => {
  const run: WorkerLinear = {
    id: 'p1',
    sheetKey: 'model',
    fileId: 'file',
    typeKey: 'plumbing.cold_water',
    points: [[0, 0], [100, 0]],
    lengthMeters: null,
    lengthPreviewPx: 100,
    scaleVerified: false,
    diameterMm: 25,
  };

  it('refuses a repeated segment and joins only meeting endpoints', () => {
    expect(appendRoutePoint(run.points, [0, 0])).toBeNull();
    expect(joinRoutes([[0, 0], [10, 0]], [[0, 2], [10, 2]])).toBeNull();
    expect(joinRoutes([[0, 0], [10, 0]], [[10, 0], [10, 4]])).toEqual([[0, 0], [10, 0], [10, 4]]);
  });

  it('updates length from calibration and keeps a parallel run', () => {
    const parallel: WorkerLinear = { ...run, id: 'p2', points: [[0, 5], [100, 5]] };
    const edited = linearForBoq([run, parallel], [
      { op: 'calibrate_distance', sheetKey: 'model', x1: 0, y1: 0, x2: 100, y2: 0, knownMeters: 4 },
    ]);
    expect(edited).toHaveLength(2);
    expectClose(edited[0]?.lengthMeters ?? null, 4, 'calibrated run');
    expectClose(edited[1]?.lengthMeters ?? null, 4, 'parallel run');
    const hidden = applyLinearEdits([run, parallel], [
      { op: 'calibrate_distance', sheetKey: 'model', x1: 0, y1: 0, x2: 100, y2: 0, knownMeters: 4 },
      { op: 'set_linear_excluded', linearId: 'p2', excluded: true },
    ]);
    expect(linearForBoq(hidden, [
      { op: 'calibrate_distance', sheetKey: 'model', x1: 0, y1: 0, x2: 100, y2: 0, knownMeters: 4 },
      { op: 'set_linear_excluded', linearId: 'p2', excluded: true },
    ])).toHaveLength(1);
  });
});
