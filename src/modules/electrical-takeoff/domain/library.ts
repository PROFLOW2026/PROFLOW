import type { SymbolLibraryEntry, WorkerDetection } from './contracts';
import { normalizePlannerKey } from './planner-key';
import { sha1Hex } from './sha1';

export type LibraryMatchInput = {
  readonly signature: string;
  readonly signatureKind: WorkerDetection['signatureKind'];
};

export function blockSignature(blockName: string): string {
  const name = blockName.trim() || 'unknown';
  return `block:${name.toLowerCase()}`;
}

export function legendKeySignature(legendKey: string): string {
  const key = legendKey.trim();
  return `legend:${sha1Hex(key).slice(0, 16)}`;
}

/** Planner library identity for a legend description. Hash of the text, never the block name. */
export function legendTextLibrarySignature(decodedText: string): string {
  return legendKeySignature(decodedText.replace(/\s+/g, ' ').trim());
}

export function shapeSignatureFromMaskB64(maskB64: string): string {
  const norm = maskB64.trim();
  return `shape:${sha1Hex(norm)}`;
}

/**
 * Planner library row for a legend key, including a symbol that has no plan marks.
 * The worker matches `signatureKind` + `signature` on the next analysis.
 */
export function buildLegendLibraryEntry(input: {
  readonly id: string;
  readonly plannerKey: string;
  readonly legendKey: string;
  readonly typeKey: string;
  readonly label?: string;
  readonly createdAtIso?: string;
  /** Normalized legend sentence. When present, this is the library identity — not the row id. */
  readonly legendText?: string;
}): SymbolLibraryEntry {
  const legendKey = input.legendKey.trim();
  const typeKey = input.typeKey.trim();
  const text = (input.legendText ?? legendKey).replace(/\s+/g, ' ').trim();
  return {
    id: input.id,
    plannerKey: normalizePlannerKey(input.plannerKey),
    signatureKind: 'legend-key',
    signature: legendTextLibrarySignature(text),
    typeKey,
    label: input.label ?? text,
    createdAtIso: input.createdAtIso,
  };
}

/**
 * Build a planner-scoped library entry from a detection the user confirmed/reclassified.
 * PDF-shape needs `maskB64` from the engine (legend row / cluster mask). If missing, lead must add
 * `maskB64` on WorkerDetection or pass it from legend entry artifacts.
 */
export function buildLibraryEntry(input: {
  readonly id: string;
  readonly plannerKey: string;
  readonly detection: Pick<WorkerDetection, 'signature' | 'signatureKind' | 'rawClass' | 'blockName' | 'legendKey' | 'maskB64' | 'geometryHash'>;
  readonly typeKey: string;
  readonly label?: string;
  readonly maskB64?: string | null;
  readonly colorHex?: string | null;
  readonly createdAtIso?: string;
}): SymbolLibraryEntry {
  const planner = normalizePlannerKey(input.plannerKey);
  let signature = input.detection.signature;
  let signatureKind = input.detection.signatureKind;

  if (input.detection.signatureKind === 'dwg-block' && input.detection.blockName) {
    signature = blockSignature(input.detection.blockName);
    signatureKind = 'dwg-block';
  } else if (input.detection.legendKey) {
    signature = legendKeySignature(input.detection.legendKey);
    signatureKind = 'legend-key';
  }

  const mask = input.detection.maskB64 ?? input.maskB64 ?? null;
  if (mask && signatureKind === 'pdf-shape') {
    signature = shapeSignatureFromMaskB64(mask);
  }

  const template =
    mask && signatureKind !== 'dwg-block'
      ? { size: 64 as const, maskB64: mask, colorHex: input.colorHex ?? null }
      : null;

  const geometryHash = input.detection.geometryHash?.trim() || undefined;
  return {
    id: input.id,
    plannerKey: planner,
    signatureKind,
    signature,
    template: template ?? undefined,
    ...(geometryHash ? { geometryHash } : {}),
    typeKey: input.typeKey,
    label: input.label ?? input.detection.rawClass,
    createdAtIso: input.createdAtIso,
  };
}

export function findLibraryMatch(
  library: readonly SymbolLibraryEntry[],
  plannerKey: string,
  probe: LibraryMatchInput,
): SymbolLibraryEntry | null {
  const pk = normalizePlannerKey(plannerKey);
  for (const entry of library) {
    if (normalizePlannerKey(entry.plannerKey) !== pk) continue;
    if (entry.signature === probe.signature && entry.signatureKind === probe.signatureKind) return entry;
  }
  return null;
}

export function libraryWinsOverLegend(entry: SymbolLibraryEntry | null): boolean {
  return entry !== null;
}

/** Import writes this until a person assigns a catalog type. Worker auto-match must not use it. */
export const UNCLASSIFIED_LIBRARY_TYPE_KEY = 'unknown.unclassified';

export type LibraryPersistProposal = {
  readonly signature: string;
  readonly geometryHash: string;
  readonly typeKey: string;
  readonly label: string;
  readonly template: Record<string, unknown> | null;
  readonly attrFingerprint: string;
  readonly dynamicState: string;
};

export function buildProposedBlockLibraryRow(input: {
  readonly plannerKey: string;
  readonly proposal: {
    readonly signature: string;
    readonly geometryHash: string;
    readonly label: string;
    readonly blockName: string;
    readonly attrTags: readonly string[];
  };
}): LibraryPersistProposal {
  const label = input.proposal.label.trim() || input.proposal.blockName;
  const attrFingerprint =
    input.proposal.attrTags.length > 0 ? input.proposal.attrTags.slice().sort().join('|') : '';
  return {
    signature: input.proposal.signature,
    geometryHash: input.proposal.geometryHash,
    typeKey: UNCLASSIFIED_LIBRARY_TYPE_KEY,
    label,
    attrFingerprint,
    dynamicState: '',
    template: { geometryHash: input.proposal.geometryHash, attrTags: input.proposal.attrTags },
  };
}

export function isWorkerAutoMatchLibraryStatus(status: string | null | undefined): boolean {
  return status === 'verified';
}

export function isCatalogAssignedTypeKey(typeKey: string | null | undefined): boolean {
  const key = typeKey?.trim() ?? '';
  return key.length > 0 && key !== UNCLASSIFIED_LIBRARY_TYPE_KEY;
}

export type LibraryReteachRow = {
  readonly signature: string;
  readonly verificationStatus?: string | null;
  readonly retiredAt?: Date | string | null;
};

/** Verified office blocks are not re-taught by a later library import of the same signature. */
export function shouldSkipReteachOfVerifiedBlock(
  existing: readonly LibraryReteachRow[],
  signature: string,
): boolean {
  const sig = signature.trim();
  if (!sig) return false;
  return existing.some(
    (row) =>
      row.signature === sig && row.verificationStatus === 'verified' && (row.retiredAt == null || row.retiredAt === ''),
  );
}