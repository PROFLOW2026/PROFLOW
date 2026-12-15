import { metersPerPxFromDistance, polylineLengthPx } from './area-measure';
import type { SheetDto, TakeoffEdit, WorkerLinear } from './contracts';
import { appendRoutePoint, joinRoutes, removeRouteVertex, splitRoute } from './route-measure';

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
    if (edit.op === 'join_linear') excluded.set(edit.dropId, true);
    if (edit.op === 'reset_linear') {
      excluded.delete(edit.linearId);
      lengths.delete(edit.linearId);
      confirmed.delete(edit.linearId);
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

export type DistanceCalibration = {
  readonly metersPerPreviewPx: number;
  readonly knownMeters: number;
};

/** Later calibration wins. A zero-length pick is ignored and does not invent a scale. */
export function calibrationsFromEdits(edits: readonly TakeoffEdit[]): Map<string, DistanceCalibration> {
  const next = new Map<string, DistanceCalibration>();
  for (const edit of edits) {
    if (edit.op !== 'calibrate_distance') continue;
    const metersPerPreviewPx = metersPerPxFromDistance(edit.x1, edit.y1, edit.x2, edit.y2, edit.knownMeters);
    if (metersPerPreviewPx == null) continue;
    next.set(edit.sheetKey, { metersPerPreviewPx, knownMeters: edit.knownMeters });
  }
  return next;
}

export function sheetsWithVerifiedScale<T extends Pick<SheetDto, 'sheetKey' | 'scale'>>(
  sheets: readonly T[],
  edits: readonly TakeoffEdit[],
): T[] {
  const ratios = scaleRatiosFromEdits(edits);
  const calibrations = calibrationsFromEdits(edits);
  if (ratios.size === 0 && calibrations.size === 0) return [...sheets];
  return sheets.map((sheet) => {
    const ratio = ratios.get(sheet.sheetKey);
    const calibration = calibrations.get(sheet.sheetKey);
    if (ratio == null && calibration == null) return sheet;
    return {
      ...sheet,
      scale: {
        ...sheet.scale,
        ...(ratio != null ? { ratio } : {}),
        ...(calibration
          ? {
              metersPerPreviewPx: calibration.metersPerPreviewPx,
              note: `כיול ידני: ${calibration.knownMeters} מטר`,
            }
          : {}),
        verified: true,
        source: 'user' as const,
      },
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

type RunDraft = {
  item: WorkerLinear;
  points: [number, number][];
  typeKey: string | null;
  diameterMm: number | null | undefined;
  material: string | null;
  measureSource: 'auto' | 'user';
  userLength: number | null;
  pointsChanged: boolean;
  excluded: boolean;
};

function draftFrom(item: WorkerLinear): RunDraft {
  return {
    item,
    points: item.points.map((point) => [point[0], point[1]]),
    typeKey: item.typeKey,
    diameterMm: item.diameterMm,
    material: item.material ?? null,
    measureSource: item.measureSource ?? 'auto',
    userLength: null,
    pointsChanged: false,
    excluded: false,
  };
}

function metersFor(
  draft: RunDraft,
  metersPerPx: number | undefined,
  sheetVerified: boolean,
): { lengthMeters: number | null; scaleVerified: boolean } {
  const verified = draft.item.scaleVerified || sheetVerified;
  if (draft.userLength != null) {
    return { lengthMeters: draft.userLength, scaleVerified: verified };
  }
  if (metersPerPx != null) {
    return { lengthMeters: polylineLengthPx(draft.points) * metersPerPx, scaleVerified: true };
  }
  if (draft.pointsChanged && !verified) return { lengthMeters: null, scaleVerified: false };
  return { lengthMeters: draft.item.lengthMeters, scaleVerified: verified };
}

function toLinear(draft: RunDraft, metersPerPx: number | undefined, sheetVerified: boolean): WorkerLinear {
  const measured = metersFor(draft, metersPerPx, sheetVerified);
  return {
    ...draft.item,
    points: draft.points,
    typeKey: draft.typeKey,
    diameterMm: draft.diameterMm,
    material: draft.material,
    measureSource: draft.measureSource,
    lengthMeters: measured.lengthMeters,
    lengthPreviewPx: polylineLengthPx(draft.points),
    scaleVerified: measured.scaleVerified,
  };
}

/** Replay route edits onto the worker runs. A joined run is excluded so it is not measured twice. */
export function resolveLinearRuns(items: readonly WorkerLinear[], edits: readonly TakeoffEdit[]): WorkerLinear[] {
  const calibrations = calibrationsFromEdits(edits);
  const verifiedSheets = new Set([...scaleRatiosFromEdits(edits).keys(), ...calibrations.keys()]);
  const byId = new Map<string, RunDraft>();
  const order: string[] = [];
  for (const item of items) {
    byId.set(item.id, draftFrom(item));
    order.push(item.id);
  }
  for (const edit of edits) {
    if (edit.op === 'set_linear_excluded') {
      const draft = byId.get(edit.linearId);
      if (draft) draft.excluded = edit.excluded;
      continue;
    }
    if (edit.op === 'set_linear_length') {
      const draft = byId.get(edit.linearId);
      if (!draft) continue;
      draft.userLength = edit.lengthMeters;
      draft.measureSource = 'user';
      continue;
    }
    if (edit.op === 'calibrate_distance') {
      for (const draft of byId.values()) {
        if (draft.item.sheetKey === edit.sheetKey) draft.userLength = null;
      }
      continue;
    }
    if (edit.op === 'set_linear_type') {
      const draft = byId.get(edit.linearId);
      if (!draft) continue;
      draft.typeKey = edit.typeKey;
      draft.measureSource = 'user';
      continue;
    }
    if (edit.op === 'set_linear_diameter') {
      const draft = byId.get(edit.linearId);
      if (!draft) continue;
      draft.diameterMm = edit.diameterMm;
      draft.measureSource = 'user';
      continue;
    }
    if (edit.op === 'set_linear_material') {
      const draft = byId.get(edit.linearId);
      if (!draft) continue;
      draft.material = edit.material;
      draft.measureSource = 'user';
      continue;
    }
    if (edit.op === 'set_linear_points') {
      const draft = byId.get(edit.linearId);
      if (!draft) continue;
      draft.points = edit.points.map((point) => [point[0], point[1]]);
      draft.pointsChanged = true;
      draft.userLength = null;
      draft.measureSource = 'user';
      continue;
    }
    if (edit.op === 'append_linear_point') {
      const draft = byId.get(edit.linearId);
      if (!draft) continue;
      const next = appendRoutePoint(draft.points, [edit.x, edit.y]);
      if (!next) continue;
      draft.points = next.map((point) => [point[0], point[1]]);
      draft.pointsChanged = true;
      draft.userLength = null;
      draft.measureSource = 'user';
      continue;
    }
    if (edit.op === 'remove_linear_vertex') {
      const draft = byId.get(edit.linearId);
      if (!draft) continue;
      const next = removeRouteVertex(draft.points, edit.index);
      if (!next) continue;
      draft.points = next.map((point) => [point[0], point[1]]);
      draft.pointsChanged = true;
      draft.userLength = null;
      draft.measureSource = 'user';
      continue;
    }
    if (edit.op === 'split_linear') {
      const draft = byId.get(edit.linearId);
      if (!draft || byId.has(edit.newId)) continue;
      const parts = splitRoute(draft.points, edit.vertexIndex);
      if (!parts) continue;
      draft.points = parts.left.map((point) => [point[0], point[1]]);
      draft.pointsChanged = true;
      draft.userLength = null;
      draft.measureSource = 'user';
      const created = draftFrom({ ...draft.item, id: edit.newId });
      created.points = parts.right.map((point) => [point[0], point[1]]);
      created.pointsChanged = true;
      created.typeKey = draft.typeKey;
      created.diameterMm = draft.diameterMm;
      created.material = draft.material;
      created.measureSource = 'user';
      byId.set(edit.newId, created);
      order.push(edit.newId);
      continue;
    }
    if (edit.op === 'join_linear') {
      const keep = byId.get(edit.keepId);
      const drop = byId.get(edit.dropId);
      if (!keep || !drop || edit.keepId === edit.dropId) continue;
      const joined = joinRoutes(keep.points, drop.points);
      if (!joined) continue;
      keep.points = joined.map((point) => [point[0], point[1]]);
      keep.pointsChanged = true;
      keep.userLength = null;
      keep.measureSource = 'user';
      drop.excluded = true;
      continue;
    }
    if (edit.op === 'reset_linear') {
      const current = byId.get(edit.linearId);
      if (!current) continue;
      const fresh = draftFrom(current.item);
      byId.set(edit.linearId, fresh);
    }
  }
  return order.flatMap((id) => {
    const draft = byId.get(id);
    if (!draft) return [];
    const metersPerPx = calibrations.get(draft.item.sheetKey)?.metersPerPreviewPx;
    const linear = toLinear(draft, metersPerPx, verifiedSheets.has(draft.item.sheetKey));
    if (draft.excluded) return [{ ...linear, lengthMeters: null, reasons: [...(linear.reasons ?? []), 'user_excluded' as const] }];
    return [linear];
  });
}

/** Copy user-typed lengths onto the runs shown in the analysis view. Scale flags stay as measured. */
export function applyLinearEdits(items: readonly WorkerLinear[], edits: readonly TakeoffEdit[]): WorkerLinear[] {
  return resolveLinearRuns(items, edits);
}

/**
 * Rows passed to `computeBoq`. Unverified-scale runs keep `lengthMeters: null` so the
 * approved bill of quantities cannot contain scaled metres. A user-typed length replaces
 * the measured length only when that run's scale is already verified.
 */
export function linearForBoq(items: readonly WorkerLinear[], edits: readonly TakeoffEdit[]): WorkerLinear[] {
  const { excluded } = foldLinearEdits(edits);
  const originals = new Map(items.map((item) => [item.id, item]));
  const out: WorkerLinear[] = [];
  for (const item of resolveLinearRuns(items, edits)) {
    if (excluded.get(item.id) === true || item.reasons?.includes('user_excluded')) continue;
    const original = originals.get(item.id);
    if (original && isLegendLinearHold(original)) continue;
    if (isLegendLinearHold(item)) continue;
    if (!item.scaleVerified || item.lengthMeters == null) {
      out.push({ ...item, lengthMeters: null });
      continue;
    }
    out.push(item);
  }
  return out;
}
