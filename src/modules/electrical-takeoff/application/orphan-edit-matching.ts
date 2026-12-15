import type { TakeoffEdit, WorkerDetection } from '../domain/contracts';

export interface EditMatchKey {
  readonly sheetKey: string;
  readonly signature: string;
  readonly x: number;
  readonly y: number;
}

/**
 * Preview-pixel radius from the first matcher. Not a match key.
 * Strict remap ignores it: 24px on the preview can swallow a real move.
 */
export const DEFAULT_POSITION_TOLERANCE_PX = 24;

/** Last-resort tie-break when hashes are equal. Model units, not preview pixels. */
export const STRICT_NATIVE_EPSILON = 1e-4;

export type StrictRemapResult = {
  remapped: TakeoffEdit[];
  orphans: TakeoffEdit[];
};

type DetectionIdEdit = Extract<TakeoffEdit, { detectionId: string }>;
type DetectionIdsEdit = Extract<TakeoffEdit, { detectionIds: readonly string[] }>;
type LinearIdEdit = Extract<TakeoffEdit, { linearId: string }>;

function hashOf(detection: WorkerDetection): string {
  return detection.geometryHash?.trim() ?? '';
}

function nativeDistance(
  left: { readonly x: number; readonly y: number },
  right: { readonly x: number; readonly y: number },
): number {
  return Math.hypot(left.x - right.x, left.y - right.y);
}

/**
 * Unique instance: geometryHash + signature + sheet + typeKey, then native when it exists.
 * Returns null when the hash is missing, the type changed, nothing matches, or more than one candidate remains.
 * Detection id is never sufficient.
 */
export function strictMatchDetectionId(
  prior: WorkerDetection,
  newDetections: readonly WorkerDetection[],
): string | null {
  const priorHash = hashOf(prior);
  if (!priorHash) return null;

  const pool = newDetections.filter((candidate) => {
    const nextHash = hashOf(candidate);
    if (!nextHash || nextHash !== priorHash) return false;
    if (candidate.signature !== prior.signature) return false;
    if (candidate.sheetKey !== prior.sheetKey) return false;
    if (candidate.typeKey !== prior.typeKey) return false;
    return true;
  });
  if (pool.length === 0) return null;

  if (!prior.native) {
    return pool.length === 1 ? pool[0]!.id : null;
  }

  const withNative = pool.filter((candidate) => candidate.native);
  const exact = withNative.filter(
    (candidate) => candidate.native!.x === prior.native!.x && candidate.native!.y === prior.native!.y,
  );
  if (exact.length === 1) return exact[0]!.id;
  if (exact.length > 1) return null;

  const near = withNative.filter(
    (candidate) => nativeDistance(candidate.native!, prior.native!) <= STRICT_NATIVE_EPSILON,
  );
  if (near.length === 1) return near[0]!.id;
  return null;
}

function asLinearIdSet(linearIds: ReadonlySet<string> | readonly string[] | undefined): ReadonlySet<string> | null {
  if (linearIds == null) return null;
  return linearIds instanceof Set ? linearIds : new Set(linearIds);
}

/**
 * Remap edits onto a new detection set only when one candidate proves the same instance.
 * Unmatched detection and linear ids are returned in `orphans` and are not left on the old id.
 * `add` stays on `tempId`. Linear edits pass through when `linearIds` is omitted.
 */
export function strictRemapEditsToNewDetections(
  edits: readonly TakeoffEdit[],
  priorDetections: readonly WorkerDetection[],
  newDetections: readonly WorkerDetection[],
  linearIds?: ReadonlySet<string> | readonly string[],
): StrictRemapResult {
  const priorById = new Map<string, WorkerDetection>();
  for (const detection of priorDetections) {
    if (!priorById.has(detection.id)) priorById.set(detection.id, detection);
  }
  const claimedNext = new Set<string>();
  const resolved = new Map<string, string | null>();
  const knownLinear = asLinearIdSet(linearIds);
  const remapped: TakeoffEdit[] = [];
  const orphans: TakeoffEdit[] = [];

  const resolvePrior = (priorId: string): string | null => {
    if (resolved.has(priorId)) return resolved.get(priorId) ?? null;
    const prior = priorById.get(priorId);
    const nextId = prior ? strictMatchDetectionId(prior, newDetections) : null;
    if (!nextId || claimedNext.has(nextId)) {
      resolved.set(priorId, null);
      return null;
    }
    claimedNext.add(nextId);
    resolved.set(priorId, nextId);
    return nextId;
  };

  const remapSingle = (edit: DetectionIdEdit): void => {
    const nextId = resolvePrior(edit.detectionId);
    if (!nextId) {
      orphans.push(edit);
      return;
    }
    remapped.push(nextId === edit.detectionId ? edit : { ...edit, detectionId: nextId });
  };

  const remapMany = (edit: DetectionIdsEdit): void => {
    const matched: string[] = [];
    const unmatched: string[] = [];
    for (const id of edit.detectionIds) {
      const nextId = resolvePrior(id);
      if (nextId) matched.push(nextId);
      else unmatched.push(id);
    }
    if (matched.length > 0) {
      const same =
        matched.length === edit.detectionIds.length && matched.every((id, index) => id === edit.detectionIds[index]);
      remapped.push(same ? edit : { ...edit, detectionIds: matched });
    }
    if (unmatched.length > 0) {
      orphans.push({ ...edit, detectionIds: unmatched });
    }
  };

  const remapLinear = (edit: LinearIdEdit): void => {
    if (knownLinear == null || knownLinear.has(edit.linearId)) {
      remapped.push(edit);
      return;
    }
    orphans.push(edit);
  };

  for (const edit of edits) {
    switch (edit.op) {
      case 'add':
        remapped.push(edit);
        break;
      case 'confirm':
      case 'unconfirm':
        remapMany(edit);
        break;
      case 'reclassify':
      case 'set_note':
      case 'set_label':
      case 'assign_legend':
      case 'delete':
      case 'restore':
      case 'set_boq_excluded':
      case 'move':
        remapSingle(edit);
        break;
      case 'set_linear_excluded':
      case 'set_linear_length':
        remapLinear(edit);
        break;
      case 'confirm_linear': {
        if (knownLinear == null) {
          remapped.push(edit);
          break;
        }
        const matched = edit.linearIds.filter((id) => knownLinear.has(id));
        const unmatched = edit.linearIds.filter((id) => !knownLinear.has(id));
        if (matched.length > 0) {
          const same =
            matched.length === edit.linearIds.length && matched.every((id, index) => id === edit.linearIds[index]);
          remapped.push(same ? edit : { ...edit, linearIds: matched });
        }
        if (unmatched.length > 0) orphans.push({ ...edit, linearIds: unmatched });
        break;
      }
      case 'save_legend':
      case 'set_floor':
      case 'set_sheet_multiplier':
      case 'set_scale':
      case 'upsert_area':
      case 'delete_area':
      case 'set_sheet_included':
      case 'pair_sheets':
      case 'unpair_sheets':
      case 'confirm_plan_review':
      case 'assign_consultant':
      case 'set_unified_members':
      case 'calibrate_distance':
      case 'set_linear_type':
      case 'set_linear_diameter':
      case 'set_linear_material':
      case 'set_linear_points':
      case 'append_linear_point':
      case 'remove_linear_vertex':
      case 'split_linear':
      case 'join_linear':
      case 'reset_linear':
        remapped.push(edit);
        break;
      default: {
        const unreachable: never = edit;
        orphans.push(unreachable);
      }
    }
  }

  return { remapped, orphans };
}

export function detectionMatchKey(detection: WorkerDetection): EditMatchKey {
  return { sheetKey: detection.sheetKey, signature: detection.signature, x: detection.x, y: detection.y };
}

export function matchDetectionForEdit(
  edit: TakeoffEdit,
  priorDetections: readonly WorkerDetection[],
  newDetections: readonly WorkerDetection[],
  _tolerancePx = DEFAULT_POSITION_TOLERANCE_PX,
): { matchedId: string | null; orphan: boolean } {
  void _tolerancePx;
  if (edit.op === 'add') return { matchedId: edit.tempId, orphan: false };
  if (!('detectionId' in edit)) return { matchedId: null, orphan: true };
  const prior = priorDetections.find((detection) => detection.id === edit.detectionId);
  if (!prior) return { matchedId: null, orphan: true };
  const matchedId = strictMatchDetectionId(prior, newDetections);
  return matchedId ? { matchedId, orphan: false } : { matchedId: null, orphan: true };
}

export function remapEditsToNewDetections(
  edits: readonly TakeoffEdit[],
  priorDetections: readonly WorkerDetection[],
  newDetections: readonly WorkerDetection[],
): StrictRemapResult {
  return strictRemapEditsToNewDetections(edits, priorDetections, newDetections);
}
