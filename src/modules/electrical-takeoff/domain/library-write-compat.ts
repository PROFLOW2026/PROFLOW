/**
 * Dual-unique window (0218): the legacy unique
 * (organization_id, planner_key, signature_kind, signature) remains enforced
 * until 0219 is applied AND deployed app+worker no longer upsert on that key.
 *
 * New code may store extra identity columns on the SAME row. It must not insert
 * a second active row that would collide on the legacy key.
 */
export const LEGACY_LIBRARY_UNIQUE_ACTIVE = true;

export type LegacyLibraryKey = {
  readonly organizationId: string;
  readonly plannerKey: string;
  readonly signatureKind: string;
  readonly signature: string;
};

export function legacyLibraryKey(input: LegacyLibraryKey): string {
  return `${input.organizationId}\0${input.plannerKey}\0${input.signatureKind}\0${input.signature}`;
}

export function canInsertAdditionalActiveRowOnLegacyKey(input: {
  readonly existingActiveCount: number;
}): boolean {
  if (!LEGACY_LIBRARY_UNIQUE_ACTIVE) return true;
  return input.existingActiveCount === 0;
}
