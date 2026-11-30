import 'server-only';

import { createHash, randomBytes } from 'node:crypto';
import { getStoragePort } from '@/shared/ports/storage';
import { TAKEOFF_CONTRACT_VERSION, workerJobRequestSchema } from '../domain/contracts';
import { TakeoffError } from '../domain/errors';
import { isUnknownPlannerKey } from '../domain/planner-key';
import { takeoffDeps } from '../server';
import { resolveTakeoffWorkerFileOrigin } from './export-download';
import { resolveTakeoffFileStoreForAnalysis } from './takeoff-persistence';
import { getAdminDb } from '@/shared/db/client';
import type { LibraryScanFileInput, LibraryScanProposal } from './library-import-scan';
import {
  libraryProposedCountFromResult,
  parseLibraryImportProposalList,
} from './library-import-proposals';

export const LIBRARY_IMPORT_PART_BYTES = 4 * 1024 * 1024;

export type LibraryImportJobStatus = 'uploading' | 'queued' | 'running' | 'succeeded' | 'failed';

type StoredPart = { index: number; sha256: string; size: number };

type StoredLibraryFile = {
  fileId: string;
  name: string;
  kind: 'dwg' | 'dxf';
  sizeBytes: number;
  sha256?: string;
  storageKey?: string;
  takeoffFileId?: string;
  analysisId?: string;
  parts?: StoredPart[];
  completed?: boolean;
};

export type LibraryImportJobMeta = {
  organizationId: string;
  jobId: string;
  tokenHash: string;
  token?: string;
  files: StoredLibraryFile[];
  officeId?: string;
  plannerKey?: string;
  userId?: string;
  status?: LibraryImportJobStatus;
  percent?: number;
  message?: string;
  proposedCount?: number;
  error?: string;
  persisted?: boolean;
};

export type LibraryImportJobPublic = {
  jobId: string;
  status: LibraryImportJobStatus;
  percent: number;
  message: string;
  proposedCount: number;
  error?: string;
  files: { fileId: string; name: string; sizeBytes: number; partCount: number; completed: boolean }[];
};

function metaKey(organizationId: string, jobId: string): string {
  return `${organizationId}/takeoff-library-import/${jobId}/meta.json`;
}

function partObjectKey(organizationId: string, jobId: string, fileId: string, index: number): string {
  return `${organizationId}/takeoff-library-import/${jobId}/${fileId}/${index}.bin`;
}

function artifactKey(organizationId: string, jobId: string): string {
  return `${organizationId}/takeoff-library-import/${jobId}/library_import_proposals.json`;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function partCountForSize(sizeBytes: number): number {
  return Math.max(1, Math.ceil(sizeBytes / LIBRARY_IMPORT_PART_BYTES));
}

async function putJson(key: string, value: unknown, replace = false): Promise<void> {
  const storage = getStoragePort();
  if (!storage.configured || !storage.putBytes) throw new TakeoffError('worker_unavailable');
  await storage.putBytes(key, new TextEncoder().encode(JSON.stringify(value)), 'application/json', {
    replace,
  });
}

async function readJson<T>(key: string): Promise<T | null> {
  const storage = getStoragePort();
  if (!storage.configured) return null;
  try {
    const stored = await storage.downloadBytes(key);
    return JSON.parse(new TextDecoder().decode(stored.bytes)) as T;
  } catch {
    return null;
  }
}

async function saveMeta(meta: LibraryImportJobMeta): Promise<void> {
  const stored = { ...meta, token: undefined };
  await putJson(metaKey(meta.organizationId, meta.jobId), stored, true);
}

export async function loadLibraryImportMeta(organizationId: string, jobId: string): Promise<LibraryImportJobMeta | null> {
  return readJson<LibraryImportJobMeta>(metaKey(organizationId, jobId));
}

export function libraryImportTokenMatches(meta: LibraryImportJobMeta, token: string): boolean {
  return Boolean(token) && hashToken(token) === meta.tokenHash;
}

export async function readLibraryImportFileBytes(
  meta: LibraryImportJobMeta,
  fileId: string,
): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  const file = meta.files.find((row) => row.fileId === fileId);
  if (!file) return null;
  if (file.parts && file.parts.length > 0) {
    const storage = getStoragePort();
    if (!storage.configured) return null;
    const ordered = [...file.parts].sort((a, b) => a.index - b.index);
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (const part of ordered) {
      const stored = await storage.downloadBytes(partObjectKey(meta.organizationId, meta.jobId, file.fileId, part.index));
      chunks.push(stored.bytes);
      total += stored.bytes.byteLength;
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes, contentType: 'application/octet-stream' };
  }
  if (file.storageKey) {
    const storage = getStoragePort();
    if (!storage.configured) return null;
    const stored = await storage.downloadBytes(file.storageKey);
    return { bytes: stored.bytes, contentType: 'application/octet-stream' };
  }
  if (file.takeoffFileId && file.analysisId) {
    const store = await resolveTakeoffFileStoreForAnalysis(getAdminDb(), meta.organizationId, file.analysisId);
    const stream = await store.openReadStream({
      organizationId: meta.organizationId,
      fileId: file.takeoffFileId,
      rangeHeader: null,
    });
    const bytes = new Uint8Array(await new Response(stream.body).arrayBuffer());
    return { bytes, contentType: stream.contentType || 'application/octet-stream' };
  }
  return null;
}

export async function storeLibraryImportArtifact(
  organizationId: string,
  jobId: string,
  bytes: Uint8Array,
): Promise<void> {
  const storage = getStoragePort();
  if (!storage.configured || !storage.putBytes) return;
  await storage.putBytes(artifactKey(organizationId, jobId), bytes, 'application/json', { replace: true });
}

function publicJob(meta: LibraryImportJobMeta): LibraryImportJobPublic {
  return {
    jobId: meta.jobId,
    status: meta.status ?? 'uploading',
    percent: meta.percent ?? 0,
    message: meta.message ?? '',
    proposedCount: meta.proposedCount ?? 0,
    error: meta.error,
    files: meta.files.map((file) => ({
      fileId: file.fileId,
      name: file.name,
      sizeBytes: file.sizeBytes,
      partCount: partCountForSize(file.sizeBytes),
      completed: Boolean(file.completed || file.sha256),
    })),
  };
}

function kindFromName(name: string): 'dwg' | 'dxf' | null {
  const lower = name.trim().toLowerCase();
  if (lower.endsWith('.dwg')) return 'dwg';
  if (lower.endsWith('.dxf')) return 'dxf';
  return null;
}

export async function createLibraryImportJob(input: {
  organizationId: string;
  userId?: string;
  officeId?: string;
  plannerKey: string;
  files: readonly { name: string; sizeBytes: number }[];
}): Promise<{ meta: LibraryImportJobMeta; token: string; public: LibraryImportJobPublic }> {
  if (input.files.length === 0) throw new TakeoffError('file_type_unsupported');
  const storage = getStoragePort();
  if (!storage.configured || !storage.putBytes) throw new TakeoffError('worker_unavailable');
  const jobId = takeoffDeps.ids.uuid();
  const token = randomBytes(24).toString('hex');
  const files: StoredLibraryFile[] = input.files.map((file) => {
    const kind = kindFromName(file.name);
    if (!kind) throw new TakeoffError('file_type_unsupported');
    if (file.sizeBytes <= 0 || file.sizeBytes > 250 * 1024 * 1024) throw new TakeoffError('file_too_large');
    return {
      fileId: takeoffDeps.ids.uuid(),
      name: file.name,
      kind,
      sizeBytes: file.sizeBytes,
      parts: [],
      completed: false,
    };
  });
  const meta: LibraryImportJobMeta = {
    organizationId: input.organizationId,
    jobId,
    tokenHash: hashToken(token),
    files,
    officeId: input.officeId,
    plannerKey: input.plannerKey,
    userId: input.userId,
    status: 'uploading',
    percent: 0,
    message: 'ממתין להעלאת הקבצים',
  };
  await saveMeta(meta);
  return { meta, token, public: publicJob(meta) };
}

export async function putLibraryImportPart(input: {
  organizationId: string;
  jobId: string;
  fileId: string;
  partIndex: number;
  bytes: Uint8Array;
  sha256?: string;
}): Promise<{ sha256: string; locked: boolean }> {
  const meta = await loadLibraryImportMeta(input.organizationId, input.jobId);
  if (!meta) throw new TakeoffError('not_found');
  if (meta.status && meta.status !== 'uploading' && meta.status !== 'failed') throw new TakeoffError('revision_conflict');
  const file = meta.files.find((row) => row.fileId === input.fileId);
  if (!file) throw new TakeoffError('not_found');
  const expectedParts = partCountForSize(file.sizeBytes);
  if (!Number.isInteger(input.partIndex) || input.partIndex < 0 || input.partIndex >= expectedParts) {
    throw new TakeoffError('file_too_large');
  }
  if (input.bytes.byteLength === 0 || input.bytes.byteLength > LIBRARY_IMPORT_PART_BYTES) {
    throw new TakeoffError('file_too_large');
  }
  const sha256 = createHash('sha256').update(input.bytes).digest('hex');
  if (input.sha256 && input.sha256 !== sha256) throw new TakeoffError('file_too_large');
  const storage = getStoragePort();
  if (!storage.configured || !storage.putBytes) throw new TakeoffError('worker_unavailable');
  await storage.putBytes(
    partObjectKey(meta.organizationId, meta.jobId, file.fileId, input.partIndex),
    input.bytes,
    'application/octet-stream',
  );
  const parts = [...(file.parts ?? []).filter((part) => part.index !== input.partIndex), {
    index: input.partIndex,
    sha256,
    size: input.bytes.byteLength,
  }];
  file.parts = parts.sort((a, b) => a.index - b.index);
  meta.status = 'uploading';
  await saveMeta(meta);
  return { sha256, locked: true };
}

export async function completeLibraryImportFile(input: {
  organizationId: string;
  jobId: string;
  fileId: string;
  sha256: string;
}): Promise<void> {
  const meta = await loadLibraryImportMeta(input.organizationId, input.jobId);
  if (!meta) throw new TakeoffError('not_found');
  const file = meta.files.find((row) => row.fileId === input.fileId);
  if (!file) throw new TakeoffError('not_found');
  const expected = partCountForSize(file.sizeBytes);
  const parts = [...(file.parts ?? [])].sort((a, b) => a.index - b.index);
  if (parts.length !== expected || parts.some((part, index) => part.index !== index)) {
    throw new TakeoffError('file_too_large');
  }
  const hash = createHash('sha256');
  let total = 0;
  const storage = getStoragePort();
  if (!storage.configured) throw new TakeoffError('worker_unavailable');
  for (const part of parts) {
    const stored = await storage.downloadBytes(partObjectKey(meta.organizationId, meta.jobId, file.fileId, part.index));
    if (stored.size !== part.size) throw new TakeoffError('file_too_large');
    hash.update(stored.bytes);
    total += stored.bytes.byteLength;
  }
  const sha256 = hash.digest('hex');
  if (total !== file.sizeBytes || sha256 !== input.sha256) throw new TakeoffError('job_failed');
  file.sha256 = sha256;
  file.completed = true;
  await saveMeta(meta);
}

function workerRequestFromMeta(meta: LibraryImportJobMeta, token: string) {
  const origin = resolveTakeoffWorkerFileOrigin();
  const ready = meta.files.filter((file) => file.kind === 'dwg' || file.kind === 'dxf');
  return workerJobRequestSchema.parse({
    contractVersion: TAKEOFF_CONTRACT_VERSION,
    jobId: meta.jobId,
    plannerKey: 'library-import',
    files: ready.map((file) => ({
      fileId: file.fileId,
      name: file.name,
      kind: file.kind,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
      downloadUrl: `${origin}/api/takeoff/library-import/worker/${meta.organizationId}/${meta.jobId}/file/${file.fileId}`,
    })),
    options: {
      purpose: 'library_import',
      renderPreview: false,
      dwgRenderPreview: false,
      useAi: false,
    },
    catalog: [],
    symbolLibrary: [],
    callback: {
      progressUrl: `${origin}/api/takeoff/library-import/worker/${meta.organizationId}/${meta.jobId}/progress`,
      resultUrl: `${origin}/api/takeoff/library-import/worker/${meta.organizationId}/${meta.jobId}/result`,
      artifactUrl: `${origin}/api/takeoff/library-import/worker/${meta.organizationId}/${meta.jobId}/artifact`,
      token,
    },
  });
}

async function proposalsFromWorkerState(
  meta: LibraryImportJobMeta,
  result: unknown,
): Promise<LibraryScanProposal[]> {
  if (result && typeof result === 'object') {
    const record = result as { libraryProposals?: unknown; status?: string };
    const fromBody = parseLibraryImportProposalList(record.libraryProposals);
    if (fromBody.length > 0) return fromBody;
    if (record.status === 'failed') throw new TakeoffError('job_failed');
  }
  const artifact = await readJson<unknown>(artifactKey(meta.organizationId, meta.jobId));
  return parseLibraryImportProposalList(artifact);
}

async function persistIfNeeded(meta: LibraryImportJobMeta, result: unknown): Promise<LibraryImportJobMeta> {
  if (meta.persisted) return meta;
  const proposals = await proposalsFromWorkerState(meta, result);
  const expected = libraryProposedCountFromResult(result);
  if (proposals.length === 0 && expected > 0) {
    const status = result && typeof result === 'object' ? String((result as { status?: string }).status ?? '') : '';
    if (status === 'succeeded' || status === 'partial' || status === 'failed') {
      meta.status = 'failed';
      meta.error = 'job_failed';
      meta.message = 'הסריקה הסתיימה בלי הצעות שנשמרו';
      await saveMeta(meta);
    }
    return meta;
  }
  const planner = meta.plannerKey ?? '';
  const skipDb = !planner || planner === 'library-import' || isUnknownPlannerKey(planner);
  if (proposals.length > 0) {
    await storeLibraryImportArtifact(
      meta.organizationId,
      meta.jobId,
      new TextEncoder().encode(JSON.stringify({ proposals })),
    );
  }
  let proposedCount = proposals.length;
  if (!skipDb) {
    const { persistLibraryImportProposals } = await import('./library-import');
    proposedCount = await persistLibraryImportProposals(
      { organizationId: meta.organizationId, userId: meta.userId },
      planner,
      proposals,
      meta.files,
    );
  }
  meta.persisted = true;
  meta.proposedCount = proposedCount;
  meta.status = 'succeeded';
  meta.percent = 100;
  meta.message = `נשמרו ${proposedCount} הצעות`;
  await saveMeta(meta);
  return meta;
}

async function syncLibraryImportFromWorker(meta: LibraryImportJobMeta): Promise<LibraryImportJobMeta> {
  if (!takeoffDeps.worker.getJob) return meta;
  const state = await takeoffDeps.worker.getJob(meta.jobId);
  if (!state) return meta;
  if (state.status === 'running' || state.status === 'queued') {
    meta.status = state.status === 'running' ? 'running' : 'queued';
    await saveMeta(meta);
    return meta;
  }
  if (state.status === 'failed' && !state.result) {
    meta.status = 'failed';
    meta.error = 'job_failed';
    meta.message = 'סריקת הספרייה נכשלה';
    await saveMeta(meta);
    return meta;
  }
  if (state.result) {
    try {
      return await persistIfNeeded(meta, state.result);
    } catch (error) {
      meta.status = 'failed';
      meta.error = error instanceof TakeoffError ? error.takeoffCode : 'job_failed';
      meta.message = error instanceof Error ? error.message : 'סריקת הספרייה נכשלה';
      await saveMeta(meta);
      return meta;
    }
  }
  return meta;
}

export async function startLibraryImportJob(organizationId: string, jobId: string): Promise<LibraryImportJobPublic> {
  const meta = await loadLibraryImportMeta(organizationId, jobId);
  if (!meta) throw new TakeoffError('not_found');
  if (meta.status === 'succeeded') return publicJob(meta);
  if (meta.status === 'queued' || meta.status === 'running') return publicJob(meta);
  if (meta.files.some((file) => !file.completed && !file.sha256 && !file.takeoffFileId)) {
    throw new TakeoffError('job_failed');
  }
  const token = randomBytes(24).toString('hex');
  meta.tokenHash = hashToken(token);
  meta.status = 'queued';
  meta.percent = 5;
  meta.message = 'המשימה נשלחה לסריקה';
  meta.error = undefined;
  meta.persisted = false;
  await saveMeta(meta);
  await takeoffDeps.worker.dispatch(workerRequestFromMeta(meta, token));
  return publicJob(meta);
}

async function recoverUnpersistedLibraryImport(meta: LibraryImportJobMeta): Promise<LibraryImportJobMeta> {
  if (meta.persisted) return meta;
  try {
    const synced = await syncLibraryImportFromWorker(meta);
    if (synced.persisted) return synced;
    meta = synced;
  } catch (error) {
    console.error(
      '[library-import] worker recover failed',
      error instanceof Error ? error.message : error,
    );
  }
  const artifact = await readJson<unknown>(artifactKey(meta.organizationId, meta.jobId));
  const proposals = parseLibraryImportProposalList(artifact);
  if (proposals.length === 0) return meta;
  try {
    return await persistIfNeeded(meta, {
      status: 'succeeded',
      libraryProposals: proposals,
      stats: { library_proposed_count: proposals.length },
    });
  } catch (error) {
    console.error(
      '[library-import] artifact persist recover failed',
      error instanceof Error ? error.message : error,
    );
    return meta;
  }
}

export async function getLibraryImportJobPublic(
  organizationId: string,
  jobId: string,
): Promise<LibraryImportJobPublic> {
  let meta = await loadLibraryImportMeta(organizationId, jobId);
  if (!meta) throw new TakeoffError('not_found');
  if (meta.status === 'queued' || meta.status === 'running') {
    meta = await syncLibraryImportFromWorker(meta);
  } else if (meta.status === 'failed' && !meta.persisted) {
    meta = await recoverUnpersistedLibraryImport(meta);
  }
  return publicJob(meta);
}

export async function applyLibraryImportProgress(
  organizationId: string,
  jobId: string,
  body: Record<string, unknown>,
): Promise<void> {
  const meta = await loadLibraryImportMeta(organizationId, jobId);
  if (!meta) return;
  const percent = Number(body.percent ?? meta.percent ?? 0);
  meta.percent = Number.isFinite(percent) ? Math.max(0, Math.min(99, percent)) : meta.percent;
  meta.message = typeof body.message === 'string' ? body.message : meta.message;
  meta.status = 'running';
  await saveMeta(meta);
}

export async function applyLibraryImportResult(
  organizationId: string,
  jobId: string,
  body: unknown,
): Promise<void> {
  const meta = await loadLibraryImportMeta(organizationId, jobId);
  if (!meta) return;
  try {
    await persistIfNeeded(meta, body);
  } catch (error) {
    const detail = error instanceof Error ? `${error.message} ${error.stack ?? ''}` : String(error);
    console.error('[library-import] persist result failed', detail);
    try {
      await persistIfNeeded(meta, body);
    } catch (retryError) {
      meta.status = 'failed';
      meta.error = 'job_failed';
      meta.message = 'שמירת הצעות הספרייה נכשלה';
      await saveMeta(meta);
      throw retryError;
    }
  }
}

export async function startLibraryImportFromBuffers(
  organizationId: string,
  plannerKey: string,
  files: readonly LibraryScanFileInput[],
  options?: { officeId?: string; userId?: string },
): Promise<LibraryImportJobPublic> {
  const created = await createLibraryImportJob({
    organizationId,
    userId: options?.userId,
    officeId: options?.officeId,
    plannerKey,
    files: files.map((file) => ({ name: file.name, sizeBytes: file.bytes.byteLength })),
  });
  for (const [index, file] of files.entries()) {
    const stored = created.meta.files[index];
    if (!stored) continue;
    const partTotal = partCountForSize(file.bytes.byteLength);
    for (let partIndex = 0; partIndex < partTotal; partIndex += 1) {
      const slice = file.bytes.subarray(
        partIndex * LIBRARY_IMPORT_PART_BYTES,
        Math.min(file.bytes.byteLength, (partIndex + 1) * LIBRARY_IMPORT_PART_BYTES),
      );
      await putLibraryImportPart({
        organizationId,
        jobId: created.meta.jobId,
        fileId: stored.fileId,
        partIndex,
        bytes: new Uint8Array(slice),
      });
    }
    const sha256 = createHash('sha256').update(file.bytes).digest('hex');
    await completeLibraryImportFile({
      organizationId,
      jobId: created.meta.jobId,
      fileId: stored.fileId,
      sha256,
    });
  }
  return startLibraryImportJob(organizationId, created.meta.jobId);
}

async function proposalsFromWorkerStateLegacy(
  meta: LibraryImportJobMeta,
  result: unknown,
): Promise<LibraryScanProposal[]> {
  return proposalsFromWorkerState(meta, result);
}

/** Used when tests inject a scan override or when callers still wait in-process. */
export async function scanLibraryProposalsViaWorker(
  organizationId: string,
  files: readonly LibraryScanFileInput[],
): Promise<LibraryScanProposal[]> {
  if (files.length === 0) return [];
  const started = await startLibraryImportFromBuffers(organizationId, 'library-import', files);
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const state = await getLibraryImportJobPublic(organizationId, started.jobId);
    if (state.status === 'succeeded') {
      const meta = await loadLibraryImportMeta(organizationId, started.jobId);
      return proposalsFromWorkerStateLegacy(meta ?? { organizationId, jobId: started.jobId, tokenHash: '', files: [] }, null);
    }
    if (state.status === 'failed') throw new TakeoffError('job_failed');
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new TakeoffError('job_failed');
}

export async function scanLibraryProposalsFromTakeoffFiles(
  organizationId: string,
  files: readonly {
    fileId: string;
    name: string;
    kind: 'dwg' | 'dxf';
    sizeBytes: number;
    sha256?: string | null;
    analysisId: string;
  }[],
): Promise<LibraryScanProposal[]> {
  if (files.length === 0) return [];
  const jobId = takeoffDeps.ids.uuid();
  const token = randomBytes(24).toString('hex');
  const storedFiles: StoredLibraryFile[] = files.map((file) => ({
    fileId: file.fileId,
    name: file.name,
    kind: file.kind,
    sizeBytes: file.sizeBytes,
    sha256: file.sha256 ?? undefined,
    takeoffFileId: file.fileId,
    analysisId: file.analysisId,
    completed: true,
  }));
  const meta: LibraryImportJobMeta = {
    organizationId,
    jobId,
    tokenHash: hashToken(token),
    files: storedFiles,
    plannerKey: 'library-import',
    status: 'queued',
  };
  await saveMeta(meta);
  await takeoffDeps.worker.dispatch(workerRequestFromMeta(meta, token));
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const latest = await loadLibraryImportMeta(organizationId, jobId);
    if (!latest) throw new TakeoffError('job_failed');
    const synced = await syncLibraryImportFromWorker(latest);
    if (synced.status === 'succeeded') return proposalsFromWorkerState(synced, null);
    if (synced.status === 'failed') throw new TakeoffError('job_failed');
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  throw new TakeoffError('job_failed');
}
