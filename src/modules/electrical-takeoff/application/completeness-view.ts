import type { EffectiveDetection } from '../domain/contracts';
import type { EligibilityContext } from '../domain/eligibility';

export function conversionIntegrityFromStats(
  stats: Record<string, unknown> | undefined,
): 'ok' | 'lossy' | 'unknown' {
  const raw = stats?.conversionIntegrity;
  if (raw === 'ok' || raw === 'lossy' || raw === 'unknown') return raw;
  return 'unknown';
}

export function sourcesScannedFromStats(stats: Record<string, unknown> | undefined): string[] {
  const raw = stats?.sourcesScanned;
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

export function boqTemplateRequiresLengths(doc: {
  readonly chapters: readonly { readonly items: readonly { readonly unit: string }[] }[];
} | null): boolean {
  if (!doc) return false;
  return doc.chapters.some((chapter) =>
    chapter.items.some((item) => item.unit.includes('מ"א') || item.unit.includes('מ״א')),
  );
}

export function libraryHashFromRow(row: { geometryHash?: string | null; template?: unknown }): string {
  const direct = row.geometryHash?.trim() ?? '';
  if (direct.length >= 8) return direct;
  const template = row.template as { geometryHash?: unknown } | null | undefined;
  const nested = typeof template?.geometryHash === 'string' ? template.geometryHash.trim() : '';
  return nested.length >= 8 ? nested : '';
}

export type LibraryEligibilityRow = {
  readonly verificationStatus?: string | null;
  readonly geometryHash?: string | null;
  readonly template?: unknown;
  readonly signature?: string | null;
  readonly typeKey?: string | null;
};

export function eligibilityContextForDetection(
  detection: EffectiveDetection,
  input: {
    readonly verifiedRows: readonly LibraryEligibilityRow[];
    readonly officeKnown: boolean;
    readonly conversionIntegrity: 'ok' | 'lossy' | 'unknown';
    readonly conversionDropCount?: number | null;
    readonly sheetAnalyzedFull?: boolean;
  },
): EligibilityContext {
  const hash = detection.geometryHash?.trim() ?? '';
  const byHash =
    hash.length >= 8 ? input.verifiedRows.find((row) => libraryHashFromRow(row) === hash) : undefined;
  const bySignature =
    byHash ??
    input.verifiedRows.find(
      (row) => row.signature === detection.signature && (!row.typeKey || row.typeKey === detection.typeKey),
    );
  const libraryHash = bySignature ? libraryHashFromRow(bySignature) : '';
  return {
    libraryVerified: bySignature?.verificationStatus === 'verified',
    libraryGeometryHash: libraryHash || null,
    officeKnown: input.officeKnown,
    officeSplitRuleVerified: false,
    conversionIntegrity: input.conversionIntegrity,
    ...(input.conversionDropCount === undefined ? {} : { conversionDropCount: input.conversionDropCount }),
    ...(input.sheetAnalyzedFull === undefined ? {} : { sheetAnalyzedFull: input.sheetAnalyzedFull }),
  };
}
