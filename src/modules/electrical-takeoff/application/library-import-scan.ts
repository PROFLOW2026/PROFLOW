import 'server-only';

export type LibraryScanFileInput = {
  readonly fileId: string;
  readonly name: string;
  readonly kind: 'dwg' | 'dxf';
  readonly bytes: Buffer;
};

export type LibraryScanProposal = {
  readonly fileId: string;
  readonly blockName: string;
  readonly signature: string;
  readonly signatureKind: 'dwg-block';
  readonly geometryHash: string;
  readonly label: string;
  readonly attrTags: string[];
};

export type LibraryScanFn = (files: readonly LibraryScanFileInput[]) => Promise<LibraryScanProposal[]>;

let scanOverride: LibraryScanFn | null = null;

export function setLibraryScanFnForTests(fn: LibraryScanFn | null): void {
  scanOverride = fn;
}

export async function scanLibraryProposalsFromFiles(
  files: readonly LibraryScanFileInput[],
  organizationId?: string,
): Promise<LibraryScanProposal[]> {
  if (scanOverride) return scanOverride(files);
  if (files.length === 0) return [];
  if (!organizationId) {
    const { TakeoffError } = await import('../domain/errors');
    throw new TakeoffError('worker_unavailable');
  }
  const { scanLibraryProposalsViaWorker } = await import('./library-import-job');
  return scanLibraryProposalsViaWorker(organizationId, files);
}
