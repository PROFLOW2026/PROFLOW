import type { EffectiveDetection, TakeoffReviewReason } from './contracts';
import { isDetectionCountable } from './counting-policy';

/** Reasons that keep a mark in the exception queue even when library-matched. */
export const LIBRARY_HARD_HOLD_REASONS: ReadonlySet<TakeoffReviewReason> = new Set([
  'xref_missing',
  'possible_duplicate',
  'pdf_dwg_mismatch',
  'possible_exploded_symbol',
  'dynamic_block_unresolved',
  'paper_space_insert',
  'conversion_integrity_unknown',
  'multi_accessory_unresolved',
  'library_legend_direct_conflict',
  'possible_detail_duplicate',
  'install_unknown',
  'user_unconfirmed',
  'sheet_unassigned',
]);

export type LibraryQueueEligibilityDetection = Pick<
  EffectiveDetection,
  | 'status'
  | 'classifiedBy'
  | 'geometryHash'
  | 'reasons'
  | 'installStatus'
  | 'attrPresence'
  | 'dynamicPresence'
  | 'paperSpace'
  | 'typeKey'
  | 'confidence'
>;

export function detectionHasHardHold(
  detection: Pick<EffectiveDetection, 'reasons' | 'installStatus' | 'attrPresence' | 'dynamicPresence' | 'paperSpace'>,
): boolean {
  if (detection.reasons.some((r) => LIBRARY_HARD_HOLD_REASONS.has(r))) return true;
  if (detection.installStatus === 'unknown') return true;
  if (detection.attrPresence === 'unreadable' || detection.dynamicPresence === 'unreadable') return true;
  if (detection.paperSpace === true) return true;
  return false;
}

/** Mirror `skip_ambiguous_for_library_match` in the worker. */
export function skipAmbiguousForLibraryMatch(
  detection: Pick<EffectiveDetection, 'classifiedBy' | 'typeKey' | 'geometryHash'>,
): boolean {
  if (detection.classifiedBy !== 'library') return false;
  if (!detection.typeKey) return false;
  const hash = detection.geometryHash?.trim() ?? '';
  return hash.length > 0;
}

/**
 * Library hit with stable geometry that should not clog the exception queue while still suggested.
 * When true, {@link deriveNeedsReview} must be false so Approve is not blocked without a queue row.
 */
export function isEligibleLibrarySuggested(detection: EffectiveDetection): boolean {
  if (detection.status === 'confirmed') return false;
  if (detection.classifiedBy !== 'library') return false;
  if (!detection.geometryHash?.trim()) return false;
  if (detectionHasHardHold(detection)) return false;
  if (!isDetectionCountable(detection)) return false;
  return true;
}

export function isEligibleLibrarySuggestedPartial(detection: LibraryQueueEligibilityDetection): boolean {
  if (detection.status === 'confirmed') return false;
  if (detection.classifiedBy !== 'library') return false;
  if (!detection.geometryHash?.trim()) return false;
  if (detectionHasHardHold(detection)) return false;
  if (detection.reasons.some((r) => r === 'legend_zone' || r === 'drawing_noise' || r === 'user_excluded')) {
    return false;
  }
  if (detection.reasons.includes('pdf_only')) return false;
  if (detection.reasons.includes('possible_detail_duplicate')) return false;
  if (detection.reasons.includes('overview_viewport')) return false;
  return true;
}