/** Planar area and straight-duct envelope. Display rounding stays outside this module. */

export type AreaStatus = 'ok' | 'open' | 'self_intersection' | 'degenerate';

export type AreaMeasure = {
  readonly status: AreaStatus;
  /** Absolute shoelace area in the same units as the points, before a scale factor. */
  readonly areaPx: number | null;
  readonly areaM2: number | null;
};

const EPS = 1e-9;

export function metersPerPxFromDistance(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  knownMeters: number,
): number | null {
  if (!Number.isFinite(knownMeters) || knownMeters <= 0) return null;
  const px = Math.hypot(x2 - x1, y2 - y1);
  if (!Number.isFinite(px) || px <= EPS) return null;
  return knownMeters / px;
}

export function distanceMeters(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  metersPerPreviewPx: number | null,
): number | null {
  if (metersPerPreviewPx == null || !Number.isFinite(metersPerPreviewPx) || metersPerPreviewPx <= 0) return null;
  const px = Math.hypot(x2 - x1, y2 - y1);
  if (!Number.isFinite(px)) return null;
  return px * metersPerPreviewPx;
}

export function polylineLengthPx(points: readonly (readonly [number, number])[]): number {
  let length = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    length += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return length;
}

function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function properIntersection(
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  d: readonly [number, number],
): boolean {
  const o1 = orient(a[0], a[1], b[0], b[1], c[0], c[1]);
  const o2 = orient(a[0], a[1], b[0], b[1], d[0], d[1]);
  const o3 = orient(c[0], c[1], d[0], d[1], a[0], a[1]);
  const o4 = orient(c[0], c[1], d[0], d[1], b[0], b[1]);
  return o1 * o2 < 0 && o3 * o4 < 0;
}

export function hasSelfIntersection(points: readonly (readonly [number, number])[], closed: boolean): boolean {
  const count = points.length;
  const segments = closed ? count : count - 1;
  if (segments < 4) return false;
  for (let i = 0; i < segments; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % count]!;
    for (let j = i + 1; j < segments; j++) {
      const adjacent = j === i + 1 || (closed && i === 0 && j === segments - 1);
      if (adjacent) continue;
      const c = points[j]!;
      const d = points[(j + 1) % count]!;
      if (properIntersection(a, b, c, d)) return true;
    }
  }
  return false;
}

function shoelace(points: readonly (readonly [number, number])[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(sum) / 2;
}

export function polygonArea(
  points: readonly (readonly [number, number])[],
  metersPerPreviewPx: number | null,
  options?: { readonly close?: boolean },
): AreaMeasure {
  const close = options?.close === true;
  if (points.length < 3) return { status: 'degenerate', areaPx: null, areaM2: null };
  if (!close) return { status: 'open', areaPx: null, areaM2: null };
  if (hasSelfIntersection(points, true)) return { status: 'self_intersection', areaPx: null, areaM2: null };
  const areaPx = shoelace(points);
  if (!Number.isFinite(areaPx) || areaPx <= EPS) return { status: 'degenerate', areaPx: null, areaM2: null };
  if (metersPerPreviewPx == null || !Number.isFinite(metersPerPreviewPx) || metersPerPreviewPx <= 0) {
    return { status: 'ok', areaPx, areaM2: null };
  }
  return { status: 'ok', areaPx, areaM2: areaPx * metersPerPreviewPx * metersPerPreviewPx };
}

export function circleAreaM2(radiusM: number): number | null {
  if (!Number.isFinite(radiusM) || radiusM <= 0) return null;
  return Math.PI * radiusM * radiusM;
}

export function areaFromModelUnits(areaInUnits: number, metersPerUnit: number | null): number | null {
  if (!Number.isFinite(areaInUnits) || areaInUnits < 0) return null;
  if (metersPerUnit == null || !Number.isFinite(metersPerUnit) || metersPerUnit <= 0) return null;
  return areaInUnits * metersPerUnit * metersPerUnit;
}

export function netAreaM2(grossM2: number, openingM2: number): { readonly netM2: number } | { readonly status: 'opening_exceeds' } {
  if (!Number.isFinite(grossM2) || !Number.isFinite(openingM2) || grossM2 < 0 || openingM2 < 0) {
    return { status: 'opening_exceeds' };
  }
  if (openingM2 - grossM2 > 1e-9) return { status: 'opening_exceeds' };
  return { netM2: grossM2 - openingM2 };
}

export type AxisRect = { readonly x: number; readonly y: number; readonly w: number; readonly h: number };

export function axisAlignedOverlapM2(left: AxisRect, right: AxisRect, metersPerPreviewPx: number): number | null {
  if (!Number.isFinite(metersPerPreviewPx) || metersPerPreviewPx <= 0) return null;
  const x1 = Math.max(left.x, right.x);
  const y1 = Math.max(left.y, right.y);
  const x2 = Math.min(left.x + left.w, right.x + right.w);
  const y2 = Math.min(left.y + left.h, right.y + right.h);
  const w = x2 - x1;
  const h = y2 - y1;
  if (w <= 0 || h <= 0) return 0;
  return w * h * metersPerPreviewPx * metersPerPreviewPx;
}

export type DuctEnvelope =
  | { readonly shape: 'rect'; readonly widthM: number; readonly heightM: number; readonly lengthM: number }
  | { readonly shape: 'round'; readonly diameterM: number; readonly lengthM: number }
  | { readonly shape: 'transition' };

/** Straight run only. Transitions, branches and fittings stay unmeasured. */
export function straightDuctEnvelopeM2(input: DuctEnvelope): number | null {
  if (input.shape === 'transition') return null;
  if (input.shape === 'rect') {
    const { widthM, heightM, lengthM } = input;
    if (![widthM, heightM, lengthM].every((n) => Number.isFinite(n) && n > 0)) return null;
    return 2 * (widthM + heightM) * lengthM;
  }
  const { diameterM, lengthM } = input;
  if (![diameterM, lengthM].every((n) => Number.isFinite(n) && n > 0)) return null;
  return Math.PI * diameterM * lengthM;
}

export function pipeInsulationEnvelopeM2(outerDiameterM: number | null, lengthM: number | null): number | null {
  if (outerDiameterM == null || lengthM == null) return null;
  if (!Number.isFinite(outerDiameterM) || !Number.isFinite(lengthM) || outerDiameterM <= 0 || lengthM <= 0) return null;
  return Math.PI * outerDiameterM * lengthM;
}
