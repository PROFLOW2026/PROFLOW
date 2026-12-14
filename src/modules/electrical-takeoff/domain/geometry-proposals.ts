/**
 * Suggestions from geometry. They never set a type and never change a quantity.
 * An exact library hit (same block name and same hash) is left to the existing matcher.
 */

export type GeometryLibraryRow = {
  readonly signature: string;
  readonly geometryHash?: string | null;
  readonly typeKey: string;
  readonly label?: string | null;
  readonly verificationStatus?: string | null;
};

export type GeometryCandidate = {
  readonly signature: string;
  readonly typeKey: string;
  readonly label: string | null;
  readonly score?: number;
};

export type GeometryProposalKind = 'same_geometry' | 'similar' | 'conflict';

export type GeometryProposal = {
  readonly signature: string;
  readonly geometryHash: string;
  readonly blockName: string;
  readonly occurrences: number;
  readonly kind: GeometryProposalKind;
  readonly candidates: readonly GeometryCandidate[];
};

export type ClassificationSource =
  | 'legend'
  | 'library'
  | 'alias'
  | 'same_geometry'
  | 'similar'
  | 'conflict'
  | 'new';

type ProposalDetection = {
  readonly signature?: string | null;
  readonly rawClass?: string | null;
  readonly geometryHash?: string | null;
  readonly classifiedBy?: string | null;
  readonly typeKey?: string | null;
  readonly reasons?: readonly string[];
  readonly legendHoldReason?: string | null;
  readonly geometryCandidates?: readonly { signature: string; typeKey: string; score?: number }[];
};

const SKIPPED = new Set(['legend_zone', 'drawing_noise', 'user_excluded']);

function hashOf(value: string | null | undefined): string {
  const hash = value?.trim() ?? '';
  return hash.length >= 8 ? hash : '';
}

function verifiedLibrary(rows: readonly GeometryLibraryRow[]): GeometryLibraryRow[] {
  return rows.filter((row) => {
    if (row.verificationStatus && row.verificationStatus !== 'verified') return false;
    if (!row.typeKey.trim() || row.typeKey === 'unknown.unclassified') return false;
    return hashOf(row.geometryHash).length >= 8;
  });
}

function blockNameOf(detection: ProposalDetection): string {
  const raw = detection.rawClass?.trim() || detection.signature?.trim() || '';
  return raw.replace(/^block:/i, '');
}

function skipped(detection: ProposalDetection): boolean {
  return (detection.reasons ?? []).some((reason) => SKIPPED.has(reason));
}

export function buildGeometryProposals(
  detections: readonly ProposalDetection[],
  library: readonly GeometryLibraryRow[],
): GeometryProposal[] {
  const rows = verifiedLibrary(library);
  const byHash = new Map<string, GeometryLibraryRow[]>();
  const librarySignatures = new Set(rows.map((row) => row.signature.toLowerCase()));
  for (const row of rows) {
    const hash = hashOf(row.geometryHash);
    const list = byHash.get(hash) ?? [];
    list.push(row);
    byHash.set(hash, list);
  }

  const groups = new Map<string, ProposalDetection[]>();
  for (const detection of detections) {
    if (skipped(detection)) continue;
    const signature = detection.signature?.trim() ?? '';
    const hash = hashOf(detection.geometryHash);
    if (!signature || !hash) continue;
    if (detection.classifiedBy === 'library' || detection.classifiedBy === 'legend_text') continue;
    if (detection.typeKey) continue;
    const key = `${signature}\n${hash}`;
    const list = groups.get(key) ?? [];
    list.push(detection);
    groups.set(key, list);
  }

  const proposals: GeometryProposal[] = [];
  for (const [key, members] of groups) {
    const [signature, geometryHash] = key.split('\n');
    if (!signature || !geometryHash) continue;
    if (librarySignatures.has(signature.toLowerCase())) continue;
    const legendConflict = members.some(
      (member) =>
        member.legendHoldReason === 'conflict' ||
        (member.reasons ?? []).some((reason) =>
          reason === 'library_legend_direct_conflict' ||
          reason === 'geometry_same_conflict' ||
          reason === 'geometry_similar_conflict',
        ),
    );
    const same = byHash.get(geometryHash) ?? [];
    const sample = members[0];
    if (!sample) continue;
    if (same.length > 0) {
      const fromMembers = members.flatMap((member) => member.geometryCandidates ?? []).map((candidate) => ({
        signature: candidate.signature,
        typeKey: candidate.typeKey,
        label: null,
        ...(candidate.score != null ? { score: candidate.score } : {}),
      }));
      const candidates = uniqueCandidates([
        ...same.map((row) => ({
          signature: row.signature,
          typeKey: row.typeKey,
          label: row.label?.trim() || null,
        })),
        ...fromMembers,
      ]);
      const types = new Set(candidates.map((candidate) => candidate.typeKey));
      proposals.push({
        signature,
        geometryHash,
        blockName: blockNameOf(sample),
        occurrences: members.length,
        kind: types.size === 1 && !legendConflict ? 'same_geometry' : 'conflict',
        candidates,
      });
      continue;
    }
    const similar = uniqueCandidates(
      members.flatMap((member) => member.geometryCandidates ?? []).map((candidate) => ({
        signature: candidate.signature,
        typeKey: candidate.typeKey,
        label: null,
        ...(candidate.score != null ? { score: candidate.score } : {}),
      })),
    );
    if (similar.length === 0) continue;
    const types = new Set(similar.map((candidate) => candidate.typeKey));
    proposals.push({
      signature,
      geometryHash,
      blockName: blockNameOf(sample),
      occurrences: members.length,
      kind: types.size === 1 && !legendConflict ? 'similar' : 'conflict',
      candidates: similar,
    });
  }
  return proposals.sort((a, b) => b.occurrences - a.occurrences || a.blockName.localeCompare(b.blockName, 'en'));
}

function uniqueCandidates(candidates: readonly GeometryCandidate[]): GeometryCandidate[] {
  const seen = new Set<string>();
  const out: GeometryCandidate[] = [];
  for (const candidate of candidates) {
    const key = `${candidate.signature}\n${candidate.typeKey}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(candidate);
  }
  return out;
}

export function classificationSource(
  detection: ProposalDetection,
  library: readonly GeometryLibraryRow[],
  proposal: GeometryProposal | undefined,
): ClassificationSource {
  const signatures = new Set(verifiedLibrary(library).map((row) => row.signature.toLowerCase()));
  if (detection.classifiedBy === 'legend_text' && detection.typeKey) return 'legend';
  if (detection.classifiedBy === 'library' && detection.typeKey) {
    const signature = detection.signature?.trim().toLowerCase() ?? '';
    return signature && signatures.has(signature) ? 'library' : 'alias';
  }
  if (proposal?.kind === 'conflict') return 'conflict';
  if (proposal?.kind === 'same_geometry') return 'same_geometry';
  if (proposal?.kind === 'similar') return 'similar';
  return 'new';
}

export function proposalForDetection(
  detection: ProposalDetection,
  proposals: readonly GeometryProposal[],
): GeometryProposal | undefined {
  const signature = detection.signature?.trim() ?? '';
  const hash = hashOf(detection.geometryHash);
  return proposals.find((proposal) => proposal.signature === signature && proposal.geometryHash === hash);
}
