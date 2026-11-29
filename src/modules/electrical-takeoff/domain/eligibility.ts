import type { EffectiveDetection, TakeoffReviewReason } from './contracts';
import { conversionLayerStatus } from './conversion-layer';
import { isMultiAccessoryUnresolved } from './multi-accessory-policy';

/**
 * Reporting only. Confidence is never a condition and never a substitute.
 * This module does not write confirms.
 */
export type EligibilityContext = {
  /** True only for a library row a person marked verified. Unverified and proposed are false. */
  readonly libraryVerified: boolean;
  readonly libraryGeometryHash?: string | null;
  /** Planner/office is known. `unknown` is false. */
  readonly officeKnown: boolean;
  /** Verified office rule that splits or bundles inner accessories. Omitted means not verified. */
  readonly officeSplitRuleVerified?: boolean;
  /**
   * Plan-level conversion. Only a green conversion layer passes.
   * Unknown blocks system confirm of this plan. It does not retire the library row.
   */
  readonly conversionIntegrity?: 'ok' | 'lossy' | 'unknown' | null;
  /** Measured drop count. Positive blocks. `0` does not override `unknown`. */
  readonly conversionDropCount?: number | null;
  /** False when the sheet was partial or skipped. Omitted does not block. */
  readonly sheetAnalyzedFull?: boolean;
  /** Internal legend contradiction already resolved by the caller. */
  readonly internalLegendConflict?: boolean;
  /** ATTRIB changes the catalog item. `absent` blocks only when this is true. */
  readonly attrRequired?: boolean;
  /** Visibility/dynamic state changes the item. `absent` blocks only when this is true. */
  readonly dynamicRequired?: boolean;
};

export type AutoConfirmEligibility = {
  readonly eligible: boolean;
  readonly blockers: readonly string[];
};

const KNOWN_INSTALL = new Set(['new', 'existing', 'demolish']);

const HARD_HOLD_REASONS: readonly TakeoffReviewReason[] = [
  'xref_missing',
  'possible_duplicate',
  'pdf_dwg_mismatch',
  'possible_exploded_symbol',
  'dynamic_block_unresolved',
  'possible_detail_duplicate',
  'overview_viewport',
  'conversion_integrity_unknown',
];

function presenceBlockers(
  value: EffectiveDetection['attrPresence'],
  required: boolean | undefined,
  unreadableCode: string,
  absentCode: string,
): string[] {
  if (value === 'unreadable') return [unreadableCode];
  if (value === 'not_applicable' || value === 'present') return [];
  if (value === 'absent') return required ? [absentCode] : [];
  return required ? [absentCode] : [];
}

/**
 * Every condition must hold. A high confidence score does not make an occurrence eligible.
 * `user_unconfirmed` stays ineligible until a user confirm with overrideUnconfirm — this function only reports that.
 */
export function isOccurrenceEligibleForAutoConfirm(
  detection: EffectiveDetection,
  ctx: EligibilityContext,
): AutoConfirmEligibility {
  const blockers: string[] = [];

  if (detection.classifiedBy !== 'library') blockers.push('not_library_classified');
  if (!detection.typeKey) blockers.push('type_key_missing');
  if (ctx.libraryVerified !== true) blockers.push('library_not_verified');

  const hash = detection.geometryHash?.trim() ?? '';
  const libraryHash = ctx.libraryGeometryHash?.trim() ?? '';
  if (hash.length < 8) blockers.push('geometry_hash_missing');
  else if (libraryHash.length < 8 || hash !== libraryHash) blockers.push('geometry_hash_mismatch');

  if (ctx.officeKnown !== true) blockers.push('office_unknown');

  blockers.push(
    ...presenceBlockers(detection.attrPresence, ctx.attrRequired, 'attr_unreadable', 'attr_absent_required'),
  );
  blockers.push(
    ...presenceBlockers(
      detection.dynamicPresence,
      ctx.dynamicRequired,
      'dynamic_unreadable',
      'dynamic_absent_required',
    ),
  );

  if (detection.legendHoldReason === 'conflict' || ctx.internalLegendConflict === true) {
    blockers.push('legend_conflict');
  }
  if (detection.reasons.includes('library_legend_direct_conflict')) {
    blockers.push('library_legend_direct_conflict');
  }

  for (const reason of HARD_HOLD_REASONS) {
    if (detection.reasons.includes(reason)) blockers.push(`hard_hold:${reason}`);
  }
  if (detection.paperSpace === true || detection.reasons.includes('paper_space_insert')) {
    blockers.push('paper_space_insert');
  }
  if (detection.reasons.includes('user_unconfirmed')) blockers.push('user_unconfirmed');

  const splitVerified = ctx.officeSplitRuleVerified === true;
  if (detection.reasons.includes('multi_accessory_unresolved') && !splitVerified) {
    blockers.push('multi_accessory_unresolved');
  }
  if (isMultiAccessoryUnresolved({ innerLeafCount: detection.innerLeafCount, officeSplitRuleVerified: splitVerified })) {
    blockers.push('inner_leaf_without_office_rule');
  }

  if (conversionLayerStatus(ctx.conversionIntegrity, ctx.conversionDropCount) !== 'green') {
    blockers.push('conversion_integrity');
  }
  if (ctx.sheetAnalyzedFull === false) blockers.push('sheet_not_full');

  const install = detection.installStatus;
  if (!install || !KNOWN_INSTALL.has(install) || detection.reasons.includes('install_unknown')) {
    blockers.push('install_unknown');
  }

  const unique = [...new Set(blockers)];
  return { eligible: unique.length === 0, blockers: unique };
}

/**
 * True when the row would be auto-confirm eligible once conversion is measured clean.
 * Unknown conversion still blocks system confirm of the plan. It does not mean this
 * symbol must be taught again, and it is not by itself a per-row review defect.
 */
export function rowEligibleApartFromConversion(
  detection: EffectiveDetection,
  ctx: EligibilityContext,
): boolean {
  return isOccurrenceEligibleForAutoConfirm(detection, {
    ...ctx,
    conversionIntegrity: 'ok',
    conversionDropCount: 0,
  }).eligible;
}

/** Skip catalog-family ambiguity only for a library classification that already passed eligibility. */
export function shouldSkipAmbiguousGroup(
  detection: Pick<EffectiveDetection, 'classifiedBy'>,
  eligible: boolean,
): boolean {
  return detection.classifiedBy === 'library' && eligible === true;
}
