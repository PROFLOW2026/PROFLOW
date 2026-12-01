import type { TakeoffEdit } from './contracts';

/** Explicit typical-sheet multipliers only. Layout names never invent a factor. */
export function sheetMultipliersFromEdits(edits: readonly TakeoffEdit[]): Map<string, number> {
  const next = new Map<string, number>();
  for (const edit of edits) {
    if (edit.op !== 'set_sheet_multiplier') continue;
    if (edit.multiplier == null || !Number.isFinite(edit.multiplier) || edit.multiplier <= 0) {
      next.delete(edit.sheetKey);
      continue;
    }
    next.set(edit.sheetKey, edit.multiplier);
  }
  return next;
}

export function floorsFromEdits(edits: readonly TakeoffEdit[]): Map<string, string | null> {
  const next = new Map<string, string | null>();
  for (const edit of edits) {
    if (edit.op !== 'set_floor') continue;
    next.set(edit.sheetKey, edit.floorLabel);
  }
  return next;
}
