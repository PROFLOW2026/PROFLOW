import type { TakeoffReviewReason, WorkerDetection } from './contracts';

const EXCLUSIONS: ReadonlySet<TakeoffReviewReason> = new Set([
  'legend_zone',
  'drawing_noise',
  'user_excluded',
]);

export function workerDetectionKey(d: Pick<WorkerDetection, 'id' | 'fileId'>): string {
  return d.fileId ? `${d.fileId}::${d.id}` : d.id;
}

function sortedUnique(values: readonly string[]): string[] {
  return [...new Set(values)].sort((a, b) => a.localeCompare(b, 'en'));
}

/** Deterministic union of merge copies. Never first-write or last-write. */
export function mergeWorkerDetectionCopies(a: WorkerDetection, b: WorkerDetection): WorkerDetection {
  const left = a.id.localeCompare(b.id, 'en') <= 0 && a.fileId.localeCompare(b.fileId, 'en') <= 0 ? a : b;
  const right = left === a ? b : a;
  const reasons = sortedUnique([...left.reasons, ...right.reasons]) as TakeoffReviewReason[];
  const typeKeys = [left.typeKey, right.typeKey].filter((key): key is string => Boolean(key));
  const uniqueTypes = [...new Set(typeKeys)];
  const leftTwin = Boolean(left.twinId);
  const rightTwin = Boolean(right.twinId);
  const leftPdfOnly = left.reasons.includes('pdf_only');
  const rightPdfOnly = right.reasons.includes('pdf_only');
  if (uniqueTypes.length > 1 && !reasons.includes('pdf_dwg_mismatch')) {
    reasons.push('pdf_dwg_mismatch');
  }
  if ((leftPdfOnly !== rightPdfOnly || (leftTwin !== rightTwin && (leftPdfOnly || rightPdfOnly))) && !reasons.includes('pdf_dwg_mismatch')) {
    reasons.push('pdf_dwg_mismatch');
  }
  const excluded = reasons.some((reason) => EXCLUSIONS.has(reason));
  const pdfOnlyKept = (leftPdfOnly || rightPdfOnly) && !leftTwin && !rightTwin && !excluded;
  const nextReasons = pdfOnlyKept
    ? reasons
    : (reasons.filter((reason) => reason !== 'pdf_only') as TakeoffReviewReason[]);
  return {
    ...left,
    twinId: left.twinId ?? right.twinId,
    candidateSheetKeys: sortedUnique([...(left.candidateSheetKeys ?? []), ...(right.candidateSheetKeys ?? [])]),
    legendRowIds: sortedUnique([...(left.legendRowIds ?? []), ...(right.legendRowIds ?? [])]),
    reasons: nextReasons,
    typeKey: uniqueTypes.length === 1 ? uniqueTypes[0]! : left.typeKey,
  };
}

export function unifyWorkerDetections(rows: readonly WorkerDetection[]): WorkerDetection[] {
  const byKey = new Map<string, WorkerDetection>();
  const order: string[] = [];
  for (const row of rows) {
    const key = workerDetectionKey(row);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, row);
      order.push(key);
      continue;
    }
    byKey.set(key, mergeWorkerDetectionCopies(prev, row));
  }
  return order.map((key) => byKey.get(key)!);
}
