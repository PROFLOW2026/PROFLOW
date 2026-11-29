import 'server-only';

import { getStoragePort } from '@/shared/ports/storage';
import { takeoffNotFound } from '../domain/errors';
import { findArtifactByJobAndName } from '../data/takeoff.repository';
import { externalProviderFileStore } from '@/modules/evidence/server';
import type { DbExecutor } from '@/shared/db/types';

/** Storage keys cannot keep '#': Supabase treats it as a URL fragment and collapses names. */
export function takeoffArtifactStorageName(artifactName: string): string {
  return artifactName.replaceAll(/[/\\?#]/g, '_');
}

function storageObjectKey(organizationId: string, jobId: string, artifactName: string): string {
  return `${organizationId}/takeoff-artifacts/${jobId}/${takeoffArtifactStorageName(artifactName)}`;
}

export async function putTakeoffArtifactBytes(input: {
  organizationId: string;
  jobId: string;
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}): Promise<void> {
  const storage = getStoragePort();
  if (!storage.configured) {
    throw new Error('takeoff_artifact_storage_unavailable');
  }
  const key = storageObjectKey(input.organizationId, input.jobId, input.name);
  const contentType = input.mimeType || 'application/octet-stream';
  const upload = await storage.createUploadUrl(key, contentType);
  const headers: Record<string, string> = {
    'Content-Type': contentType,
    'x-upsert': 'true',
  };
  if (upload.token) headers.Authorization = `Bearer ${upload.token}`;
  const response = await fetch(upload.url, {
    method: 'PUT',
    headers,
    body: Buffer.from(input.bytes),
  });
  if (!response.ok) {
    throw new Error(`takeoff_artifact_upload_failed:${response.status}`);
  }
}

export async function openTakeoffArtifactReadStream(input: {
  organizationId: string;
  jobId: string;
  artifactName: string;
}): Promise<{ body: ReadableStream<Uint8Array>; contentType: string; contentLength: number } | null> {
  const storage = getStoragePort();
  if (!storage.configured) return null;
  const key = storageObjectKey(input.organizationId, input.jobId, input.artifactName);
  const stored = await storage.downloadBytes(key).catch(() => null);
  if (!stored) return null;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(stored.bytes);
      controller.close();
    },
  });
  return {
    body,
    contentType: stored.contentType || 'application/octet-stream',
    contentLength: stored.size,
  };
}

/** Prefer Supabase artifact bytes; fall back to legacy org-cloud evidence on the artifact row. */
export async function streamTakeoffArtifact(
  db: DbExecutor,
  organizationId: string,
  jobId: string,
  artifactName: string,
  mimeType: string | null,
): Promise<{ body: ReadableStream<Uint8Array>; contentType: string }> {
  const fromSupabase = await openTakeoffArtifactReadStream({ organizationId, jobId, artifactName });
  if (fromSupabase) {
    return { body: fromSupabase.body, contentType: mimeType ?? fromSupabase.contentType };
  }

  const artifact = await findArtifactByJobAndName(db, organizationId, jobId, artifactName);
  if (artifact?.evidenceId) {
    const opened = await externalProviderFileStore.open({
      organizationId,
      documentId: artifact.evidenceId,
      rangeHeader: null,
    });
    return { body: opened.stream, contentType: mimeType ?? opened.mimeType };
  }

  throw takeoffNotFound();
}