import type { Presence } from './attr-presence';
import { conversionLayerStatus } from './conversion-layer';
import type { CompletenessLayerStatus, CompletenessSnapshotDto } from './contracts';

export type { CompletenessLayerStatus };
export type CompletenessSnapshot = CompletenessSnapshotDto;

/**
 * Unattended / automation produce. Conversion must be measured green.
 * Manual approve after review uses `canApproveManuallyAfterReview` instead.
 */
export function canProduceFinalBoq(snapshot: CompletenessSnapshot): boolean {
  if (conversionLayerStatus(snapshot.conversionIntegrity, snapshot.conversionDropCount) !== 'green') return false;
  if (snapshot.technical !== 'green') return false;
  if (snapshot.identification !== 'green') return false;
  if (snapshot.classification !== 'green') return false;
  if (snapshot.quantities !== 'green') return false;
  if (snapshot.finalProduce !== 'green') return false;
  if (snapshot.templateRequiresLengths && !snapshot.linearIngestEnabled) return false;
  return true;
}

/**
 * Existing consultant path: review the plan, then approve.
 * Unknown/lossy conversion must not block this. Auto-confirm still uses `canProduceFinalBoq`.
 */
export function canApproveManuallyAfterReview(input: {
  readonly unclassifiedCount: number;
  readonly needsReviewCount: number;
  readonly planReviewConfirmed: boolean;
  readonly hasQuantityLine: boolean;
}): boolean {
  if (!input.planReviewConfirmed) return false;
  if (input.unclassifiedCount > 0 || input.needsReviewCount > 0) return false;
  return input.hasQuantityLine;
}

export function rollbackDisablesSilentProduce(input: {
  readonly featureDisabled: 'linear' | 'autoConfirm' | 'fastPath' | 'completeness';
  readonly snapshot: CompletenessSnapshot;
}): boolean {
  if (input.featureDisabled === 'linear' && input.snapshot.templateRequiresLengths) return true;
  if (input.featureDisabled === 'autoConfirm') return true;
  if (input.featureDisabled === 'completeness') return true;
  if (input.featureDisabled === 'fastPath') {
    return (
      input.snapshot.identification !== 'green' ||
      conversionLayerStatus(input.snapshot.conversionIntegrity, input.snapshot.conversionDropCount) !== 'green'
    );
  }
  return !canProduceFinalBoq(input.snapshot);
}

export function presenceBlocksAutoConfirm(attr: Presence, dynamic: Presence): boolean {
  return attr === 'unreadable' || dynamic === 'unreadable';
}
