import type {
  AnalysisView,
  EffectiveDetection,
  ExceptionQueueItem,
  ExceptionQueueKind,
  TakeoffEdit,
  TakeoffReviewReason,
  WorkerLinear,
} from '../domain/contracts';
import {
  detectionHasHardHold,
  isEligibleLibrarySuggested,
  LIBRARY_HARD_HOLD_REASONS,
} from '../domain/library-queue-eligibility';
import { hasRealLegendConflict } from './takeoff-analysis-view';
import { buildReviewGroups, needsGuidedReview, type ReviewGroup } from './review-guide';

/** @deprecated Import {@link LIBRARY_HARD_HOLD_REASONS} from domain. */
export const HARD_HOLD_REASONS = LIBRARY_HARD_HOLD_REASONS;

export { detectionHasHardHold, isEligibleLibrarySuggested };

function kindForDetection(detection: EffectiveDetection): ExceptionQueueKind | null {
  if (!needsGuidedReview(detection) && !detectionHasHardHold(detection)) return null;
  if (isEligibleLibrarySuggested(detection)) return null;
  if (detection.reasons.includes('library_legend_direct_conflict') || hasRealLegendConflict(detection)) {
    return 'legend_conflict';
  }
  if (detection.reasons.includes('possible_detail_duplicate')) return 'detail_duplicate';
  if (detection.reasons.includes('multi_accessory_unresolved')) return 'multi_accessory';
  if (detection.reasons.includes('conversion_integrity_unknown')) return 'conversion';
  if (detection.installStatus === 'unknown' || detection.reasons.includes('install_unknown')) return 'install_unknown';
  if (detectionHasHardHold(detection)) return 'hard_hold';
  if (!detection.typeKey) return 'unclassified';
  if (needsGuidedReview(detection)) return 'hard_hold';
  return null;
}

function linearQueueItem(run: WorkerLinear): ExceptionQueueItem | null {
  if (!run.scaleVerified || run.lengthMeters == null) {
    return {
      id: `linear:${run.id}`,
      kind: 'linear_unscaled',
      linearId: run.id,
      sheetKey: run.sheetKey,
      message: run.typeKey ?? 'linear',
    };
  }
  if (run.reasons?.includes('sheet_unassigned')) {
    return {
      id: `linear:${run.id}:sheet_unassigned`,
      kind: 'hard_hold',
      linearId: run.id,
      sheetKey: run.sheetKey,
      reason: 'sheet_unassigned',
      message: 'תוואי משותף לכמה גיליונות — נספר פעם אחת בכתב הכולל, בלי שיוך קומה',
    };
  }
  return null;
}

function conversionQueueItem(view: AnalysisView): ExceptionQueueItem | null {
  const integrity = view.completeness?.conversionIntegrity;
  if (integrity === 'ok' || integrity === undefined) return null;
  return {
    id: 'conversion:integrity',
    kind: 'conversion',
    message: integrity,
  };
}

function orphanQueueItems(orphans: readonly TakeoffEdit[] | undefined): ExceptionQueueItem[] {
  if (!orphans?.length) return [];
  return orphans.map((edit, index) => ({
    id: `orphan:${index}:${edit.op}`,
    kind: 'orphan_edit' as const,
    message: edit.op,
  }));
}

/** Client-side queue until MASTER wires {@link AnalysisView.exceptionQueue}. */
export function deriveExceptionQueueFallback(view: AnalysisView): ExceptionQueueItem[] {
  const items: ExceptionQueueItem[] = [];
  for (const detection of view.detections) {
    const kind = kindForDetection(detection);
    if (!kind) continue;
    items.push({
      id: `det:${detection.id}:${kind}`,
      kind,
      detectionId: detection.id,
      sheetKey: detection.sheetKey,
      reason: detection.reasons.find((r) => HARD_HOLD_REASONS.has(r)),
      message: detection.typeKey ?? detection.rawClass,
    });
  }
  for (const run of view.linear ?? []) {
    const row = linearQueueItem(run);
    if (row) items.push(row);
  }
  const conversion = conversionQueueItem(view);
  if (conversion) items.push(conversion);
  items.push(...orphanQueueItems(view.orphanEdits));
  return items;
}

export function resolveExceptionQueue(view: AnalysisView): ExceptionQueueItem[] {
  if (view.exceptionQueue !== undefined) return view.exceptionQueue;
  return deriveExceptionQueueFallback(view);
}

export function detectionIdsFromQueue(queue: readonly ExceptionQueueItem[]): Set<string> {
  const ids = new Set<string>();
  for (const item of queue) {
    if (item.detectionId) ids.add(item.detectionId);
  }
  return ids;
}

export function buildExceptionAwareReviewGroups(view: AnalysisView): ReviewGroup[] {
  const queue = resolveExceptionQueue(view);
  if (queue.length === 0) return [];
  const allow = detectionIdsFromQueue(queue);
  const scoped = view.detections.filter((d) => allow.has(d.id));
  return buildReviewGroups(scoped);
}

export type ExceptionQueueFilter = {
  typeKey: string;
  status: '' | 'suggested' | 'confirmed';
  sheetKey: string;
  kind: '' | ExceptionQueueKind;
  boqQuery: string;
};

export const emptyExceptionQueueFilter = (): ExceptionQueueFilter => ({
  typeKey: '',
  status: '',
  sheetKey: '',
  kind: '',
  boqQuery: '',
});

export function filterExceptionQueue(
  queue: readonly ExceptionQueueItem[],
  detections: readonly EffectiveDetection[],
  filter: ExceptionQueueFilter,
): ExceptionQueueItem[] {
  const byId = new Map(detections.map((d) => [d.id, d]));
  const qBoq = filter.boqQuery.trim().toLowerCase();
  return queue.filter((item) => {
    if (filter.kind && item.kind !== filter.kind) return false;
    if (filter.sheetKey && item.sheetKey !== filter.sheetKey) return false;
    const det = item.detectionId ? byId.get(item.detectionId) : undefined;
    if (filter.typeKey && det?.typeKey !== filter.typeKey) return false;
    if (filter.status && det && det.status !== filter.status) return false;
    if (qBoq) {
      const hay = `${det?.typeKey ?? ''} ${item.message} ${item.kind}`.toLowerCase();
      if (!hay.includes(qBoq)) return false;
    }
    return true;
  });
}

export function groupExceptionQueueByKind(queue: readonly ExceptionQueueItem[]): Map<ExceptionQueueKind, ExceptionQueueItem[]> {
  const map = new Map<ExceptionQueueKind, ExceptionQueueItem[]>();
  for (const item of queue) {
    const list = map.get(item.kind) ?? [];
    list.push(item);
    map.set(item.kind, list);
  }
  return map;
}