import type { SheetDto, TakeoffEdit, WorkerLinear } from './contracts';

type LinearFold = {
  readonly excluded: ReadonlyMap<string, boolean>;
  readonly lengths: ReadonlyMap<string, number>;
  readonly confirmed: ReadonlySet<string>;
};

/** Later edits win. Lengths are an audit of what the user typed, not a scale. */
export function foldLinearEdits(edits: readonly TakeoffEdit[]): LinearFold {
  const excluded = new Map<string, boolean>();
  const lengths = new Map<string, number>();
  const confirmed = new Set<string>();
  for (const edit of edits) {
    if (edit.op === 'set_linear_excluded') excluded.set(edit.linearId, edit.excluded);
    if (edit.op === 'set_linear_length') lengths.set(edit.linearId, edit.lengthMeters);
    if (edit.op === 'confirm_linear') {
      for (const id of edit.linearIds) confirmed.add(id);
    }
  }
  return { excluded, lengths, confirmed };
}

export function isLinearExcluded(edits: readonly TakeoffEdit[] | undefined, linearId: string): boolean {
  return foldLinearEdits(edits ?? []).excluded.get(linearId) === true;
}

export function confirmedLinearIds(edits: readonly TakeoffEdit[]): string[] {
  return [...foldLinearEdits(edits).confirmed].sort((a, b) => a.localeCompare(b, 'en'));
}

/**
 * Legend cable samples (N2XY and similar) are stored with no type and no metres
 * even when the sheet scale is verified. They must not become a scale warning.
 */
export function isLegendLinearHold(item: WorkerLinear): boolean {
  return item.scaleVerified === true && item.typeKey == null && item.lengthMeters == null;
}

/** Explicit sheet scale verification. Layout names never invent a scale. */
export function scaleRatiosFromEdits(edits: readonly TakeoffEdit[]): Map<string, number> {
  const next = new Map<string, number>();
  for (const edit of edits) {
    if (edit.op !== 'set_scale') continue;
    next.set(edit.sheetKey, edit.ratio);
  }
  return next;
}

export function sheetsWithVerifiedScale<T extends Pick<SheetDto, 'sheetKey' | 'scale'>>(
  sheets: readonly T[],
  edits: readonly TakeoffEdit[],
): T[] {
  const ratios = scaleRatiosFromEdits(edits);
  if (ratios.size === 0) return [...sheets];
  return sheets.map((sheet) => {
    const ratio = ratios.get(sheet.sheetKey);
    if (ratio == null) return sheet;
    return {
      ...sheet,
      scale: { ...sheet.scale, ratio, verified: true, source: 'user' as const },
    };
  });
}

export function linearWithVerifiedScale(
  items: readonly WorkerLinear[],
  edits: readonly TakeoffEdit[],
): WorkerLinear[] {
  const ratios = scaleRatiosFromEdits(edits);
  if (ratios.size === 0) return [...items];
  return items.map((item) => (ratios.has(item.sheetKey) ? { ...item, scaleVerified: true } : item));
}

/** Copy user-typed lengths onto the runs shown in the analysis view. Scale flags stay as measured. */
export function applyLinearEdits(items: readonly WorkerLinear[], edits: readonly TakeoffEdit[]): WorkerLinear[] {
  const scaled = linearWithVerifiedScale(items, edits);
  const { lengths } = foldLinearEdits(edits);
  return scaled.map((item) => {
    const userLength = lengths.get(item.id);
    if (userLength == null) return item;
    return { ...item, lengthMeters: userLength };
  });
}

/**
 * Rows passed to `computeBoq`. Unverified-scale runs keep `lengthMeters: null` so the
 * approved bill of quantities cannot contain scaled metres. A user-typed length replaces
 * the measured length only when that run's scale is already verified.
 */
export function linearForBoq(items: readonly WorkerLinear[], edits: readonly TakeoffEdit[]): WorkerLinear[] {
  const { excluded, lengths } = foldLinearEdits(edits);
  const scaled = linearWithVerifiedScale(items, edits);
  const out: WorkerLinear[] = [];
  for (const item of scaled) {
    if (excluded.get(item.id) === true) continue;
    if (isLegendLinearHold(item)) continue;
    const userLength = lengths.get(item.id);
    if (item.scaleVerified && userLength != null) {
      out.push({ ...item, lengthMeters: userLength });
      continue;
    }
    if (!item.scaleVerified || item.lengthMeters == null) {
      out.push({ ...item, lengthMeters: null });
      continue;
    }
    out.push(item);
  }
  return out;
}
