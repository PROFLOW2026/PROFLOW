import type { EffectiveDetection } from './contracts';

export type RevisionKind = 'unchanged' | 'added' | 'removed' | 'moved' | 'type_changed' | 'geometry_changed' | 'renamed' | 'uncertain';

export type RevisionMark = {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly typeKey: string | null;
  readonly blockName: string;
  readonly geometryHash: string;
  readonly sourceHandle: string;
  readonly layer: string;
  readonly angleDeg: number | null;
  readonly legendKey: string;
  readonly signature: string;
  readonly sheetKey: string;
  readonly label: string;
};

export type RevisionPair = {
  readonly previousId: string | null;
  readonly nextId: string | null;
  readonly kind: RevisionKind;
  readonly certainty: 'certain' | 'suggested';
  readonly x: number;
  readonly y: number;
};

export type RevisionAlignment = {
  readonly verified: boolean;
  readonly rotation: 0 | 90 | 180 | 270;
  readonly scale: number;
  readonly dx: number;
  readonly dy: number;
  readonly warning: string | null;
};

export type RevisionQuantityRow = {
  readonly typeKey: string | null;
  readonly label: string;
  readonly unit: string;
  readonly previous: number;
  readonly next: number;
  readonly added: number;
  readonly removed: number;
  readonly moved: number;
  readonly typeChanged: number;
  readonly geometryChanged: number;
  readonly renamed: number;
  readonly uncertain: number;
  readonly net: number;
  readonly netBeforeRepeat: number;
  readonly netAfterRepeat: number | null;
};

export type RevisionCompareResult = {
  readonly alignment: RevisionAlignment;
  readonly pairs: RevisionPair[];
  readonly quantities: RevisionQuantityRow[];
  readonly partial: boolean;
};

export type RevisionAnchor = { readonly previous: { x: number; y: number }; readonly next: { x: number; y: number } };

const ROTATIONS = [0, 90, 180, 270] as const;

export function markFromDetection(detection: EffectiveDetection, label = ''): RevisionMark {
  return {
    id: detection.id,
    x: detection.native?.x ?? detection.x,
    y: detection.native?.y ?? detection.y,
    w: detection.w,
    h: detection.h,
    typeKey: detection.typeKey,
    blockName: detection.blockName ?? detection.rawClass ?? '',
    geometryHash: detection.geometryHash ?? '',
    sourceHandle: detection.sourceHandle ?? '',
    layer: detection.layer ?? '',
    angleDeg: detection.angleDeg ?? null,
    legendKey: detection.legendKey ?? '',
    signature: detection.signature ?? '',
    sheetKey: detection.sheetKey,
    label: detection.userLabel || label || detection.blockName || detection.rawClass || detection.typeKey || detection.id,
  };
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function centroid(marks: readonly RevisionMark[]): { x: number; y: number } {
  if (marks.length === 0) return { x: 0, y: 0 };
  const sum = marks.reduce((acc, mark) => ({ x: acc.x + mark.x, y: acc.y + mark.y }), { x: 0, y: 0 });
  return { x: sum.x / marks.length, y: sum.y / marks.length };
}

function rotate(point: { x: number; y: number }, rotation: number, origin: { x: number; y: number }): { x: number; y: number } {
  const x = point.x - origin.x;
  const y = point.y - origin.y;
  if (rotation === 90) return { x: origin.x - y, y: origin.y + x };
  if (rotation === 180) return { x: origin.x - x, y: origin.y - y };
  if (rotation === 270) return { x: origin.x + y, y: origin.y - x };
  return { x: point.x, y: point.y };
}

function spanOf(marks: readonly RevisionMark[]): number {
  if (marks.length === 0) return 1;
  const xs = marks.map((mark) => mark.x);
  const ys = marks.map((mark) => mark.y);
  return Math.max(1, Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)));
}

function same(left: string, right: string): boolean {
  return left.length > 0 && left === right;
}

function featureScore(left: RevisionMark, right: RevisionMark): number {
  let score = 0;
  const geometry = same(left.geometryHash, right.geometryHash);
  const block = same(left.blockName, right.blockName) || same(left.signature, right.signature);
  const type = left.typeKey != null && left.typeKey === right.typeKey;
  const typeClash = left.typeKey != null && right.typeKey != null && left.typeKey !== right.typeKey;
  if (geometry) score += 35;
  if (block) score += 25;
  if (type) score += 30;
  if (typeClash) score -= 20;
  if (same(left.layer, right.layer)) score += 5;
  if (same(left.legendKey, right.legendKey)) score += 8;
  if (same(left.sourceHandle, right.sourceHandle) && (geometry || block || type)) score += 80;
  return score;
}

function mapPoint(mark: RevisionMark, alignment: RevisionAlignment, origin: { x: number; y: number }): { x: number; y: number } {
  const turned = rotate(mark, alignment.rotation, origin);
  return {
    x: origin.x + (turned.x - origin.x) * alignment.scale + alignment.dx,
    y: origin.y + (turned.y - origin.y) * alignment.scale + alignment.dy,
  };
}

function estimateAlignment(previous: readonly RevisionMark[], next: readonly RevisionMark[], anchors: readonly RevisionAnchor[]): RevisionAlignment {
  const origin = centroid(previous);
  const tolerance = Math.max(12, spanOf([...previous, ...next]) * 0.02);
  if (anchors.length >= 1) {
    const first = anchors[0]!;
    const dx = first.next.x - first.previous.x;
    const dy = first.next.y - first.previous.y;
    let rotation: 0 | 90 | 180 | 270 = 0;
    let scale = 1;
    if (anchors.length >= 2) {
      const second = anchors[1]!;
      const prevVector = { x: second.previous.x - first.previous.x, y: second.previous.y - first.previous.y };
      const nextVector = { x: second.next.x - first.next.x, y: second.next.y - first.next.y };
      const prevAngle = Math.atan2(prevVector.y, prevVector.x);
      const nextAngle = Math.atan2(nextVector.y, nextVector.x);
      const delta = ((nextAngle - prevAngle) * 180) / Math.PI;
      const snapped = (((Math.round(delta / 90) * 90) % 360) + 360) % 360;
      rotation = (snapped === 90 || snapped === 180 || snapped === 270 ? snapped : 0) as 0 | 90 | 180 | 270;
      const prevLen = Math.hypot(prevVector.x, prevVector.y);
      const nextLen = Math.hypot(nextVector.x, nextVector.y);
      if (prevLen > 1 && nextLen / prevLen > 0.5 && nextLen / prevLen < 2) scale = nextLen / prevLen;
    }
    return { verified: true, rotation, scale, dx, dy, warning: null };
  }

  let best: RevisionAlignment = { verified: false, rotation: 0, scale: 1, dx: 0, dy: 0, warning: 'יישור התוכניות אינו מאומת. תזוזה לא תוצג כוודאית.' };
  let bestInliers = -1;
  for (const rotation of ROTATIONS) {
    const seeds: { dx: number; dy: number; left: RevisionMark; right: RevisionMark }[] = [];
    for (const left of previous) {
      for (const right of next) {
        if (featureScore(left, right) < 50) continue;
        const turned = rotate(left, rotation, origin);
        seeds.push({ dx: right.x - turned.x, dy: right.y - turned.y, left, right });
      }
    }
    if (seeds.length === 0) continue;
    const candidates = seeds.filter((seed, index) => seeds.findIndex((other) => Math.abs(other.dx - seed.dx) <= tolerance && Math.abs(other.dy - seed.dy) <= tolerance) === index);
    for (const candidate of candidates) {
      let inliers = 0;
      for (const left of previous) {
        const turned = rotate(left, rotation, origin);
        const point = { x: turned.x + candidate.dx, y: turned.y + candidate.dy };
        if (next.some((right) => Math.hypot(point.x - right.x, point.y - right.y) <= tolerance && featureScore(left, right) >= 30)) inliers += 1;
      }
      const shift = Math.hypot(candidate.dx, candidate.dy);
      const bestShift = Math.hypot(best.dx, best.dy);
      if (bestInliers < 0 || inliers > bestInliers || (inliers === bestInliers && shift + 0.01 < bestShift)) {
        bestInliers = inliers;
        const verified = inliers >= 2 && inliers / Math.max(1, Math.min(previous.length, next.length)) >= 0.5;
        best = {
          verified,
          rotation,
          scale: 1,
          dx: round2(candidate.dx),
          dy: round2(candidate.dy),
          warning: verified ? null : 'יישור התוכניות אינו מאומת. תזוזה לא תוצג כוודאית.',
        };
      }
    }
  }
  return best;
}

function classify(left: RevisionMark, right: RevisionMark, distance: number, tolerance: number, verified: boolean): { kind: RevisionKind; certainty: 'certain' | 'suggested' } {
  const typeClash = left.typeKey != null && right.typeKey != null && left.typeKey !== right.typeKey;
  const geometryClash = left.geometryHash.length > 0 && right.geometryHash.length > 0 && left.geometryHash !== right.geometryHash;
  const renamed = (left.blockName && right.blockName && left.blockName !== right.blockName) || (left.signature && right.signature && left.signature !== right.signature);
  const moved = distance > tolerance;
  if (!verified && moved && !same(left.sourceHandle, right.sourceHandle)) return { kind: 'uncertain', certainty: 'suggested' };
  if (typeClash) return { kind: 'type_changed', certainty: 'certain' };
  if (geometryClash) return { kind: 'geometry_changed', certainty: 'certain' };
  if (renamed && !typeClash) return { kind: 'renamed', certainty: 'certain' };
  if (moved) return { kind: 'moved', certainty: verified ? 'certain' : 'suggested' };
  return { kind: 'unchanged', certainty: 'certain' };
}

export function compareRevisionMarks(input: {
  readonly previous: readonly RevisionMark[];
  readonly next: readonly RevisionMark[];
  readonly anchors?: readonly RevisionAnchor[];
  readonly partial?: boolean;
  readonly repeat?: number;
  readonly repeatApplies?: boolean;
  readonly labels?: Readonly<Record<string, { label: string; unit: string }>>;
  readonly previousDiscipline?: string;
  readonly nextDiscipline?: string;
}): RevisionCompareResult {
  if (
    input.previousDiscipline &&
    input.nextDiscipline &&
    input.previousDiscipline !== input.nextDiscipline
  ) {
    const pairs: RevisionPair[] = [
      ...input.previous.map((mark) => ({ previousId: mark.id, nextId: null, kind: 'uncertain' as const, certainty: 'suggested' as const, x: mark.x, y: mark.y })),
      ...input.next.map((mark) => ({ previousId: null, nextId: mark.id, kind: 'uncertain' as const, certainty: 'suggested' as const, x: mark.x, y: mark.y })),
    ];
    return {
      alignment: { verified: false, rotation: 0, scale: 1, dx: 0, dy: 0, warning: 'התוכניות ממקצועות שונים. אין התאמת אביזרים ביניהן.' },
      pairs,
      quantities: rollup(input.previous, input.next, pairs, input.labels ?? {}, 1, false),
      partial: true,
    };
  }
  const alignment = estimateAlignment(input.previous, input.next, input.anchors ?? []);
  const origin = centroid(input.previous);
  const tolerance = Math.max(12, spanOf([...input.previous, ...input.next]) * 0.02);
  const placed = input.previous.map((mark) => ({ mark, point: mapPoint(mark, alignment, origin) }));
  type Edge = { left: number; right: number; score: number; distance: number };
  const edges: Edge[] = [];
  placed.forEach((row, left) => {
    input.next.forEach((right, index) => {
      const distance = Math.hypot(row.point.x - right.x, row.point.y - right.y);
      if (distance > tolerance * 3) return;
      const near = Math.max(0, 40 * (1 - Math.min(1, distance / (tolerance * 3))));
      const score = featureScore(row.mark, right) + near;
      if (score >= 40) edges.push({ left, right: index, score, distance });
    });
  });
  edges.sort((a, b) => b.score - a.score);
  const usedLeft = new Set<number>();
  const usedRight = new Set<number>();
  const ambiguousLeft = new Set<number>();
  const ambiguousRight = new Set<number>();
  const chosen = new Map<number, Edge>();
  const localRival = Math.max(6, tolerance * 0.15);
  for (const edge of edges) {
    if (usedLeft.has(edge.left) || usedRight.has(edge.right)) continue;
    const rival = edges.find((other) => other !== edge && !usedLeft.has(other.left) && !usedRight.has(other.right) && (other.left === edge.left || other.right === edge.right) && other.score >= edge.score * 0.9 && other.distance <= edge.distance + localRival);
    if (rival) {
      ambiguousLeft.add(edge.left);
      ambiguousRight.add(edge.right);
      continue;
    }
    usedLeft.add(edge.left);
    usedRight.add(edge.right);
    chosen.set(edge.left, edge);
  }
  const pairs: RevisionPair[] = [];
  placed.forEach((row, index) => {
    const edge = chosen.get(index);
    const next = edge ? input.next[edge.right] : undefined;
    if (!edge || !next) {
      const certain = alignment.verified && !ambiguousLeft.has(index);
      pairs.push({
        previousId: row.mark.id,
        nextId: null,
        kind: certain ? 'removed' : 'uncertain',
        certainty: certain ? 'certain' : 'suggested',
        x: row.point.x,
        y: row.point.y,
      });
      return;
    }
    const verdict = classify(row.mark, next, edge.distance, tolerance, alignment.verified);
    pairs.push({ previousId: row.mark.id, nextId: next.id, kind: verdict.kind, certainty: verdict.certainty, x: next.x, y: next.y });
  });
  input.next.forEach((mark, index) => {
    if (usedRight.has(index)) return;
    const certain = alignment.verified && !ambiguousRight.has(index);
    pairs.push({
      previousId: null,
      nextId: mark.id,
      kind: certain ? 'added' : 'uncertain',
      certainty: certain ? 'certain' : 'suggested',
      x: mark.x,
      y: mark.y,
    });
  });

  const repeat = input.repeatApplies ? Math.max(0, input.repeat ?? 1) : 1;
  const quantities = rollup(input.previous, input.next, pairs, input.labels ?? {}, repeat, input.repeatApplies === true);
  return { alignment, pairs, quantities, partial: input.partial === true };
}

function rollup(
  previous: readonly RevisionMark[],
  next: readonly RevisionMark[],
  pairs: readonly RevisionPair[],
  labels: Readonly<Record<string, { label: string; unit: string }>>,
  repeat: number,
  repeatApplies: boolean,
): RevisionQuantityRow[] {
  const keys = new Set<string>();
  for (const mark of [...previous, ...next]) keys.add(mark.typeKey ?? mark.label);
  const rows: RevisionQuantityRow[] = [];
  for (const key of [...keys].sort()) {
    const prevMarks = previous.filter((mark) => (mark.typeKey ?? mark.label) === key);
    const nextMarks = next.filter((mark) => (mark.typeKey ?? mark.label) === key);
    const prevIds = new Set(prevMarks.map((mark) => mark.id));
    const nextIds = new Set(nextMarks.map((mark) => mark.id));
    const related = pairs.filter((pair) => (pair.previousId && prevIds.has(pair.previousId)) || (pair.nextId && nextIds.has(pair.nextId)));
    const count = (kind: RevisionKind, certainOnly = true) => related.filter((pair) => pair.kind === kind && (!certainOnly || pair.certainty === 'certain')).length;
    const meta = labels[prevMarks[0]?.typeKey ?? nextMarks[0]?.typeKey ?? ''] ?? { label: prevMarks[0]?.label || nextMarks[0]?.label || key, unit: "יח'" };
    const net = round2(nextMarks.length - prevMarks.length);
    rows.push({
      typeKey: prevMarks[0]?.typeKey ?? nextMarks[0]?.typeKey ?? null,
      label: meta.label,
      unit: meta.unit,
      previous: prevMarks.length,
      next: nextMarks.length,
      added: count('added'),
      removed: count('removed'),
      moved: count('moved'),
      typeChanged: count('type_changed'),
      geometryChanged: count('geometry_changed'),
      renamed: count('renamed'),
      uncertain: related.filter((pair) => pair.certainty === 'suggested' || pair.kind === 'uncertain').length,
      net,
      netBeforeRepeat: net,
      netAfterRepeat: repeatApplies ? round2(net * repeat) : null,
    });
  }
  return rows;
}
