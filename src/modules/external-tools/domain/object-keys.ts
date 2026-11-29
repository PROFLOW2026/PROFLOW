/** Tenant-prefixed ephemeral keys. Same shape as takeoff-ephemeral on StoragePort. */

export const EXTERNAL_TOOLS_ENTITY = 'external-tools-ephemeral';

export function partObjectKey(
  organizationId: string,
  sessionId: string,
  logicalId: string,
  partIndex: number,
): string {
  return `${organizationId}/${EXTERNAL_TOOLS_ENTITY}/${sessionId}/${logicalId}/${partIndex}.bin`;
}

export function resultObjectKey(organizationId: string, sessionId: string): string {
  return `${organizationId}/${EXTERNAL_TOOLS_ENTITY}/${sessionId}/result.json`;
}

export function artifactObjectKey(organizationId: string, sessionId: string, artifactName: string): string {
  const safe = artifactName.replaceAll(/[/\\?#]/g, '_').slice(0, 180) || 'artifact.bin';
  return `${organizationId}/${EXTERNAL_TOOLS_ENTITY}/${sessionId}/artifacts/${safe}`;
}
