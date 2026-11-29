import type { EffectiveDetection, TakeoffEdit } from '../domain/contracts';
import {
  isAutoConfirmWriteEnabled,
  type AutoConfirmWriteEnv,
} from '../domain/auto-confirm-gate';
import {
  isOccurrenceEligibleForAutoConfirm,
  type EligibilityContext,
} from '../domain/eligibility';

export type { AutoConfirmWriteEnv };
export { isAutoConfirmWriteEnabled };

/** Context for one detection. Eligibility is recomputed; a stale eligible flag is ignored. */
export type AutoConfirmEligibilityResult = {
  readonly detectionId: string;
  readonly context: EligibilityContext;
};

export type LibraryEntryIdByDetectionId =
  | ReadonlyMap<string, string | null | undefined>
  | Readonly<Record<string, string | null | undefined>>;

export type PlanAutoConfirmInput = {
  /** Effective rows after applyEdits, so sticky unconfirm is already on the detection. */
  readonly detections: readonly EffectiveDetection[];
  readonly eligibilityResults:
    | readonly AutoConfirmEligibilityResult[]
    | ReadonlyMap<string, EligibilityContext>;
  /** Required on every system confirm. Blank means no edits. */
  readonly knowledgeVersion: string;
  readonly libraryEntryIdByDetectionId?: LibraryEntryIdByDetectionId;
};

export type ApplyAutoConfirmInput = PlanAutoConfirmInput & {
  readonly env?: AutoConfirmWriteEnv;
  readonly fullCheckMode?: boolean;
  readonly vercelEnv?: string | null;
};

function isEligibilityMap(
  results: PlanAutoConfirmInput['eligibilityResults'],
): results is ReadonlyMap<string, EligibilityContext> {
  return typeof (results as ReadonlyMap<string, EligibilityContext>).get === 'function' && !Array.isArray(results);
}

function contextByDetectionId(
  results: PlanAutoConfirmInput['eligibilityResults'],
): Map<string, EligibilityContext> {
  const map = new Map<string, EligibilityContext>();
  if (isEligibilityMap(results)) {
    results.forEach((context, detectionId) => {
      if (!map.has(detectionId)) map.set(detectionId, context);
    });
    return map;
  }
  for (const row of results) {
    if (!map.has(row.detectionId)) map.set(row.detectionId, row.context);
  }
  return map;
}

function libraryEntryIdFor(
  source: LibraryEntryIdByDetectionId | undefined,
  detectionId: string,
): string | undefined {
  if (!source) return undefined;
  const raw =
    'get' in source && typeof source.get === 'function'
      ? source.get(detectionId)
      : (source as Record<string, string | null | undefined>)[detectionId];
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * System confirm edits for suggested occurrences that pass
 * isOccurrenceEligibleForAutoConfirm. Does not persist.
 * Confidence is not a reason to confirm. overrideUnconfirm is never set.
 */
export function planAutoConfirmEdits(input: PlanAutoConfirmInput): TakeoffEdit[] {
  const knowledgeVersion = input.knowledgeVersion.trim();
  if (!knowledgeVersion) return [];

  const contexts = contextByDetectionId(input.eligibilityResults);
  const groups = new Map<string, { libraryEntryId?: string; ids: string[] }>();
  const seen = new Set<string>();

  for (const detection of input.detections) {
    if (seen.has(detection.id)) continue;
    seen.add(detection.id);
    if (detection.status !== 'suggested') continue;
    if (detection.reasons.includes('user_unconfirmed')) continue;

    const context = contexts.get(detection.id);
    if (!context) continue;
    if (!isOccurrenceEligibleForAutoConfirm(detection, context).eligible) continue;

    const libraryEntryId = libraryEntryIdFor(input.libraryEntryIdByDetectionId, detection.id);
    const key = libraryEntryId ?? '';
    const group = groups.get(key) ?? { ...(libraryEntryId ? { libraryEntryId } : {}), ids: [] };
    group.ids.push(detection.id);
    groups.set(key, group);
  }

  const ordered = [...groups.values()].sort((left, right) => {
    if (!left.libraryEntryId && right.libraryEntryId) return 1;
    if (left.libraryEntryId && !right.libraryEntryId) return -1;
    return (left.libraryEntryId ?? '').localeCompare(right.libraryEntryId ?? '', 'en');
  });

  return ordered.map((group) => {
    const detectionIds = [...group.ids].sort((a, b) => a.localeCompare(b, 'en'));
    return {
      op: 'confirm' as const,
      detectionIds,
      actorType: 'system' as const,
      knowledgeVersion,
      ...(group.libraryEntryId ? { libraryEntryId: group.libraryEntryId } : {}),
    };
  });
}

/**
 * Edits to append after ingestWorkerResult. Empty unless the write gate is on.
 * Persistence stays with the caller.
 */
export function applyAutoConfirmPlan(input: ApplyAutoConfirmInput): TakeoffEdit[] {
  if (
    !isAutoConfirmWriteEnabled({
      env: input.env,
      fullCheckMode: input.fullCheckMode,
      vercelEnv: input.vercelEnv,
    })
  ) {
    return [];
  }
  return planAutoConfirmEdits(input);
}
