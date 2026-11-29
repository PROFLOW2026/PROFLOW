import type { CatalogType, EffectiveDetection, ElectricalCategory, TakeoffReviewReason } from '../domain/contracts';
import { isDetectionCountable } from '../domain/counting-policy';
import { hasLegendQuantityIdentity } from '../domain/legend-identity';
import { hasConfirmableLegendName } from '../domain/review-copy';
import { confirmIdentityKey, hasRealLegendConflict, visibleDetectionReasons } from './takeoff-analysis-view';
import { sameSymbolDetections } from './symbol-group';
import { occurrenceFocusRect, symbolContextRect, symbolThumbnailRect } from './viewer/viewer-math';

/**
 * Guided review groups for marks that still need human action.
 * In wave 3 the workspace scopes these via {@link buildExceptionAwareReviewGroups} so only exception-queue items are reviewed.
 */
/** Why a countable mark is in the guided review. Derived only from the engine fields already on the mark. */
export type ReviewKind = 'missingType' | 'confirmType' | 'uncertain';

const UNCERTAIN_REASONS = new Set<TakeoffReviewReason>([
  'type_ambiguous',
  'possible_duplicate',
  'pdf_dwg_mismatch',
  'pdf_only',
  'dwg_only',
  'xref_missing',
  'tag_unread',
  'overlapping_symbols_peeled',
  'possible_exploded_symbol',
  'legend_unmapped',
]);

export const CATALOG_CATEGORY_ORDER: readonly ElectricalCategory[] = [
  'lighting',
  'emergency_lighting',
  'power',
  'control',
  'communication',
  'low_voltage',
  'fire_detection',
  'panels_distribution',
  'conduit_tray',
  'other',
  'unknown',
];

export type ReviewGroup = {
  key: string;
  kind: ReviewKind;
  typeKey: string | null;
  detectionIds: string[];
  focusId: string;
  occurrences: number;
  reasons: TakeoffReviewReason[];
};

export type TypeSuggestion = {
  typeKey: string;
  source: 'library' | 'sameSymbol';
};

const IGNORED_SYMBOL = /^(unk|unknown|user|manual|none|drawing_noise|legend_margin)$/i;

export function needsGuidedReview(detection: EffectiveDetection): boolean {
  if (!isDetectionCountable(detection)) return false;
  if (detection.status === 'confirmed') return false;
  if (detection.reasons.includes('drawing_noise') || detection.reasons.includes('legend_zone')) return false;
  if (hasLegendQuantityIdentity(detection)) return false;
  return detection.needsReview || detection.typeKey == null;
}

export function reviewKind(detection: EffectiveDetection): ReviewKind | null {
  if (!needsGuidedReview(detection)) return null;
  if (!detection.typeKey && !hasConfirmableLegendName(detection)) return 'missingType';
  if (detection.reasons.some((reason) => UNCERTAIN_REASONS.has(reason))) return 'uncertain';
  return 'confirmType';
}

const HARD_SCOPE_REASONS = new Set<TakeoffReviewReason>([
  'pdf_dwg_mismatch',
  'possible_duplicate',
]);

function reviewIdentityCluster(detection: EffectiveDetection): string {
  const conflict = hasRealLegendConflict(detection) ? 'conflict' : 'ok';
  return `${confirmIdentityKey(detection)}::${conflict}`;
}

/** Bulk apply is the default for identical marks. Real overlay conflicts stay one-by-one. */
export function defaultReviewScope(
  group: Pick<ReviewGroup, 'kind' | 'occurrences' | 'reasons'>,
): 'one' | 'group' {
  if (group.occurrences <= 1) return 'one';
  if (group.reasons.some((reason) => HARD_SCOPE_REASONS.has(reason))) return 'one';
  return 'group';
}

/** Block name or legend key already stored on the mark. Nothing is inferred from the drawing. */
export function symbolIdentityLabel(
  detection: { rawClass: string; signature?: string | null },
): { kind: 'block' | 'legend'; value: string } | null {
  const raw = detection.rawClass.trim();
  if (!raw || IGNORED_SYMBOL.test(raw) || /^p\d+#\d+$/i.test(raw) || /^C\d+$/.test(raw)) return null;
  const value = raw.replace(/^block:/i, '').trim();
  if (!value) return null;
  if (/^L\d+$/i.test(value) && !detection.signature?.startsWith('block:')) return { kind: 'legend', value };
  return { kind: 'block', value };
}

export type SymbolCropSource = { sx: number; sy: number; sw: number; sh: number };

/**
 * Source rectangle, in preview-image pixels, centered on one mark.
 * The window stays a small part of the sheet so the symbol can be enlarged.
 */
export function symbolCropSource(
  detection: { x: number; y: number; w: number; h: number },
  sheet: { widthPx: number; heightPx: number },
  image: { width: number; height: number },
  mode: 'thumb' | 'focus' | 'context' = 'focus',
): SymbolCropSource {
  const focus =
    mode === 'thumb'
      ? symbolThumbnailRect(detection)
      : mode === 'context'
        ? symbolContextRect(detection)
        : occurrenceFocusRect(detection);
  const scaleX = image.width / sheet.widthPx;
  const scaleY = image.height / sheet.heightPx;
  const sw = Math.max(1, focus.width * scaleX);
  const sh = Math.max(1, focus.height * scaleY);
  return { sx: focus.x * scaleX - sw / 2, sy: focus.y * scaleY - sh / 2, sw, sh };
}

/**
 * One step per identical symbol group. Marks that share a block but differ in type or review reason
 * stay in separate groups, so a classification cannot spill onto them.
 */
export function buildReviewGroups(detections: readonly EffectiveDetection[]): ReviewGroup[] {
  const pending = detections
    .filter(needsGuidedReview)
    .sort((a, b) => a.id.localeCompare(b.id, 'en'));
  const used = new Set<string>();
  const groups: ReviewGroup[] = [];
  for (const detection of pending) {
    if (used.has(detection.id)) continue;
    const kind = reviewKind(detection);
    if (!kind) continue;
    const cluster = reviewIdentityCluster(detection);
    const mates = sameSymbolDetections(detection, detections)
      .filter(
        (item) =>
          reviewKind(item) === kind &&
          item.typeKey === detection.typeKey &&
          reviewIdentityCluster(item) === cluster,
      )
      .sort((a, b) => a.id.localeCompare(b.id, 'en'));
    for (const mate of mates) used.add(mate.id);
    const reasons = new Set<TakeoffReviewReason>();
    for (const mate of mates) {
      for (const reason of visibleDetectionReasons(mate)) reasons.add(reason);
    }
    groups.push({
      key: `${kind}::${detection.typeKey ?? ''}::${cluster}`,
      kind,
      typeKey: detection.typeKey,
      detectionIds: mates.map((mate) => mate.id),
      focusId: mates[0]?.id ?? detection.id,
      occurrences: mates.length,
      reasons: [...reasons],
    });
  }
  const rank: Record<ReviewKind, number> = { missingType: 0, uncertain: 1, confirmType: 2 };
  return groups.sort(
    (a, b) => rank[a.kind] - rank[b.kind] || b.occurrences - a.occurrences || a.key.localeCompare(b.key, 'en'),
  );
}

/** After an exclude save, leave the excluded marks and land on the next real review item. */
export function nextReviewFocusAfterExclude(input: {
  excludedIds: readonly string[];
  previousKey: string | null;
  previousIndex: number;
  detections: readonly EffectiveDetection[];
}): { groupIndex: number; focusId: string | null; completedKey: string | null } {
  const groups = buildReviewGroups(input.detections);
  const excluded = new Set(input.excludedIds);
  const same = input.previousKey ? groups.findIndex((group) => group.key === input.previousKey) : -1;
  if (same >= 0) {
    const group = groups[same]!;
    const focusId = group.detectionIds.find((id) => !excluded.has(id)) ?? group.focusId;
    return { groupIndex: same, focusId, completedKey: null };
  }
  if (groups.length === 0) {
    return { groupIndex: 0, focusId: null, completedKey: input.previousKey };
  }
  const groupIndex = Math.min(Math.max(0, input.previousIndex), groups.length - 1);
  return { groupIndex, focusId: groups[groupIndex]!.focusId, completedKey: input.previousKey };
}

export function reviewProgress(
  seen: ReadonlySet<string>,
  groups: readonly { key: string }[],
): { checked: number; total: number } {
  const open = new Set(groups.map((group) => group.key));
  let checked = 0;
  for (const key of seen) {
    if (!open.has(key)) checked += 1;
  }
  return { checked, total: seen.size };
}

/** A suggestion is an existing catalog type already tied to this signature or to the same symbol. */
export function typeSuggestions(
  focus: EffectiveDetection,
  all: readonly EffectiveDetection[],
  library: readonly { signature: string; typeKey: string }[],
  catalogKeys: ReadonlySet<string>,
): TypeSuggestion[] {
  const out: TypeSuggestion[] = [];
  const seen = new Set<string>();
  const add = (typeKey: string, source: TypeSuggestion['source']) => {
    if (!catalogKeys.has(typeKey) || seen.has(`${source}:${typeKey}`)) return;
    seen.add(`${source}:${typeKey}`);
    out.push({ typeKey, source });
  };
  const signature = focus.signature?.trim();
  if (signature) {
    const keys = [...new Set(library.filter((entry) => entry.signature === signature).map((entry) => entry.typeKey))];
    if (keys.length === 1 && keys[0]) add(keys[0], 'library');
  }
  const siblingTypes = [
    ...new Set(
      sameSymbolDetections(focus, all)
        .filter((item) => item.id !== focus.id && item.typeKey)
        .map((item) => item.typeKey as string),
    ),
  ];
  if (siblingTypes.length === 1 && siblingTypes[0]) add(siblingTypes[0], 'sameSymbol');
  return out;
}

export function filterCatalog(
  catalog: readonly CatalogType[],
  category: 'all' | ElectricalCategory,
  query: string,
  selectedKey: string,
): CatalogType[] {
  const q = query.trim().toLowerCase();
  const rows = catalog.filter((type) => {
    if (type.archived && type.key !== selectedKey) return false;
    if (category !== 'all' && type.category !== category) return false;
    if (!q) return true;
    if (type.nameHe.toLowerCase().includes(q) || type.key.toLowerCase().includes(q)) return true;
    return type.builtIn && type.keywordsHe.some((keyword) => keyword.toLowerCase().includes(q));
  });
  if (selectedKey && !rows.some((type) => type.key === selectedKey)) {
    const selected = catalog.find((type) => type.key === selectedKey);
    if (selected) return [selected, ...rows];
  }
  return rows;
}

export function groupCatalog(types: readonly CatalogType[]): { category: ElectricalCategory; types: CatalogType[] }[] {
  return CATALOG_CATEGORY_ORDER.map((category) => ({
    category,
    types: types.filter((type) => type.category === category),
  })).filter((group) => group.types.length > 0);
}
