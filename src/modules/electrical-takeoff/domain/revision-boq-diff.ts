import type { Boq, BoqLine, RevisionBoqDiffRow } from './contracts';

/** Metres. Count lines stay exact; length lines ignore binary dust below this. */
const LENGTH_EPSILON = 1e-6;

type IndexedLine = {
  readonly itemKey: string;
  readonly typeKey: string | null;
  readonly floorLabel: string | null;
  readonly measure: 'count' | 'length' | 'area';
  readonly qty: number;
};

function sameQty(left: number, right: number, measure: IndexedLine['measure']): boolean {
  if (measure === 'count') return left === right;
  return Math.abs(left - right) <= LENGTH_EPSILON;
}

/** Sum included rows that share a BoqLine key. Excluded rows stay out of an approved comparison. */
function indexLines(lines: readonly BoqLine[]): Map<string, IndexedLine> {
  const indexed = new Map<string, IndexedLine>();
  for (const line of lines) {
    if (line.excluded) continue;
    const measure = line.lineKind === 'length' ? 'length' : line.lineKind === 'area' ? 'area' : 'count';
    const existing = indexed.get(line.key);
    if (!existing) {
      indexed.set(line.key, {
        itemKey: line.key,
        typeKey: line.typeKey,
        floorLabel: line.floor,
        measure,
        qty: line.quantity,
      });
      continue;
    }
    indexed.set(line.key, {
      ...existing,
      measure: existing.measure === 'count' ? measure : existing.measure,
      qty: existing.qty + line.quantity,
    });
  }
  return indexed;
}

function measureFields(
  measure: IndexedLine['measure'],
  previousQty: number | null,
  nextQty: number | null,
): Pick<RevisionBoqDiffRow, 'previousLengthMeters' | 'nextLengthMeters' | 'previousAreaM2' | 'nextAreaM2'> | undefined {
  if (measure === 'length') return { previousLengthMeters: previousQty, nextLengthMeters: nextQty };
  if (measure === 'area') return { previousAreaM2: previousQty, nextAreaM2: nextQty };
  return undefined;
}

function row(
  kind: RevisionBoqDiffRow['kind'],
  line: IndexedLine,
  previousQty: number | null,
  nextQty: number | null,
): RevisionBoqDiffRow {
  return {
    kind,
    itemKey: line.itemKey,
    typeKey: line.typeKey,
    floorLabel: line.floorLabel,
    previousQty,
    nextQty,
    ...measureFields(line.measure, previousQty, nextQty),
  };
}

/**
 * Layer-1 revision diff: approved BOQ snapshots by item key (lineKind, typeKey, floor, area, rule).
 * Does not match detections and does not mutate either snapshot.
 * Length rows store metres in `BoqLine.quantity`; those changes are `length_changed`.
 */
export function diffApprovedBoq(previous: Boq, next: Boq): RevisionBoqDiffRow[] {
  const before = indexLines(previous.lines);
  const after = indexLines(next.lines);
  const keys = [...new Set([...before.keys(), ...after.keys()])].sort((left, right) => left.localeCompare(right, 'en'));
  const rows: RevisionBoqDiffRow[] = [];

  for (const key of keys) {
    const left = before.get(key);
    const right = after.get(key);
    if (left && !right) {
      rows.push(row('removed', left, left.qty, null));
      continue;
    }
    if (!left && right) {
      rows.push(row('added', right, null, right.qty));
      continue;
    }
    if (!left || !right) continue;
    const measure = left.measure !== 'count' ? left.measure : right.measure;
    if (sameQty(left.qty, right.qty, measure)) continue;
    const changed = { ...right, measure };
    const kind = measure === 'length' ? 'length_changed' : measure === 'area' ? 'area_changed' : 'qty_changed';
    rows.push(row(kind, changed, left.qty, right.qty));
  }

  return rows;
}
