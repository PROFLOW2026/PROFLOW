import type { CompletenessLayerStatus, CompletenessSnapshotDto, EffectiveDetection, TakeoffReviewReason } from './contracts';
import { isDetectionCountable } from './counting-policy';
import {
  conversionLayerStatus,
  normalizeConversionDropCount,
  normalizeConversionIntegrity,
  type ConversionIntegrity,
} from './conversion-layer';

/**
 * Six separate layers. A green layer is not evidence for the next one.
 * Reporting only — this does not write confirms or produce a document.
 */
export type CompletenessSheetInput = {
  readonly analyzed?: 'full' | 'partial' | 'skipped';
  readonly xrefsMissing?: readonly unknown[];
  /** Omitted sheets are treated as included. */
  readonly included?: boolean;
};

export type CompletenessEvaluationInput = {
  readonly conversionIntegrity?: ConversionIntegrity | null;
  /**
   * Worker drop count. `0` with integrity `ok` can green the conversion contribution.
   * `null`/omitted does not invent a zero and does not promote `unknown`.
   * A positive count blocks even when integrity says `ok`.
   */
  readonly conversionDropCount?: number | null;
  readonly sourcesScanned?: readonly string[] | null;
  readonly jobFailed?: boolean;
  readonly sheets?: readonly CompletenessSheetInput[] | null;
  readonly detections: readonly EffectiveDetection[];
  /** Occurrence ids that passed isOccurrenceEligibleForAutoConfirm. */
  readonly eligibility?: ReadonlyMap<string, boolean>;
  /** A verified library row exists for this office/analysis. */
  readonly verifiedLibraryPresent?: boolean;
  /**
   * Eligible occurrence count. When omitted, counted from `eligibility`.
   * Zero with a verified library is a failed automation, not a silent pass.
   */
  readonly nEligible?: number;
  readonly officeSplitRuleVerified?: boolean;
  readonly linearIngestEnabled: boolean;
  readonly templateRequiresLengths: boolean;
  readonly autoConfirmEnabled?: boolean;
};

const QUANTITY_BLOCKS: ReadonlySet<TakeoffReviewReason> = new Set([
  'possible_duplicate',
  'possible_detail_duplicate',
  'overview_viewport',
  'multi_accessory_unresolved',
  'install_unknown',
]);

function eligibleFlag(input: CompletenessEvaluationInput, id: string): boolean {
  return input.eligibility?.get(id) === true;
}

function nEligibleOf(input: CompletenessEvaluationInput): number {
  if (typeof input.nEligible === 'number') return input.nEligible;
  let count = 0;
  for (const detection of input.detections) {
    if (eligibleFlag(input, detection.id)) count += 1;
  }
  return count;
}

function technicalStatus(input: CompletenessEvaluationInput, conversion: CompletenessLayerStatus): CompletenessLayerStatus {
  if (input.jobFailed) return 'blocked';
  const sheets = input.sheets ?? [];
  if (input.sheets == null || sheets.length === 0) {
    return conversion === 'blocked' ? 'blocked' : 'unknown';
  }
  for (const sheet of sheets) {
    if (sheet.included === false) continue;
    if (sheet.analyzed !== 'full') return 'blocked';
    if ((sheet.xrefsMissing?.length ?? 0) > 0) return 'blocked';
  }
  if (conversion !== 'green') return conversion;
  if (!input.sourcesScanned || input.sourcesScanned.length === 0) return 'unknown';
  return 'green';
}

function hasIdentity(detection: EffectiveDetection): boolean {
  if (detection.typeKey) return true;
  return detection.reasons.some(
    (reason) =>
      reason === 'unclassified' ||
      reason === 'legend_zone' ||
      reason === 'drawing_noise' ||
      reason === 'paper_space_insert' ||
      reason === 'possible_exploded_symbol' ||
      reason === 'user_excluded',
  );
}

function identificationStatus(
  detections: readonly EffectiveDetection[],
  conversion: CompletenessLayerStatus,
): CompletenessLayerStatus {
  let gap = false;
  for (const detection of detections) {
    if (detection.reasons.includes('possible_exploded_symbol')) return 'blocked';
    if (detection.paperSpace === true && !detection.reasons.includes('paper_space_insert')) return 'blocked';
    if (!hasIdentity(detection)) gap = true;
  }
  if (gap) return 'unknown';
  if (conversion !== 'green') return conversion;
  return 'green';
}

function classificationStatus(detections: readonly EffectiveDetection[]): CompletenessLayerStatus {
  for (const detection of detections) {
    if (detection.reasons.includes('library_legend_direct_conflict') || detection.legendHoldReason === 'conflict') {
      return 'blocked';
    }
    if (!isDetectionCountable(detection)) continue;
    if (detection.typeKey == null || detection.reasons.includes('unclassified')) return 'blocked';
  }
  return 'green';
}

function quantitiesStatus(input: CompletenessEvaluationInput): CompletenessLayerStatus {
  const splitVerified = input.officeSplitRuleVerified === true;
  for (const detection of input.detections) {
    if (detection.reasons.some((reason) => QUANTITY_BLOCKS.has(reason))) return 'blocked';
    if (detection.installStatus === 'unknown' && isDetectionCountable(detection)) return 'blocked';
    if ((detection.innerLeafCount ?? 0) > 1 && !splitVerified) return 'blocked';
  }
  return 'green';
}

function isCountableNonException(detection: EffectiveDetection, splitVerified: boolean): boolean {
  if (!isDetectionCountable(detection)) return false;
  if (detection.typeKey == null || detection.reasons.includes('unclassified')) return false;
  if (detection.legendHoldReason === 'conflict' || detection.reasons.includes('library_legend_direct_conflict')) {
    return false;
  }
  if (detection.reasons.some((reason) => QUANTITY_BLOCKS.has(reason))) return false;
  if (
    detection.reasons.includes('xref_missing') ||
    detection.reasons.includes('pdf_dwg_mismatch') ||
    detection.reasons.includes('possible_exploded_symbol') ||
    detection.reasons.includes('dynamic_block_unresolved') ||
    detection.reasons.includes('paper_space_insert') ||
    detection.reasons.includes('user_unconfirmed') ||
    detection.reasons.includes('same_floor_multi_sheet') ||
    detection.reasons.includes('conversion_integrity_unknown')
  ) {
    return false;
  }
  if (detection.installStatus === 'unknown' || detection.reasons.includes('install_unknown')) return false;
  if (detection.attrPresence === 'unreadable' || detection.dynamicPresence === 'unreadable') return false;
  if (detection.paperSpace === true) return false;
  if ((detection.innerLeafCount ?? 0) > 1 && !splitVerified) return false;
  return true;
}

function autoConfirmStatus(
  input: CompletenessEvaluationInput,
  conversion: CompletenessLayerStatus,
): CompletenessLayerStatus {
  if (conversion !== 'green') return conversion;
  const splitVerified = input.officeSplitRuleVerified === true;
  const nEligible = nEligibleOf(input);
  const pending = input.detections.filter((detection) => isCountableNonException(detection, splitVerified));
  const verified = input.verifiedLibraryPresent === true;
  const allConfirmed = pending.length > 0 && pending.every((detection) => detection.status === 'confirmed');
  if (verified && nEligible === 0 && !allConfirmed) return 'blocked';

  if (pending.length === 0) return nEligible > 0 ? 'green' : 'unknown';

  const allSatisfied = pending.every(
    (detection) => detection.status === 'confirmed' || eligibleFlag(input, detection.id),
  );
  if (!allSatisfied) return 'blocked';
  if (input.eligibility == null && input.nEligible == null) return 'unknown';
  return 'green';
}

function finalProduceStatus(
  layers: Pick<CompletenessSnapshotDto, 'technical' | 'identification' | 'classification' | 'quantities'>,
  input: CompletenessEvaluationInput,
  conversion: CompletenessLayerStatus,
): CompletenessLayerStatus {
  if (conversion !== 'green') return conversion;
  const core = [layers.technical, layers.identification, layers.classification, layers.quantities];
  if (core.some((status) => status !== 'green')) {
    return core.some((status) => status === 'blocked') ? 'blocked' : 'unknown';
  }
  if (input.templateRequiresLengths && !input.linearIngestEnabled) return 'blocked';
  return 'green';
}

export function evaluateCompletenessLayers(input: CompletenessEvaluationInput): CompletenessSnapshotDto {
  const conversionIntegrity = normalizeConversionIntegrity(input.conversionIntegrity);
  const conversionDropCount = normalizeConversionDropCount(input.conversionDropCount);
  const conversion = conversionLayerStatus(input.conversionIntegrity, input.conversionDropCount);
  const technical = technicalStatus(input, conversion);
  const identification = identificationStatus(input.detections, conversion);
  const classification = classificationStatus(input.detections);
  const quantities = quantitiesStatus(input);
  const autoConfirmEligible = autoConfirmStatus(input, conversion);
  const finalProduce = finalProduceStatus(
    { technical, identification, classification, quantities },
    input,
    conversion,
  );
  return {
    technical,
    identification,
    classification,
    quantities,
    autoConfirmEligible,
    finalProduce,
    conversionIntegrity,
    ...(conversionDropCount == null ? {} : { conversionDropCount }),
    linearIngestEnabled: input.linearIngestEnabled,
    templateRequiresLengths: input.templateRequiresLengths,
    autoConfirmEnabled: input.autoConfirmEnabled === true,
  };
}
