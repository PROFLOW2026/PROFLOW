import { isAnalysisDrawingName } from './local-files';

export type TakeoffHostRow = {
  readonly logicalId: string;
  readonly name: string;
};

export type ResolveTakeoffHostResult =
  | { readonly kind: 'host'; readonly hostId: string }
  | { readonly kind: 'needs_pick' }
  | { readonly kind: 'none' };

/** Viewer-open host wins. A single analysis file wins. Folder/ZIP never guesses firstHostId. */
export function resolveExternalTakeoffHost(input: {
  readonly source: readonly TakeoffHostRow[];
  readonly currentHostId: string | null;
}): ResolveTakeoffHostResult {
  const drawings = input.source.filter((row) => isAnalysisDrawingName(row.name));
  if (
    input.currentHostId &&
    drawings.some((row) => row.logicalId === input.currentHostId)
  ) {
    return { kind: 'host', hostId: input.currentHostId };
  }
  if (drawings.length === 1) {
    const only = drawings[0];
    if (!only) return { kind: 'none' };
    return { kind: 'host', hostId: only.logicalId };
  }
  if (drawings.length === 0) return { kind: 'none' };
  return { kind: 'needs_pick' };
}

export function analysisDrawingsOf(source: readonly TakeoffHostRow[]): TakeoffHostRow[] {
  return source.filter((row) => isAnalysisDrawingName(row.name));
}
