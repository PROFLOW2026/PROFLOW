import type { LibraryScanProposal } from './library-import-scan';

export function parseLibraryImportProposal(row: Record<string, unknown>): LibraryScanProposal | null {
  const geometryHash = String(row.geometry_hash ?? row.geometryHash ?? '').trim();
  const signature = String(row.signature ?? '').trim();
  if (!geometryHash || geometryHash.length < 8 || !signature) return null;
  const attrTags = Array.isArray(row.attr_tags)
    ? row.attr_tags.map(String)
    : Array.isArray(row.attrTags)
      ? row.attrTags.map(String)
      : [];
  const blockName = String(row.block_name ?? row.blockName ?? '');
  return {
    fileId: String(row.file_id ?? row.fileId ?? ''),
    blockName,
    signature,
    signatureKind: 'dwg-block',
    geometryHash,
    label: String(row.label ?? blockName ?? signature).trim(),
    attrTags,
  };
}

export function parseLibraryImportProposalList(value: unknown): LibraryScanProposal[] {
  const rows = Array.isArray(value)
    ? value
    : value && typeof value === 'object' && Array.isArray((value as { proposals?: unknown }).proposals)
      ? (value as { proposals: unknown[] }).proposals
      : [];
  return rows.flatMap((row) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) return [];
    const parsed = parseLibraryImportProposal(row as Record<string, unknown>);
    return parsed ? [parsed] : [];
  });
}

export function libraryProposedCountFromResult(result: unknown): number {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return 0;
  const stats = (result as { stats?: Record<string, unknown> }).stats;
  const raw = stats?.library_proposed_count ?? stats?.libraryProposedCount;
  const n = typeof raw === 'number' ? raw : Number(raw ?? 0);
  return Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0;
}
