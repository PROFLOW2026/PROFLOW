import type { CompletenessLayerStatus } from './contracts';

export type ConversionIntegrity = 'ok' | 'lossy' | 'unknown';

/**
 * Conversion measurement inside the six completeness layers.
 * A missing count is not a measured zero and never promotes `unknown` to `ok`.
 * Native DXF may be `ok` with no count, because there is no DWG conversion to measure.
 * A DWG plan stays `unknown` until the worker reports integrity `ok` and drop count 0.
 */
export function normalizeConversionIntegrity(
  value: ConversionIntegrity | null | undefined,
): ConversionIntegrity {
  if (value === 'ok' || value === 'lossy' || value === 'unknown') return value;
  return 'unknown';
}

type DropCountRead =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid' }
  | { readonly kind: 'count'; readonly value: number };

export function readConversionDropCount(value: unknown): DropCountRead {
  if (value === undefined || value === null) return { kind: 'absent' };
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) return { kind: 'invalid' };
  return { kind: 'count', value };
}

/** Stored count. Absent and invalid both become null — never a fabricated zero. */
export function normalizeConversionDropCount(value: unknown): number | null {
  const read = readConversionDropCount(value);
  return read.kind === 'count' ? read.value : null;
}

export function conversionDropCountFromStats(stats: Record<string, unknown> | undefined): number | null {
  return normalizeConversionDropCount(stats?.conversionDropCount);
}

/**
 * Green only when integrity is `ok` and the count is either absent (explicit worker `ok`,
 * such as native DXF) or a measured 0. `unknown` stays unknown even if the count is 0.
 * `lossy` stays blocked. A positive count blocks even if the flag says `ok`.
 */
export function conversionLayerStatus(
  integrity: ConversionIntegrity | null | undefined,
  dropCount?: unknown,
): CompletenessLayerStatus {
  const normalized = normalizeConversionIntegrity(integrity);
  const count = readConversionDropCount(dropCount);
  if (normalized === 'lossy') return 'blocked';
  if (count.kind === 'invalid') return 'unknown';
  if (count.kind === 'count' && count.value > 0) return 'blocked';
  if (normalized !== 'ok') return 'unknown';
  return 'green';
}

export type ConversionReviewScope = 'none' | 'plan_produce_blocked';

/**
 * Unknown or lossy conversion blocks produce of the whole plan.
 * The obligation is that one plan limitation, not a pass over every library row.
 */
export function conversionReviewScope(
  integrity: ConversionIntegrity | null | undefined,
  dropCount?: unknown,
): ConversionReviewScope {
  return conversionLayerStatus(integrity, dropCount) === 'green' ? 'none' : 'plan_produce_blocked';
}

/** A verified library row is not retired because this drawing's conversion was not measured. */
export function conversionRequiresLibraryReteach(): boolean {
  return false;
}
