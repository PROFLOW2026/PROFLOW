/** Route edits keep the original polyline and refuse a repeated segment on the same run. */

const END_TOL_PX = 1e-4;

export function samePoint(a: readonly [number, number], b: readonly [number, number], tol = END_TOL_PX): boolean {
  return Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol;
}

function sameSegment(a: readonly [number, number], b: readonly [number, number], c: readonly [number, number], d: readonly [number, number]): boolean {
  return (samePoint(a, c) && samePoint(b, d)) || (samePoint(a, d) && samePoint(b, c));
}

export function segmentAlreadyPresent(
  points: readonly (readonly [number, number])[],
  next: readonly [number, number],
): boolean {
  if (points.length < 1) return false;
  const last = points[points.length - 1]!;
  for (let i = 1; i < points.length; i++) {
    if (sameSegment(points[i - 1]!, points[i]!, last, next)) return true;
  }
  return false;
}

export function appendRoutePoint(
  points: readonly (readonly [number, number])[],
  next: readonly [number, number],
): readonly (readonly [number, number])[] | null {
  if (points.length === 0) return [next];
  const last = points[points.length - 1]!;
  if (samePoint(last, next)) return null;
  if (segmentAlreadyPresent(points, next)) return null;
  return [...points, next];
}

export function removeRouteVertex(
  points: readonly (readonly [number, number])[],
  index: number,
): readonly (readonly [number, number])[] | null {
  if (index < 0 || index >= points.length || points.length <= 2) return null;
  return points.filter((_, i) => i !== index);
}

export function splitRoute(
  points: readonly (readonly [number, number])[],
  vertexIndex: number,
): { readonly left: readonly (readonly [number, number])[]; readonly right: readonly (readonly [number, number])[] } | null {
  if (vertexIndex <= 0 || vertexIndex >= points.length - 1) return null;
  const left = points.slice(0, vertexIndex + 1);
  const right = points.slice(vertexIndex);
  if (left.length < 2 || right.length < 2) return null;
  return { left, right };
}

function reversed(points: readonly (readonly [number, number])[]): readonly (readonly [number, number])[] {
  return [...points].reverse();
}

/** Join two polylines when an endpoint pair meets. Parallel runs that only pass nearby stay separate. */
export function joinRoutes(
  left: readonly (readonly [number, number])[],
  right: readonly (readonly [number, number])[],
  tol = 1.5,
): readonly (readonly [number, number])[] | null {
  if (left.length < 2 || right.length < 2) return null;
  const pairs: readonly (readonly [readonly (readonly [number, number])[], readonly (readonly [number, number])[]])[] = [
    [left, right],
    [left, reversed(right)],
    [reversed(left), right],
    [reversed(left), reversed(right)],
  ];
  for (const [start, end] of pairs) {
    if (samePoint(start[start.length - 1]!, end[0]!, tol)) {
      return [...start, ...end.slice(1)];
    }
  }
  return null;
}
