/** Geometry identity vs actual office-library use on an approval snapshot. */

export type LibraryUseDetection = {
  readonly id?: string | null;
  readonly classifiedBy?: string | null;
  readonly identitySource?: string | null;
  readonly libraryEntryId?: string | null;
  readonly geometryHash?: string | null;
  readonly signature?: string | null;
};

export type LibrarySnapshotRow = {
  readonly id: string;
  readonly geometryHash?: string | null;
  readonly template?: unknown;
  readonly signature?: string | null;
};

function libraryGeometryHashFromRow(row: {
  readonly geometryHash?: string | null;
  readonly template?: unknown;
}): string {
  const direct = row.geometryHash?.trim() ?? '';
  if (direct.length >= 8) return direct;
  const template = row.template as { geometryHash?: unknown } | null | undefined;
  const nested = typeof template?.geometryHash === 'string' ? template.geometryHash.trim() : '';
  return nested.length >= 8 ? nested : '';
}

/** True only when the detection used an office-library row, not merely a geometryHash. */
export function detectionUsedOfficeLibrary(detection: LibraryUseDetection): boolean {
  return (
    detection.classifiedBy === 'library' ||
    detection.identitySource === 'library' ||
    Boolean(detection.libraryEntryId?.trim())
  );
}

export function librarySnapshotRowMatchesDetection(
  libraryRow: LibrarySnapshotRow,
  detection: LibraryUseDetection,
): boolean {
  const entryId = detection.libraryEntryId?.trim() ?? '';
  if (entryId) return libraryRow.id === entryId;
  const detectionHash = detection.geometryHash?.trim() ?? '';
  const libraryHash = libraryGeometryHashFromRow(libraryRow);
  if (detectionHash.length >= 8 && libraryHash && detectionHash === libraryHash) return true;
  const signature = detection.signature?.trim() ?? '';
  if (signature && libraryRow.signature && signature === libraryRow.signature) return true;
  return false;
}

export function usedLibrarySnapshot<T extends LibrarySnapshotRow>(
  libraryRows: readonly T[],
  detections: readonly LibraryUseDetection[],
): T[] {
  const used = detections.filter(detectionUsedOfficeLibrary);
  if (used.length === 0) return [];
  return libraryRows.filter((row) => used.some((detection) => librarySnapshotRowMatchesDetection(row, detection)));
}

export function stampLibraryEntryIds<D extends LibraryUseDetection>(
  detections: readonly D[],
  libraryRows: readonly LibrarySnapshotRow[],
): D[] {
  return detections.map((detection) => {
    if (!detectionUsedOfficeLibrary(detection)) return detection;
    if (detection.libraryEntryId?.trim()) return detection;
    const match = libraryRows.find((row) => librarySnapshotRowMatchesDetection(row, detection));
    return match ? ({ ...detection, libraryEntryId: match.id } as D) : detection;
  });
}
