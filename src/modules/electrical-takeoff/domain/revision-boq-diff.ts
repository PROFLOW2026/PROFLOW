import type { Boq, BoqLine, RevisionBoqDiffRow } from './contracts';

/** Metres. Count lines stay exact; length lines ignore binary dust below this. */
const LENGTH_EPSILON = 1e-6;

type IndexedLine = {
  readonly itemKey: string;
  readonly typeKey: string | null;
  readonly floorLabel: string | null;
  readonly length: boolean;
  readonly qty: number;
};

function sameQty(left: number, right: number, length: boolean): boolean {
  if (length) return Math.abs(left - right) <= LENGTH_EPSILON;
  return left === right;
}

/** Sum included rows that share a BoqLine key. Excluded rows stay out of an approved comparison. */
function indexLines(lines: readonly BoqLine[]): Map<string, IndexedLine> {
  const indexed = new Map<string, IndexedLine>();
  for (const line of lines) {
    if (line.excluded) continue;
    const length = line.lineKind === 'length';
    const existing = indexed.get(line.key);
    if (!existing) {
      indexed.set(line.key, {
        itemKey: line.key,
        typeKey: line.typeKey,
        floorLabel: line.floor,
        length,
        qty: line.quantity,
      });
      continue;
    }
    indexed.set(line.key, {
      ...existing,
      length: existing.length || length,
      qty: existing.qty + line.quantity,
    });
  }
  return indexed;
}

function lengthFields(
  length: boolean,
  previousQty: number | null,
  nextQty: number | null,
): Pick<RevisionBoqDiffRow, 'previousLengthMeters' | 'nextLengthMeters'> | undefined {
  if (!length) return undefined;
  return { previousLengthMeters: previousQty, nextLengthMeters: nextQty };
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
    ...lengthFields(line.length, previousQty, nextQty),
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
    const length = left.length || right.length;
    if (sameQty(left.qty, right.qty, length)) continue;
    const changed = length ? { ...right, length: true } : right;
    rows.push(row(length ? 'length_changed' : 'qty_changed', changed, left.qty, right.qty));
  }

  return rows;
}
