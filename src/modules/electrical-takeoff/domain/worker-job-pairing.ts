import type { WorkerJobRequest } from './contracts';

export type TakeoffFileForPairing = {
  id: string;
  name: string;
  kind: 'pdf' | 'dwg' | 'dxf';
};

const LEGEND_FILE_HINT = /מקרא|legend|מפתח/i;

/** Plan PDFs used for quantities — excludes legend/mkey PDFs (name heuristic; no DB role yet). */
export function isLegendPdfFile(file: Pick<TakeoffFileForPairing, 'kind' | 'name'>): boolean {
  return file.kind === 'pdf' && LEGEND_FILE_HINT.test(file.name);
}

export function isDwgLikeFile(file: Pick<TakeoffFileForPairing, 'kind'>): boolean {
  return file.kind === 'dwg' || file.kind === 'dxf';
}

export type WorkerFilePairing = WorkerJobRequest['pairing'][number];

function pairKey(p: WorkerFilePairing): string {
  return `${p.pdfFileId}:${p.dwgFileId}`;
}

export function dedupeWorkerPairings(pairs: readonly WorkerFilePairing[]): WorkerFilePairing[] {
  const seen = new Set<string>();
  const out: WorkerFilePairing[] = [];
  for (const p of pairs) {
    const k = pairKey(p);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(p);
  }
  return out;
}

/**
 * Automatic PDF↔DWG pairing is disabled. DWG, PDF and DXF are analysed as themselves.
 * Keep the helper so older tests/callers compile; it must stay empty.
 */
export function deriveAutomaticWorkerPairing(_files: readonly TakeoffFileForPairing[]): WorkerFilePairing[] {
  return [];
}

/**
 * Merge runs only for pairs the user chose in the wizard. File names and job
 * composition are not a match.
 */
export function resolveWorkerPairing(
  _files: readonly TakeoffFileForPairing[],
  explicit?: readonly WorkerFilePairing[],
): WorkerFilePairing[] {
  if (!explicit?.length) return [];
  return dedupeWorkerPairings(explicit);
}