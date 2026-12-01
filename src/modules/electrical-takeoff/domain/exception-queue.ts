import type {
  CompletenessSnapshotDto,
  EffectiveDetection,
  ExceptionQueueItem,
  ExceptionQueueKind,
  TakeoffReviewReason,
  WorkerLinear,
} from './contracts';
import { ALWAYS_NON_COUNTABLE, isDetectionCountable } from './counting-policy';
import { conversionLayerStatus } from './conversion-layer';

/**
 * Focused exception list. Suggested library matches that already passed eligibility are not exceptions.
 * Orphan edits stay empty here — Agent 7 owns them. This function does not write confirms.
 */
export type ExceptionQueueInput = {
  readonly detections: readonly EffectiveDetection[];
  readonly linear?: readonly WorkerLinear[];
  readonly completeness?: CompletenessSnapshotDto | null;
  readonly conversionIntegrity?: 'ok' | 'lossy' | 'unknown' | null;
  /** Positive count is a plan-level conversion exception even if integrity says `ok`. */
  readonly conversionDropCount?: number | null;
  /** Ids for which {@link isOccurrenceEligibleForAutoConfirm} returned eligible. */
  readonly eligibleIds?: ReadonlySet<string>;
  readonly officeSplitRuleVerified?: boolean;
};

const HARD_HOLD_REASONS: readonly TakeoffReviewReason[] = [
  'possible_duplicate',
  'pdf_dwg_mismatch',
  'possible_exploded_symbol',
  'dynamic_block_unresolved',
  'paper_space_insert',
  'conversion_integrity_unknown',
  'user_unconfirmed',
  'sheet_unassigned',
  'same_floor_multi_sheet',
  'overview_viewport',
];

const KIND_MESSAGE: Record<ExceptionQueueKind, string> = {
  hard_hold: 'חריג שמונע ספירה או אישור אוטומטי',
  unclassified: 'זיהוי ללא סיווג',
  legend_conflict: 'סתירה בין ספרייה למקרא או בתוך המקרא',
  conversion: 'שלמות ההמרה לא הוכחה',
  orphan_edit: 'עריכה יתומה',
  linear_unscaled: 'תוואי בלי קנה מידה מאומת',
  multi_accessory: 'בלוק רב-אביזרים בלי כלל פיצול מאומת',
  detail_duplicate: 'פרט מוגדל — לא נספר עד הכללה מפורשת',
  install_unknown: 'סטטוס התקנה לא ידוע',
};

type ResolvedKind = {
  readonly kind: ExceptionQueueKind;
  readonly reason?: TakeoffReviewReason;
};

function resolveKind(detection: EffectiveDetection, officeSplitRuleVerified: boolean): ResolvedKind | null {
  if (detection.reasons.includes('library_legend_direct_conflict') || detection.legendHoldReason === 'conflict') {
    return {
      kind: 'legend_conflict',
      reason: detection.reasons.includes('library_legend_direct_conflict')
        ? 'library_legend_direct_conflict'
        : undefined,
    };
  }
  if (detection.reasons.includes('possible_detail_duplicate')) {
    return { kind: 'detail_duplicate', reason: 'possible_detail_duplicate' };
  }
  const unresolvedLeaves = (detection.innerLeafCount ?? 0) > 1 && !officeSplitRuleVerified;
  if (detection.reasons.includes('multi_accessory_unresolved') || unresolvedLeaves) {
    return { kind: 'multi_accessory', reason: 'multi_accessory_unresolved' };
  }
  if (detection.reasons.includes('install_unknown') || detection.installStatus === 'unknown') {
    return { kind: 'install_unknown', reason: 'install_unknown' };
  }
  if (detection.attrPresence === 'unreadable' || detection.dynamicPresence === 'unreadable') {
    return { kind: 'hard_hold' };
  }
  const silenced = detection.reasons.some((reason) => ALWAYS_NON_COUNTABLE.has(reason));
  const unclassified =
    detection.reasons.includes('unclassified') || (detection.typeKey == null && isDetectionCountable(detection));
  if (unclassified && !silenced) return { kind: 'unclassified', reason: 'unclassified' };
  if (detection.paperSpace === true) return { kind: 'hard_hold', reason: 'paper_space_insert' };
  const hard = HARD_HOLD_REASONS.find((reason) => detection.reasons.includes(reason));
  if (hard) return { kind: 'hard_hold', reason: hard };
  return null;
}

function integrityOf(input: ExceptionQueueInput): 'ok' | 'lossy' | 'unknown' | undefined {
  if (input.conversionIntegrity === 'ok' || input.conversionIntegrity === 'lossy' || input.conversionIntegrity === 'unknown') {
    return input.conversionIntegrity;
  }
  return input.completeness?.conversionIntegrity;
}

function dropCountOf(input: ExceptionQueueInput): number | null | undefined {
  if (input.conversionDropCount !== undefined) return input.conversionDropCount;
  return input.completeness?.conversionDropCount;
}

function detectionItem(detection: EffectiveDetection, resolved: ResolvedKind): ExceptionQueueItem {
  const message =
    resolved.reason === 'sheet_unassigned'
      ? 'מופיע בכמה גיליונות — נספר פעם אחת בכתב הכולל, בלי שיוך קומה'
      : resolved.reason
        ? `${KIND_MESSAGE[resolved.kind]} (${resolved.reason})`
        : KIND_MESSAGE[resolved.kind];
  return {
    id: `det:${detection.id}:${resolved.kind}`,
    kind: resolved.kind,
    detectionId: detection.id,
    sheetKey: detection.sheetKey,
    ...(resolved.reason ? { reason: resolved.reason } : {}),
    message,
  };
}

export function buildExceptionQueue(input: ExceptionQueueInput): ExceptionQueueItem[] {
  const items: ExceptionQueueItem[] = [];
  const integrity = integrityOf(input);
  const dropCount = dropCountOf(input);
  const conversion = integrity != null || (dropCount != null && dropCount > 0)
    ? conversionLayerStatus(integrity, dropCount)
    : 'green';
  if (conversion !== 'green') {
    const blocked = conversion === 'blocked';
    items.push({
      id: 'conversion:integrity',
      kind: 'conversion',
      message: blocked
        ? 'ההמרה איבדה אובייקטים — אין הפקה סופית אוטומטית'
        : 'שלמות ההמרה לא הוכחה — אין הפקה סופית אוטומטית',
    });
  }

  const splitVerified = input.officeSplitRuleVerified === true;
  const detections = [...input.detections].sort((a, b) => a.id.localeCompare(b.id, 'en'));
  for (const detection of detections) {
    const resolved = resolveKind(detection, splitVerified);
    if (!resolved) continue;
    const eligible = input.eligibleIds?.has(detection.id) === true;
    // Same-floor and shared-copy marks stay visible. They are counted once and
    // are not a silent quantity; they do not invent a floor.
    if (
      eligible &&
      resolved.reason !== 'same_floor_multi_sheet' &&
      resolved.reason !== 'sheet_unassigned'
    ) {
      continue;
    }
    items.push(detectionItem(detection, resolved));
  }

  const linear = [...(input.linear ?? [])].sort((a, b) => a.id.localeCompare(b.id, 'en'));
  for (const run of linear) {
    if (!run.scaleVerified) {
      items.push({
        id: `linear:${run.id}`,
        kind: 'linear_unscaled',
        linearId: run.id,
        sheetKey: run.sheetKey,
        message: KIND_MESSAGE.linear_unscaled,
      });
      continue;
    }
    if (run.reasons?.includes('sheet_unassigned')) {
      items.push({
        id: `linear:${run.id}:sheet_unassigned`,
        kind: 'hard_hold',
        linearId: run.id,
        sheetKey: run.sheetKey,
        reason: 'sheet_unassigned',
        message: 'תוואי משותף לכמה גיליונות — נספר פעם אחת בכתב הכולל, בלי שיוך קומה',
      });
    }
  }

  return items;
}
