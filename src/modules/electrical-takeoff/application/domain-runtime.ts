/**
 * Bridge to Agent 3 pure domain modules.
 */
import type { Boq, CatalogType, EffectiveDetection, MeasurementRuleSet, TakeoffEdit, WorkerDetection } from '../domain/contracts';
import { applyEdits } from '../domain/edits';
import { computeBoq } from '../domain/boq-engine';
import { loadDefaultCatalog as readDefaultCatalog } from '../domain/catalog';
import { strictRemapEditsToNewDetections } from './orphan-edit-matching';

export type ApplyEditsWithOrphansOptions = {
  /** Previous job detections. When set, instance edits remap strictly onto `base`. */
  readonly priorDetections?: readonly WorkerDetection[];
  readonly linearIds?: readonly string[];
};

function danglingInstanceEdits(
  base: readonly WorkerDetection[],
  edits: readonly TakeoffEdit[],
  linearIds: readonly string[] | undefined,
): TakeoffEdit[] {
  const ids = new Set(base.map((row) => row.id));
  const linear = linearIds ? new Set(linearIds) : null;
  const orphans: TakeoffEdit[] = [];
  for (const edit of edits) {
    if (edit.op === 'add') continue;
    if ('detectionId' in edit && !ids.has(edit.detectionId)) {
      orphans.push(edit);
      continue;
    }
    if ('detectionIds' in edit) {
      const missing = edit.detectionIds.filter((id) => !ids.has(id));
      if (missing.length > 0) orphans.push({ ...edit, detectionIds: missing });
    }
    if ('linearId' in edit && linear && !linear.has(edit.linearId)) orphans.push(edit);
    if (edit.op === 'confirm_linear' && linear) {
      const missing = edit.linearIds.filter((id) => !linear.has(id));
      if (missing.length > 0) orphans.push({ ...edit, linearIds: missing });
    }
  }
  return orphans;
}

export function applyEditsWithOrphans(
  base: readonly WorkerDetection[],
  edits: readonly TakeoffEdit[],
  options?: ApplyEditsWithOrphansOptions,
): { detections: EffectiveDetection[]; orphanEdits: TakeoffEdit[]; appliedEdits: TakeoffEdit[] } {
  const prior = options?.priorDetections;
  if (prior && prior.length > 0) {
    const { remapped, orphans } = strictRemapEditsToNewDetections(edits, prior, base, options?.linearIds);
    return { detections: applyEdits(base, remapped), orphanEdits: orphans, appliedEdits: remapped };
  }
  return {
    detections: applyEdits(base, edits),
    orphanEdits: danglingInstanceEdits(base, edits, options?.linearIds),
    appliedEdits: [...edits],
  };
}

export async function loadApplyEdits(): Promise<typeof applyEditsWithOrphans> {
  return applyEditsWithOrphans;
}

export async function loadComputeBoq(): Promise<
  (detections: EffectiveDetection[], ruleSet: MeasurementRuleSet, approved: boolean) => Boq
> {
  return (detections, ruleSet, approved) =>
    computeBoq({
      detections,
      sheets: [],
      areas: [],
      catalog: readDefaultCatalog(),
      ruleSet,
      linear: [],
      state: approved ? 'approved' : 'draft',
    });
}

export async function loadDefaultCatalog(): Promise<readonly CatalogType[]> {
  return readDefaultCatalog();
}