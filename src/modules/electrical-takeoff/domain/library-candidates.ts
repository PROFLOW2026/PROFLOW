import { isCatalogAssignedTypeKey, UNCLASSIFIED_LIBRARY_TYPE_KEY } from './library';

/** One symbol after edits have been applied. Deleted rows are already absent. */
export type LibraryRecoveryInstance = {
  readonly id: string;
  readonly signature?: string | null;
  readonly signatureKind?: 'pdf-shape' | 'dwg-block' | 'legend-key' | null;
  readonly blockName: string;
  readonly geometryHash?: string | null;
  readonly legendKey?: string | null;
  readonly typeKey: string | null;
  readonly origin: string;
  readonly status: 'suggested' | 'confirmed';
  readonly reasons: readonly string[];
  readonly maskB64?: string;
  readonly colorHex?: string;
};

export type LibraryRecoveryGroup = {
  readonly signature: string;
  readonly signatureKind: 'pdf-shape' | 'dwg-block' | 'legend-key';
  readonly blockName: string;
  readonly typeKey: string;
  readonly geometryHash: string;
  readonly instanceCount: number;
  readonly confirmedCount: number;
  readonly approvalStatus: 'confirmed' | 'partial' | 'none';
  readonly detectionIds: readonly string[];
  readonly legendLinked: boolean;
  readonly hasGeometryHash: true;
  readonly sharedGeometryBlocks: readonly string[];
  readonly groundingNameWarning: boolean;
  readonly maskB64?: string;
  readonly colorHex?: string;
};

export type LibraryRecoveryConflict = {
  readonly signature: string;
  readonly blockName: string;
  readonly instanceCount: number;
  readonly kinds: readonly ('type_disagreement' | 'unclassified_sibling' | 'geometry_split')[];
  readonly types: readonly { readonly typeKey: string; readonly count: number }[];
};

export type LibraryRecoveryView = {
  readonly consultantName: string | null;
  readonly plannerKey: string;
  readonly consultantKnown: boolean;
  readonly useLibrary: boolean;
  readonly sourceFileName: string | null;
  readonly ready: readonly (LibraryRecoveryGroup & { readonly typeName: string; readonly unit: string })[];
  readonly conflicts: readonly (LibraryRecoveryConflict & { readonly typeNames: readonly string[] })[];
  readonly readyCount: number;
  readonly conflictCount: number;
  readonly verifiedForNext: number;
  readonly skippedUnclassified: number;
  readonly skippedNoHash: number;
  readonly legendLinkedCount: number;
};

export type LibraryCandidateSaveResult = {
  readonly saved: readonly { readonly signature: string; readonly entryId: string; readonly verified: boolean }[];
  readonly rejected: readonly { readonly signature: string; readonly blockName: string; readonly reason: string }[];
};

export type LibraryRecovery = {
  readonly ready: readonly LibraryRecoveryGroup[];
  readonly conflicts: readonly LibraryRecoveryConflict[];
  readonly skippedUnclassified: number;
  readonly skippedNoHash: number;
};

const GND44 = /^gnd-44$/i;

function hashOk(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.trim().length >= 8;
}

function majority(values: readonly string[]): string {
  const counts = new Map<string, number>();
  for (const value of values) {
    const key = value.trim() || '—';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best = '—';
  let n = -1;
  for (const [key, count] of counts) {
    if (count > n) {
      best = key;
      n = count;
    }
  }
  return best;
}

/**
 * Library candidates from the final state of an analysis.
 * A group is ready only when every user-typed instance of that signature
 * shares one catalog type and one geometry hash. Identical geometry on
 * another block name stays a separate group and is only a warning.
 */
export function buildLibraryRecovery(instances: readonly LibraryRecoveryInstance[]): LibraryRecovery {
  const eligible = instances.filter(
    (row) =>
      row.origin === 'user_changed' &&
      Boolean(row.signature?.trim()) &&
      !row.reasons.includes('user_excluded') &&
      row.typeKey != null,
  );

  const bySignature = new Map<string, LibraryRecoveryInstance[]>();
  for (const row of eligible) {
    const signature = row.signature!.trim();
    const list = bySignature.get(signature) ?? [];
    list.push(row);
    bySignature.set(signature, list);
  }

  const ready: LibraryRecoveryGroup[] = [];
  const conflicts: LibraryRecoveryConflict[] = [];
  let skippedUnclassified = 0;
  let skippedNoHash = 0;
  const hashBlocks = new Map<string, Set<string>>();

  for (const [signature, rows] of bySignature) {
    const catalogRows = rows.filter((row) => isCatalogAssignedTypeKey(row.typeKey));
    const unclassifiedRows = rows.filter((row) => row.typeKey === UNCLASSIFIED_LIBRARY_TYPE_KEY);
    const hashed = catalogRows.filter((row) => hashOk(row.geometryHash));
    const unhashed = catalogRows.filter((row) => !hashOk(row.geometryHash));
    skippedNoHash += unhashed.length;
    if (catalogRows.length === 0) {
      skippedUnclassified += unclassifiedRows.length;
      continue;
    }

    const typeCounts = new Map<string, number>();
    for (const row of hashed) {
      const key = row.typeKey!;
      typeCounts.set(key, (typeCounts.get(key) ?? 0) + 1);
    }
    const hashes = new Set(hashed.map((row) => row.geometryHash!.trim()));
    const kinds: LibraryRecoveryConflict['kinds'][number][] = [];
    if (typeCounts.size > 1) kinds.push('type_disagreement');
    if (unclassifiedRows.length > 0) kinds.push('unclassified_sibling');
    if (hashes.size > 1) kinds.push('geometry_split');

    const blockName = majority(rows.map((row) => row.blockName));
    if (kinds.length > 0 || hashed.length === 0) {
      if (kinds.length > 0) {
        conflicts.push({
          signature,
          blockName,
          instanceCount: rows.length,
          kinds,
          types: [...typeCounts.entries()]
            .map(([typeKey, count]) => ({ typeKey, count }))
            .sort((a, b) => b.count - a.count),
        });
        for (const row of hashed) {
          const set = hashBlocks.get(row.geometryHash!.trim()) ?? new Set<string>();
          set.add(blockName);
          hashBlocks.set(row.geometryHash!.trim(), set);
        }
      }
      continue;
    }

    const typeKey = hashed[0]!.typeKey!;
    const geometryHash = hashed[0]!.geometryHash!.trim();
    const confirmedCount = hashed.filter((row) => row.status === 'confirmed').length;
    const mask = hashed.find((row) => row.maskB64?.trim())?.maskB64;
    const color = hashed.find((row) => row.colorHex?.trim())?.colorHex;
    const kind = hashed.find((row) => row.signatureKind)?.signatureKind ?? 'dwg-block';
    ready.push({
      signature,
      signatureKind: kind,
      blockName,
      typeKey,
      geometryHash,
      instanceCount: hashed.length,
      confirmedCount,
      approvalStatus: confirmedCount === hashed.length ? 'confirmed' : confirmedCount === 0 ? 'none' : 'partial',
      detectionIds: hashed.map((row) => row.id),
      legendLinked: hashed.some((row) => Boolean(row.legendKey?.trim())),
      hasGeometryHash: true,
      sharedGeometryBlocks: [],
      groundingNameWarning: GND44.test(blockName),
      ...(mask ? { maskB64: mask } : {}),
      ...(color ? { colorHex: color } : {}),
    });
    const set = hashBlocks.get(geometryHash) ?? new Set<string>();
    set.add(blockName);
    hashBlocks.set(geometryHash, set);
  }

  const withWarnings = ready
    .map((group) => {
      const others = [...(hashBlocks.get(group.geometryHash) ?? [])].filter((name) => name !== group.blockName).sort();
      return { ...group, sharedGeometryBlocks: others };
    })
    .sort((a, b) => b.instanceCount - a.instanceCount || a.blockName.localeCompare(b.blockName, 'he'));

  conflicts.sort((a, b) => b.instanceCount - a.instanceCount || a.blockName.localeCompare(b.blockName, 'he'));
  return { ready: withWarnings, conflicts, skippedUnclassified, skippedNoHash };
}
