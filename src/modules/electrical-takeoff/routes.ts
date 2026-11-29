import 'server-only';

import { requireExternalContext } from '@/modules/contractor-access';
import { EXTERNAL_CAPABILITIES, externalGrantCovers } from '@/shared/external';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { importOfficeLibraryBytesAuthorized } from './application/library-import';
import { TakeoffError } from './domain/errors';
import { fileRouteError, readRequestBytes } from '@/modules/evidence/http';
import { requireSession, runInOrgContext } from '@/shared/auth/session';
import { getAdminDb } from '@/shared/db';
import { TAKEOFF_CHUNK_BYTES, TAKEOFF_MAX_FILE_BYTES, findArtifact, findFile } from './data/takeoff.repository';
import { handleTakeoffChunk, TAKEOFF_UPLOAD_HEADERS } from './application/chunk-upload';
import { resolveTakeoffFileStoreForAnalysis } from './application/takeoff-persistence';
import {
  applyWorkerArtifact,
  applyWorkerProgress,
  applyWorkerResult,
  authorizeWorkerJob,
  inspectWorkerCallbackAuth,
  withTakeoffWorkerCallbackTx,
  type WorkerCallbackDenyReason,
} from './application/worker-callbacks';
import { isWorkerIngestError } from './domain/worker-ingest-error';
import { buildExportBytes, takeoffExportDownloadHeaders } from './application/export-download';
import type { ExportKind } from './domain/contracts';
import { assertAnalysisAccess, externalActorFrom, internalActorFrom, takeoffOrgScope } from './application/access';
import { openArchitecturalBackground, openWorkerXref } from './application/takeoff-architectural-background';
import { resolveWorkerXrefAccess } from './application/takeoff-worker-xref-access';
import type { OrgContext } from '@/shared/auth/context';
import type { DbExecutor } from '@/shared/db/types';

let takeoffRouteAdminDbOverride: DbExecutor | null = null;

/** Vitest-only: wire worker callback routes to the PGlite executor. */
export function setTakeoffRouteAdminDbForTests(db: DbExecutor | null): void {
  takeoffRouteAdminDbOverride = db;
}

function takeoffAdminDb(): DbExecutor {
  return takeoffRouteAdminDbOverride ?? getAdminDb();
}

export async function handleInternalTakeoffUpload(request: Request, fileId: string): Promise<Response> {
  try {
    const session = await requireSession();
    if (!session.activeOrganizationId) return new Response(null, { status: 403 });
    const offset = Number(request.headers.get(TAKEOFF_UPLOAD_HEADERS.offset));
    const total = Number(request.headers.get(TAKEOFF_UPLOAD_HEADERS.total));
    const sessionRaw = request.headers.get(TAKEOFF_UPLOAD_HEADERS.session);
    const bytes = await readRequestBytes(request, TAKEOFF_CHUNK_BYTES);
    const result = await runInOrgContext(session.user.id, session.activeOrganizationId, async (context) => {
      const file = await findFile(context.db, context.organizationId, fileId);
      if (!file) throw new Error('not_found');
      await assertAnalysisAccess(internalActorFrom(context), file.analysisId, 'manage');
      const store = await resolveTakeoffFileStoreForAnalysis(context.db, context.organizationId, file.analysisId);
      return handleTakeoffChunk({
        db: context.db,
        store,
        organizationId: context.organizationId,
        projectId: file.projectId,
        fileId,
        kind: file.kind as 'pdf' | 'dwg' | 'dxf',
        offset,
        totalBytes: total,
        sessionRaw,
        bytes: new Uint8Array(bytes),
      });
    });
    return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return fileRouteError(error);
  }
}

export async function handleExternalTakeoffUpload(request: Request, fileId: string): Promise<Response> {
  try {
    const external = await requireExternalContext();
    const offset = Number(request.headers.get(TAKEOFF_UPLOAD_HEADERS.offset));
    const total = Number(request.headers.get(TAKEOFF_UPLOAD_HEADERS.total));
    const sessionRaw = request.headers.get(TAKEOFF_UPLOAD_HEADERS.session);
    const bytes = await readRequestBytes(request, TAKEOFF_CHUNK_BYTES);
    const orgId = external.grants[0]?.organizationId;
    if (!orgId) return new Response(null, { status: 403 });
    const file = await findFile(external.db, orgId, fileId);
    if (!file) return new Response(null, { status: 404 });
    await assertAnalysisAccess(externalActorFrom(external), file.analysisId, 'manage');
    const store = await resolveTakeoffFileStoreForAnalysis(external.db, orgId, file.analysisId);
    const result = await handleTakeoffChunk({
      db: external.db,
      store,
      organizationId: orgId,
      projectId: file.projectId,
      fileId,
      kind: file.kind as 'pdf' | 'dwg' | 'dxf',
      offset,
      totalBytes: total,
      sessionRaw,
      bytes: new Uint8Array(bytes),
    });
    return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return fileRouteError(error);
  }
}

function bearer(request: Request): string {
  return request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
}

function logWorkerCallbackDeny(route: 'progress' | 'artifact' | 'result', jobId: string, reason: WorkerCallbackDenyReason) {
  console.info(`[takeoff-worker-callback] deny route=${route} jobId=${jobId} reason=${reason}`);
}

async function gateWorkerCallback(
  db: DbExecutor,
  request: Request,
  jobId: string,
  route: 'progress' | 'artifact' | 'result',
) {
  const secret = process.env.TAKEOFF_WORKER_SECRET;
  if (!secret) return { job: null, deny: new Response(null, { status: 503 }) };
  const inspected = await inspectWorkerCallbackAuth(db, jobId, bearer(request), secret);
  if (!inspected.job) {
    logWorkerCallbackDeny(route, jobId, inspected.reason);
    return { job: null, deny: new Response(null, { status: 401 }) };
  }
  return { job: inspected.job, deny: null };
}

export async function handleWorkerResult(request: Request, jobId: string): Promise<Response> {
  const secret = process.env.TAKEOFF_WORKER_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  try {
    return await withTakeoffWorkerCallbackTx(takeoffAdminDb(), async (db) => {
      const gate = await gateWorkerCallback(db, request, jobId, 'result');
      if (gate.deny) return gate.deny;
      await applyWorkerResult(db, jobId, await request.json());
      return new Response(null, { status: 204 });
    });
  } catch (error) {
    if (isWorkerIngestError(error)) {
      return Response.json({ error: error.message }, { status: 422 });
    }
    throw error;
  }
}

export async function handleWorkerProgress(request: Request, jobId: string): Promise<Response> {
  const secret = process.env.TAKEOFF_WORKER_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  return withTakeoffWorkerCallbackTx(takeoffAdminDb(), async (db) => {
    const gate = await gateWorkerCallback(db, request, jobId, 'progress');
    if (gate.deny) return gate.deny;
    await applyWorkerProgress(db, jobId, await request.json());
    return new Response(null, { status: 204 });
  });
}

export async function handleWorkerXref(request: Request, jobId: string): Promise<Response> {
  const secret = process.env.TAKEOFF_WORKER_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  const db = takeoffAdminDb();
  const job = await withTakeoffWorkerCallbackTx(db, (tx) =>
    authorizeWorkerJob(tx, jobId, bearer(request), secret),
  );
  if (!job) return new Response(null, { status: 401 });
  const url = new URL(request.url);
  const fileId = url.searchParams.get('fileId') ?? '';
  const xrefPath = url.searchParams.get('path') ?? '';
  const anchor = url.searchParams.get('anchor') ?? '';
  const file = await findFile(db, job.organizationId, fileId);
  if (!file || file.analysisId !== job.analysisId) return new Response(null, { status: 404 });
  const access = await resolveWorkerXrefAccess({
    db,
    organizationId: job.organizationId,
    projectId: job.projectId,
    requestJson: job.requestJson,
  });
  if (!access) return new Response(null, { status: 404 });
  const opened = await openWorkerXref({
    db,
    organizationId: job.organizationId,
    fileId,
    xrefPath,
    anchorPath: anchor,
    gate: access.gate,
    rootFolderId: access.rootFolderId,
  });
  if (!opened) return new Response(null, { status: 404 });
  return new Response(opened.stream, {
    headers: {
      'Content-Type': opened.mimeType,
      ...(opened.sizeBytes !== null ? { 'Content-Length': String(opened.sizeBytes) } : {}),
      'X-Provider-File-Id': opened.providerFileId,
      'Cache-Control': 'private, no-store',
    },
  });
}

export async function handleWorkerArtifact(request: Request, jobId: string): Promise<Response> {
  const secret = process.env.TAKEOFF_WORKER_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  const form = await request.formData();
  const name = String(form.get('name') ?? 'artifact.bin');
  const mimeType = String(form.get('mimeType') ?? 'application/octet-stream');
  const file = form.get('file');
  const bytes = file instanceof Blob ? new Uint8Array(await file.arrayBuffer()) : new Uint8Array();
  return withTakeoffWorkerCallbackTx(takeoffAdminDb(), async (db) => {
    const gate = await gateWorkerCallback(db, request, jobId, 'artifact');
    if (gate.deny) return gate.deny;
    const id = await applyWorkerArtifact(db, jobId, name, bytes, mimeType);
    return Response.json({ artifactId: id });
  });
}

export async function handleWorkerFile(request: Request, jobId: string, fileId: string): Promise<Response> {
  const secret = process.env.TAKEOFF_WORKER_SECRET;
  if (!secret) return new Response(null, { status: 503 });
  const db = takeoffAdminDb();
  const job = await withTakeoffWorkerCallbackTx(db, (tx) =>
    authorizeWorkerJob(tx, jobId, bearer(request), secret),
  );
  if (!job) return new Response(null, { status: 401 });
  const store = await resolveTakeoffFileStoreForAnalysis(db, job.organizationId, job.analysisId);
  const stream = await store.openReadStream({
    organizationId: job.organizationId,
    fileId,
    rangeHeader: request.headers.get('range'),
  });
  return new Response(stream.body, {
    headers: {
      'Content-Type': stream.contentType,
      ...(stream.contentLength !== null ? { 'Content-Length': String(stream.contentLength) } : {}),
      'Cache-Control': 'private, no-store',
    },
  });
}

async function streamArtifact(context: OrgContext, artifactId: string): Promise<Response> {
  const artifact = await findArtifact(context.db, context.organizationId, artifactId);
  if (!artifact) return new Response(null, { status: 404 });
  await assertAnalysisAccess(internalActorFrom(context), artifact.analysisId, 'view');
  const { streamTakeoffArtifact } = await import('./application/takeoff-artifact-store');
  const stream = await streamTakeoffArtifact(
    context.db,
    context.organizationId,
    artifact.jobId,
    artifact.name,
    artifact.mimeType,
  );
  return new Response(stream.body, {
    headers: {
      'Content-Type': stream.contentType,
      'Cache-Control': 'private, max-age=300',
    },
  });
}

export async function handleArtifactDownload(request: Request, artifactId: string): Promise<Response> {
  try {
    const session = await requireSession();
    if (!session.activeOrganizationId) return new Response(null, { status: 403 });
    return await runInOrgContext(session.user.id, session.activeOrganizationId, (ctx) => streamArtifact(ctx, artifactId));
  } catch (error) {
    return fileRouteError(error);
  }
}

export async function handleExternalArtifactDownload(request: Request, artifactId: string): Promise<Response> {
  try {
    const external = await requireExternalContext();
    const orgId = external.grants[0]?.organizationId;
    if (!orgId) return new Response(null, { status: 403 });
    const artifact = await findArtifact(external.db, orgId, artifactId);
    if (!artifact) return new Response(null, { status: 404 });
    await assertAnalysisAccess(externalActorFrom(external), artifact.analysisId, 'view');
    const { streamTakeoffArtifact } = await import('./application/takeoff-artifact-store');
    const stream = await streamTakeoffArtifact(external.db, orgId, artifact.jobId, artifact.name, artifact.mimeType);
    return new Response(stream.body, {
      headers: { 'Content-Type': artifact.mimeType ?? stream.contentType, 'Cache-Control': 'private, max-age=300' },
    });
  } catch (error) {
    return fileRouteError(error);
  }
}

async function streamSourceFile(actor: Parameters<typeof assertAnalysisAccess>[0], fileId: string, rangeHeader: string | null): Promise<Response> {
  const { db, organizationId } = takeoffOrgScope(actor);
  const file = await findFile(db, organizationId, fileId);
  if (!file || file.uploadState !== 'complete') return new Response(null, { status: 404 });
  await assertAnalysisAccess(actor, file.analysisId, 'view');
  const store = await resolveTakeoffFileStoreForAnalysis(db, organizationId, file.analysisId);
  const stream = await store.openReadStream({ organizationId, fileId, rangeHeader });
  return new Response(stream.body, {
    headers: {
      'Content-Type': stream.contentType || 'application/octet-stream',
      ...(stream.contentLength !== null ? { 'Content-Length': String(stream.contentLength) } : {}),
      'Cache-Control': 'private, no-store',
    },
  });
}

async function streamArchitecturalBackground(
  actor: Parameters<typeof assertAnalysisAccess>[0],
  fileId: string,
  requestedName: string,
): Promise<Response> {
  const { db, organizationId } = takeoffOrgScope(actor);
  const file = await findFile(db, organizationId, fileId);
  if (!file) return new Response(null, { status: 404 });
  await assertAnalysisAccess(actor, file.analysisId, 'view');
  const opened = await openArchitecturalBackground({ db, organizationId, fileId, requestedName });
  if (!opened) return new Response(null, { status: 404 });
  return new Response(opened.stream, {
    headers: {
      'Content-Type': opened.mimeType,
      ...(opened.sizeBytes !== null ? { 'Content-Length': String(opened.sizeBytes) } : {}),
      'Cache-Control': 'private, no-store',
    },
  });
}

export async function handleInternalBackgroundDownload(request: Request, fileId: string): Promise<Response> {
  try {
    const session = await requireSession();
    if (!session.activeOrganizationId) return new Response(null, { status: 403 });
    const name = new URL(request.url).searchParams.get('name') ?? '';
    return await runInOrgContext(session.user.id, session.activeOrganizationId, (ctx) =>
      streamArchitecturalBackground(internalActorFrom(ctx), fileId, name),
    );
  } catch (error) {
    return fileRouteError(error);
  }
}

export async function handleExternalBackgroundDownload(request: Request, fileId: string): Promise<Response> {
  try {
    const external = await requireExternalContext();
    if (!external.grants[0]?.organizationId) return new Response(null, { status: 403 });
    const name = new URL(request.url).searchParams.get('name') ?? '';
    return await streamArchitecturalBackground(externalActorFrom(external), fileId, name);
  } catch (error) {
    return fileRouteError(error);
  }
}

export async function handleInternalSourceDownload(request: Request, fileId: string): Promise<Response> {
  try {
    const session = await requireSession();
    if (!session.activeOrganizationId) return new Response(null, { status: 403 });
    return await runInOrgContext(session.user.id, session.activeOrganizationId, (ctx) =>
      streamSourceFile(internalActorFrom(ctx), fileId, request.headers.get('range')),
    );
  } catch (error) {
    return fileRouteError(error);
  }
}

export async function handleExternalSourceDownload(request: Request, fileId: string): Promise<Response> {
  try {
    const external = await requireExternalContext();
    if (!external.grants[0]?.organizationId) return new Response(null, { status: 403 });
    return await streamSourceFile(externalActorFrom(external), fileId, request.headers.get('range'));
  } catch (error) {
    return fileRouteError(error);
  }
}

export async function handleExportDownload(request: Request, analysisId: string, kind: ExportKind): Promise<Response> {
  try {
    const session = await requireSession();
    if (!session.activeOrganizationId) return new Response(null, { status: 403 });
    const statusOnly = request.method === 'HEAD' || new URL(request.url).searchParams.get('status') === '1';
    if (statusOnly) {
      await runInOrgContext(session.user.id, session.activeOrganizationId, async (ctx) => {
        await assertAnalysisAccess(internalActorFrom(ctx), analysisId, 'view');
      });
      return new Response(null, {
        status: 204,
        headers: { 'X-Takeoff-Export-Status': 'ready', 'Cache-Control': 'private, no-store' },
      });
    }
    const payload = await runInOrgContext(session.user.id, session.activeOrganizationId, (ctx) =>
      buildExportBytes(internalActorFrom(ctx), analysisId, kind),
    );
    return new Response(Buffer.from(payload.bytes), {
      headers: takeoffExportDownloadHeaders(payload.fileName, payload.mimeType),
    });
  } catch (error) {
    logTakeoffExportFailure(kind, error);
    return fileRouteError(error);
  }
}

/** Server-side diagnostics only (no ids, no secrets): the response body stays a generic messageKey. */
function logTakeoffExportFailure(kind: ExportKind, error: unknown): void {
  const digest = (error as { digest?: unknown } | null)?.digest;
  if (typeof digest === 'string' && digest.startsWith('NEXT_')) return;
  const e = error instanceof Error ? error : new Error(String(error));
  console.error(`[takeoff-export] kind=${kind} ${e.name}: ${e.message}\n${(e.stack ?? '').split('\n').slice(1, 8).join('\n')}`);
}

function libraryKindFromName(name: string): 'dwg' | 'dxf' | null {
  const lower = name.trim().toLowerCase();
  if (lower.endsWith('.dwg')) return 'dwg';
  if (lower.endsWith('.dxf')) return 'dxf';
  return null;
}

async function parseLibraryImportForm(request: Request) {
  const form = await request.formData();
  const plannerKey = String(form.get('plannerKey') ?? '').trim();
  const uploads = form.getAll('files').filter((item): item is File => item instanceof File);
  const files = [];
  for (const file of uploads) {
    const kind = libraryKindFromName(file.name);
    if (!kind) throw new TakeoffError('file_type_unsupported');
    if (file.size <= 0) continue;
    if (file.size > TAKEOFF_MAX_FILE_BYTES) throw new TakeoffError('file_too_large');
    const bytes = Buffer.from(await file.arrayBuffer());
    files.push({
      fileId: `libsrc-${crypto.randomUUID()}`,
      name: file.name,
      kind,
      bytes,
    });
  }
  return { plannerKey, files };
}

export async function handleInternalLibraryImport(request: Request): Promise<Response> {
  try {
    const session = await requireSession();
    if (!session.activeOrganizationId) return new Response(null, { status: 403 });
    const { plannerKey, files } = await parseLibraryImportForm(request);
    const result = await runInOrgContext(session.user.id, session.activeOrganizationId, async (context) => {
      if (!hasPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE)) throw new TakeoffError('forbidden');
      return importOfficeLibraryBytesAuthorized(context, plannerKey, files);
    });
    return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return fileRouteError(error);
  }
}

export async function handleExternalLibraryImport(request: Request): Promise<Response> {
  try {
    const external = await requireExternalContext();
    const organizationId = external.grants[0]?.organizationId;
    if (!organizationId) return new Response(null, { status: 403 });
    const allowed = external.grants.some((grant) =>
      externalGrantCovers(
        grant,
        {
          organizationId: grant.organizationId,
          projectId: grant.projectId,
          vendorId: grant.vendorId,
          subcontractAgreementId: grant.subcontractAgreementId,
        },
        EXTERNAL_CAPABILITIES.TAKEOFF_LIBRARY_MANAGE,
      ),
    );
    if (!allowed) return new Response(null, { status: 403 });
    const { plannerKey, files } = await parseLibraryImportForm(request);
    const result = await importOfficeLibraryBytesAuthorized(
      { db: external.db, organizationId },
      plannerKey,
      files,
    );
    return Response.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return fileRouteError(error);
  }
}

export async function handleExternalExportDownload(request: Request, analysisId: string, kind: ExportKind): Promise<Response> {
  try {
    const external = await requireExternalContext();
    if (!external.grants[0]?.organizationId) return new Response(null, { status: 403 });
    const actor = externalActorFrom(external);
    const statusOnly = request.method === 'HEAD' || new URL(request.url).searchParams.get('status') === '1';
    if (statusOnly) {
      await assertAnalysisAccess(actor, analysisId, 'view');
      return new Response(null, {
        status: 204,
        headers: { 'X-Takeoff-Export-Status': 'ready', 'Cache-Control': 'private, no-store' },
      });
    }
    const payload = await buildExportBytes(actor, analysisId, kind);
    return new Response(Buffer.from(payload.bytes), {
      headers: takeoffExportDownloadHeaders(payload.fileName, payload.mimeType),
    });
  } catch (error) {
    logTakeoffExportFailure(kind, error);
    return fileRouteError(error);
  }
}