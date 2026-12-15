import type { CatalogType, RevisionBoqDiffRow } from '../domain/contracts';

export function formatRevisionQuantity(value: number | null, length: boolean): string {
  if (value == null) return '—';
  if (length) {
    return value.toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  if (Number.isInteger(value)) return String(value);
  return value.toLocaleString('he-IL', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function revisionRowLabel(
  row: RevisionBoqDiffRow,
  catalog: readonly CatalogType[],
): { primary: string; floor: string | null } {
  const typeName = row.typeKey ? catalog.find((c) => c.key === row.typeKey)?.nameHe ?? row.typeKey : null;
  return {
    primary: typeName ?? row.itemKey,
    floor: row.floorLabel ?? null,
  };
}

export function revisionRowIsLength(row: RevisionBoqDiffRow): boolean {
  return row.kind === 'length_changed' || row.previousLengthMeters != null || row.nextLengthMeters != null;
}

export function revisionRowIsArea(row: RevisionBoqDiffRow): boolean {
  return row.kind === 'area_changed' || row.previousAreaM2 != null || row.nextAreaM2 != null;
}