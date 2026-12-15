import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { takeoffAnalyses } from '@drizzle/schema';
import type { OrgContext } from '@/shared/auth/context';
import type { ExternalContext } from '@/shared/external';
import type {
  AnalysisSummary,
  CatalogType,
  ExportKind,
  MeasurementRuleSet,
  SymbolLibraryEntry,
  TakeoffEdit,
  TakeoffJobDto,
  TakeoffSourceKind,
} from '../domain/contracts';
import {
  TAKEOFF_CHUNK_BYTES,
  appendEdits,
  bumpAnalysisRevision,
  findAnalysis,
  findJob,
  insertAnalysis,
  findOpenUnifiedAnalysisId,
  findDesignOffice,
  findOfficeIdByPlannerKey,
  insertApproval,
  insertFile,
  insertJob,
  listAnalysesForProject,
  deleteAnalysis,
  clearAnalysisApprovalPointer,
  updateAnalysisName,
  setAnalysisArchived,
  isTakeoffAnalysisArchived,
  takeoffArchivedDisplayName,
  upsertLibraryEntry,
  verifyLibraryEntries,
  deleteLibraryEntry,
  findRuleSet,
  saveRuleSetRow,
  setAnalysisRuleSetId,
  latestSuccessfulJob,
  listDetectionsForJob,
  listLegendEntriesForJob,
  listLibrary,
  listActiveLibraryAliases,
  insertLibraryBlockAlias,
  insertLibraryEntryIfAbsent,
  upsertLibraryMeaning,
  listLibraryMeanings,
  insertLibraryHistory,
  listRuleSets,
  listFilesForAnalysis,
  updateFileUpload,
  markJobStarted,
  markJobIngestFailed,
  nextEditSeq,
  attachApprovalToAnalysis,
  markLatestApprovalReopened,
  setAnalysisStatus,
} from '../data/takeoff.repository';
import { TakeoffError, takeoffApprovedLocked, takeoffRevisionConflict, takeoffWorkerUnavailable } from '../domain/errors';
import { isUnknownPlannerKey, normalizePlannerKey } from '../domain/planner-key';
import { resolveDiscipline, workerAllowsDiscipline } from '../domain/discipline-profile';
import { sanitizeTakeoffUploadFilename } from '../domain/upload-filename';
import { UNCLASSIFIED_LIBRARY_TYPE_KEY, buildLegendLibraryEntry, buildLibraryEntry } from '../domain/library';
import { assertAnyPermission, hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { asServiceRoleWrite } from '@/shared/db/service-role-write';
import { buildWorkerPairingAndSheetSelection } from '../domain/worker-job-request-build';
import { buildAnalysisView } from './get-analysis-view';
import { authorizeTakeoffProject, assertAnalysisAccess, type TakeoffActor } from './access';
import { sealJobToken } from './worker-token';
import { takeoffDeps } from '../server';
import { mimeForKind } from './takeoff-file-store';
import { createPendingProjectDocument } from '@/modules/evidence/application/document-records';
import { externalProviderFileStore } from '@/modules/evidence/server';
import { runCommittedStorageWrite } from '@/modules/external-storage/server';
import { assertOrgStorage } from '../server';
import {
  resolvePersistenceModeForNewAnalysis,
  storagePortTakeoffSourcesEnabled,
  TAKEOFF_PERSISTENCE,
} from './takeoff-persistence';
import { linkTakeoffCloudFileUseCase, type LinkTakeoffCloudFileClientInput } from './link-takeoff-cloud-file';
import { ephemeralExpiryDate, purgeEphemeralTakeoffUseCase } from './purge-ephemeral-takeoff';
import { isOrganizationStorageConfigured } from '@/modules/external-storage/application/org-storage-gate';
import { ingestFakeWorkerResult } from './fake-worker-client';
import { TAKEOFF_CONTRACT_VERSION, workerJobRequestSchema } from '../domain/contracts';
import { libraryTemplateForStorage, splitStoredTemplate, symbolLibraryPayloadForAnalysis } from './symbol-library-request';
import {
  archiveOrgCatalogTypeUseCase,
  createOrgCatalogTypeUseCase,
  listOrgCatalogUseCase,
  loadCatalogForOrg,
  saveOrgCatalogTypeUseCase,
  updateOrgCatalogTypeUseCase,
} from './org-catalog';
import { archivedCatalogKeys, catalogForWorker } from '../domain/catalog';
import { takeoffBoqApprovalBlocked } from '../domain/legend-identity';
import { stampLibraryEntryIds, usedLibrarySnapshot } from '../domain/library-approval-snapshot';
import { loadBoqTemplateDocumentForOfficeDb } from './boq-templates';

function internalActor(context: OrgContext): TakeoffActor {
  return { kind: 'internal', context };
}

function externalActor(context: ExternalContext): TakeoffActor {
  return { kind: 'external', context };
}

export async function listAnalysesUseCase(
  context: OrgContext,
  projectId: string,
  options?: { includeArchived?: boolean },
): Promise<AnalysisSummary[]> {
  await authorizeTakeoffProject(internalActor(context), projectId, 'view');
  const rows = await listAnalysesForProject(context.db, context.organizationId, projectId, options);
  return rows.map((a) => ({
    id: a.id,
    name: takeoffArchivedDisplayName(a.name),
    status: a.status as AnalysisSummary['status'],
    plannerKey: a.plannerKey,
    revision: a.revision,
    updatedAtIso: a.updatedAt.toISOString(),
    fileCount: 0,
    approvedAtIso: a.approvedAt?.toISOString() ?? null,
    persistenceMode: (a.persistenceMode ?? TAKEOFF_PERSISTENCE.persistent) as AnalysisSummary['persistenceMode'],
    archivedAtIso: isTakeoffAnalysisArchived(a) ? (a.archivedAt ?? a.updatedAt).toISOString() : null,
    officeId: a.officeId ?? null,
    discipline: a.discipline ?? 'electrical',
  }));
}

export async function renameAnalysisUseCase(context: OrgContext, analysisId: string, name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new TakeoffError('forbidden');
  await assertAnalysisAccess(internalActor(context), analysisId, 'manage');
  await updateAnalysisName(context.db, context.organizationId, analysisId, trimmed);
}

export async function archiveAnalysisUseCase(context: OrgContext, analysisId: string): Promise<void> {
  await assertAnalysisAccess(internalActor(context), analysisId, 'manage');
  await setAnalysisArchived(context.db, context.organizationId, analysisId, true);
}

export async function restoreAnalysisUseCase(context: OrgContext, analysisId: string): Promise<void> {
  await assertAnalysisAccess(internalActor(context), analysisId, 'manage');
  await setAnalysisArchived(context.db, context.organizationId, analysisId, false);
}

export async function deleteAnalysisUseCase(context: OrgContext, analysisId: string): Promise<void> {
  await assertAnalysisAccess(internalActor(context), analysisId, 'manage');
  const { purgeEphemeralAnalysisBytes } = await import('./takeoff-persistence');
  await asServiceRoleWrite(context.db, async () => {
    await purgeEphemeralAnalysisBytes(context.db, context.organizationId, analysisId);
    await clearAnalysisApprovalPointer(context.db, context.organizationId, analysisId);
    await deleteAnalysis(context.db, context.organizationId, analysisId);
  });
}

export async function getTakeoffInputCapabilitiesUseCase(
  context: OrgContext,
  projectId: string,
): Promise<{
  persistenceDefault: 'persistent' | 'ephemeral';
  canPickFromProjectCloud: boolean;
  canManageLibrary: boolean;
}> {
  await authorizeTakeoffProject(internalActor(context), projectId, 'view');
  const persistenceDefault = await resolvePersistenceModeForNewAnalysis(context);
  const canPickFromProjectCloud =
    persistenceDefault === TAKEOFF_PERSISTENCE.persistent && (await isOrganizationStorageConfigured(context));
  return {
    persistenceDefault,
    canPickFromProjectCloud,
    canManageLibrary: hasPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE),
  };
}

export async function createAnalysisUseCase(
  context: OrgContext,
  projectId: string,
  input: { name: string; plannerKey?: string; officeId?: string | null; useLibrary?: boolean; discipline?: string },
): Promise<AnalysisSummary> {
  const discipline = resolveDiscipline(input.discipline);
  if (!discipline.ok) throw new TakeoffError(discipline.code);
  await authorizeTakeoffProject(internalActor(context), projectId, 'manage');
  let plannerKey = 'unknown';
  let officeId: string | null = null;
  let useLibrary = false;
  if (input.officeId) {
    const office = await findDesignOffice(context.db, context.organizationId, input.officeId);
    if (!office || isUnknownPlannerKey(office.slug)) throw new TakeoffError('office_required');
    officeId = office.id;
    plannerKey = office.slug;
    useLibrary = input.useLibrary === true;
  } else if (input.plannerKey && !isUnknownPlannerKey(input.plannerKey)) {
    plannerKey = normalizePlannerKey(input.plannerKey);
    officeId = await findOfficeIdByPlannerKey(context.db, context.organizationId, plannerKey);
    useLibrary = input.useLibrary === true;
  }
  const persistenceMode = await resolvePersistenceModeForNewAnalysis(context);
  const row = await insertAnalysis(context.db, {
    organizationId: context.organizationId,
    projectId,
    name: input.name,
    plannerKey,
    officeId,
    useLibrary,
    discipline: discipline.discipline,
    createdByUserId: context.userId,
    createdByActorType: 'internal',
    persistenceMode,
    ephemeralExpiresAt: persistenceMode === TAKEOFF_PERSISTENCE.ephemeral ? ephemeralExpiryDate() : null,
  });
  return {
    id: row.id,
    name: row.name,
    status: row.status as AnalysisSummary['status'],
    plannerKey: row.plannerKey,
    useLibrary: row.useLibrary,
    revision: row.revision,
    updatedAtIso: row.updatedAt.toISOString(),
    fileCount: 0,
    approvedAtIso: null,
    persistenceMode: row.persistenceMode as AnalysisSummary['persistenceMode'],
    officeId: row.officeId ?? null,
    discipline: row.discipline ?? 'electrical',
  };
}

export async function openUnifiedTakeoffUseCase(
  context: OrgContext,
  projectId: string,
): Promise<{ analysisId: string }> {
  await authorizeTakeoffProject(internalActor(context), projectId, 'manage');
  const existing = await findOpenUnifiedAnalysisId(context.db, context.organizationId, projectId);
  if (existing) return { analysisId: existing };
  const created = await createAnalysisUseCase(context, projectId, {
    name: 'כתב כמויות מאוחד',
    useLibrary: false,
  });
  await appendEdits(context.db, [
    {
      organizationId: context.organizationId,
      projectId,
      analysisId: created.id,
      seq: await nextEditSeq(context.db, created.id),
      actorUserId: context.userId,
      actorType: 'internal',
      op: { op: 'set_unified_members', members: [] },
    },
  ]);
  await bumpAnalysisRevision(context.db, context.organizationId, created.id, created.revision);
  return { analysisId: created.id };
}

export async function linkTakeoffCloudFile(
  context: OrgContext,
  analysisId: string,
  input: LinkTakeoffCloudFileClientInput,
) {
  return linkTakeoffCloudFileUseCase(context, analysisId, input);
}

export async function purgeEphemeralTakeoff(context: OrgContext, analysisId: string): Promise<void> {
  return purgeEphemeralTakeoffUseCase(context, analysisId);
}

export async function getAnalysisViewUseCase(context: OrgContext, analysisId: string) {
  return buildAnalysisView(internalActor(context), analysisId);
}

export async function beginFileUploadUseCase(
  context: OrgContext,
  analysisId: string,
  input: { name: string; sizeBytes: number; kind: TakeoffSourceKind },
): Promise<{ fileId: string; chunkBytes: number }> {
  const analysis = await assertAnalysisAccess(internalActor(context), analysisId, 'manage');
  if (analysis.status === 'approved') takeoffApprovedLocked();
  const safeName = sanitizeTakeoffUploadFilename(input.name);
  if (!safeName || safeName === '.' || safeName === '..') throw new TakeoffError('file_type_unsupported');
  const row = await insertFile(context.db, {
    organizationId: context.organizationId,
    projectId: analysis.projectId,
    analysisId,
    name: safeName,
    kind: input.kind,
    mimeType: mimeForKind(input.kind),
    sizeBytes: input.sizeBytes,
    uploadedByUserId: context.userId,
    uploadState: 'pending',
  });
  if (
    analysis.persistenceMode === TAKEOFF_PERSISTENCE.persistent &&
    process.env.TAKEOFF_FILE_STORE !== 'memory' &&
    !storagePortTakeoffSourcesEnabled()
  ) {
    await assertOrgStorage(context.db, context.organizationId);
    await runCommittedStorageWrite(async (db) => {
      const connection = await externalProviderFileStore.resolveConnection(context.organizationId);
      await createPendingProjectDocument(db, {
        documentId: row.id,
        organizationId: context.organizationId,
        connection,
        fileName: safeName,
        mimeType: mimeForKind(input.kind),
        sizeBytes: input.sizeBytes,
        uploadedByUserId: context.userId,
        owner: { type: 'project', id: analysis.projectId },
        label: 'takeoff_source',
      });
    });
    await updateFileUpload(context.db, context.organizationId, row.id, { storageDocumentId: row.id });
  }
  return { fileId: row.id, chunkBytes: TAKEOFF_CHUNK_BYTES };
}

export async function startAnalysisUseCase(
  context: OrgContext,
  analysisId: string,
  input: {
    fileIds: string[];
    pairing?: { pdfFileId: string; dwgFileId: string }[];
    /** @deprecated Misnamed in UI — file ids to include, not worker sheet keys. */
    sheetKeys?: string[];
    /** Restrict worker to specific sheets (fileId + sheetKey as returned by the worker). */
    sheetSelection?: { fileId: string; sheetKey: string }[];
    ruleSetId?: string;
    useAi?: boolean;
  },
): Promise<{ jobId: string }> {
  await (await import('@/modules/demo/application/guards')).assertNotDemoOrganization(
    context.db,
    context.organizationId,
  );
  const analysis = await assertAnalysisAccess(internalActor(context), analysisId, 'manage');
  if (analysis.status === 'approved') takeoffApprovedLocked();
  const fake = process.env.TAKEOFF_USE_FAKE_WORKER === '1';
  if (!process.env.TAKEOFF_WORKER_SECRET || (!process.env.TAKEOFF_WORKER_URL && !fake)) takeoffWorkerUnavailable();
  let workerCapabilities: readonly string[] | null = null;
  if (!fake && process.env.TAKEOFF_WORKER_URL) {
    try {
      const healthRes = await fetch(`${process.env.TAKEOFF_WORKER_URL}/healthz`, { signal: AbortSignal.timeout(3000) });
      if (healthRes.ok) {
        const { parseWorkerHealth, workerProtocolBlocksDispatch } = await import('../domain/worker-health');
        const health = parseWorkerHealth(await healthRes.json());
        if (health) workerCapabilities = health.capabilities;
        if (workerProtocolBlocksDispatch(health)) takeoffWorkerUnavailable();
      }
    } catch {
      /* health check must not block when worker is temporarily unreachable */
    }
  }
  const jobDiscipline = workerAllowsDiscipline({
    requested: analysis.discipline ?? 'electrical',
    capabilities: workerCapabilities,
  });
  if (!jobDiscipline.ok) throw new TakeoffError(jobDiscipline.code);

  const jobId = takeoffDeps.ids.uuid();
  const token = sealJobToken(
    jobId,
    process.env.TAKEOFF_WORKER_SECRET,
    1000 * 60 * 60 * 4,
    takeoffDeps.clock.now().getTime(),
  );

  const files = await listFilesForAnalysis(context.db, context.organizationId, analysisId);
  const selected = files.filter((f) => input.fileIds.includes(f.id) && f.uploadState === 'complete');
  if (selected.length === 0) throw new TakeoffError('not_found');

  const selectedForWorker = selected.map((f) => ({ id: f.id, name: f.name, kind: f.kind }));
  const { pairing, sheetSelection } = buildWorkerPairingAndSheetSelection(selectedForWorker, {
    explicitPairing: input.pairing,
    explicitSheetSelection: input.sheetSelection,
  });
  const persistedRequest = {
    ...input,
    pairing,
    sheetSelection,
    requestActor: { kind: 'internal' as const, userId: context.userId },
  };

  await insertJob(context.db, {
    id: jobId,
    organizationId: context.organizationId,
    projectId: analysis.projectId,
    analysisId,
    status: 'queued',
    tokenHash: token.hash,
    tokenExpiresAt: new Date(token.expiresAtMs),
    requestHash: createHash('sha256').update(JSON.stringify(persistedRequest)).digest('hex'),
    requestJson: persistedRequest as unknown as Record<string, unknown>,
  });

  const { resolveTakeoffWorkerFileOrigin } = await import('./export-download');
  const origin = resolveTakeoffWorkerFileOrigin();
  const orgCatalog = await loadCatalogForOrg(context.db, context.organizationId);
  const catalog = catalogForWorker(orgCatalog);
  const libraryRows = await listLibrary(context.db, context.organizationId, analysis.plannerKey);
  const aliasRows = analysis.officeId
    ? await listActiveLibraryAliases(context.db, context.organizationId, analysis.officeId, jobDiscipline.discipline)
    : [];
  const aliasesByEntry = new Map<string, string[]>();
  for (const alias of aliasRows) {
    const list = aliasesByEntry.get(alias.libraryEntryId) ?? [];
    list.push(alias.aliasValue);
    aliasesByEntry.set(alias.libraryEntryId, list);
  }
  const meaningRows = jobDiscipline.discipline === 'electrical'
    ? []
    : await listLibraryMeanings(context.db, context.organizationId, jobDiscipline.discipline);
  const meaningsByEntry = new Map<string, { discipline: string; typeKey: string }[]>();
  for (const meaning of meaningRows) {
    const list = meaningsByEntry.get(meaning.libraryEntryId) ?? [];
    list.push({ discipline: meaning.discipline, typeKey: meaning.typeKey });
    meaningsByEntry.set(meaning.libraryEntryId, list);
  }
  const symbolLibrary = symbolLibraryPayloadForAnalysis(
    { ...analysis, discipline: jobDiscipline.discipline },
    libraryRows.map((row) => ({ ...row, aliases: aliasesByEntry.get(row.id) ?? [] })),
    archivedCatalogKeys(orgCatalog),
    meaningsByEntry,
  );
  const request = workerJobRequestSchema.parse({
    contractVersion: TAKEOFF_CONTRACT_VERSION,
    jobId,
    plannerKey: analysis.plannerKey,
    files: selected.map((f) => ({
      fileId: f.id,
      name: f.name,
      kind: f.kind,
      sizeBytes: f.sizeBytes,
      sha256: f.sha256 ?? undefined,
      downloadUrl: `${origin}/api/takeoff/worker/file/${jobId}/${f.id}`,
    })),
    pairing,
    sheetSelection,
    options: {
      previewMaxEdgePx: 6000,
      renderPreview: true,
      dwgRenderPreview: !selected.some((f) => f.kind === 'dwg' || f.kind === 'dxf'),
      useAi: input.useAi === true,
      legendRegionHints: [],
      resolveXrefByAnchor: false,
      discipline: jobDiscipline.discipline,
    },
    callback: {
      progressUrl: `${origin}/api/takeoff/worker/progress/${jobId}`,
      resultUrl: `${origin}/api/takeoff/worker/result/${jobId}`,
      artifactUrl: `${origin}/api/takeoff/worker/artifact/${jobId}`,
      token: token.bearer,
    },
    catalog,
    symbolLibrary,
  });

  if (fake) {
    await markJobStarted(context.db, context.organizationId, jobId, jobId);
    await ingestFakeWorkerResult(context.db, request);
  } else {
    const dispatched = await takeoffDeps.worker.dispatch(request);
    await markJobStarted(context.db, context.organizationId, jobId, dispatched.workerJobId ?? jobId);
  }

  await context.db
    .update(takeoffAnalyses)
    .set({ status: 'processing', updatedAt: new Date() })
    .where(and(eq(takeoffAnalyses.id, analysisId), eq(takeoffAnalyses.organizationId, context.organizationId)));

  return { jobId };
}

const TAKEOFF_JOB_PROGRESS_STALL_MS = 12 * 60 * 1000;

export async function getJobProgressUseCase(context: OrgContext, jobId: string): Promise<TakeoffJobDto> {
  let row = await findJob(context.db, context.organizationId, jobId);
  if (!row) throw new TakeoffError('not_found');
  await assertAnalysisAccess(internalActor(context), row.analysisId, 'view');
  if (
    (row.status === 'running' || row.status === 'queued') &&
    row.updatedAt &&
    Date.now() - row.updatedAt.getTime() > TAKEOFF_JOB_PROGRESS_STALL_MS
  ) {
    await markJobIngestFailed(
      context.db,
      context.organizationId,
      jobId,
      'worker_progress_stalled',
    );
    row = (await findJob(context.db, context.organizationId, jobId)) ?? row;
  }
  return {
    id: row.id,
    status: row.status as TakeoffJobDto['status'],
    stage: row.stage as TakeoffJobDto['stage'],
    percent: row.percent,
    message: row.message,
    startedAtIso: row.startedAt?.toISOString() ?? null,
    finishedAtIso: row.finishedAt?.toISOString() ?? null,
    updatedAtIso: row.updatedAt?.toISOString() ?? null,
    error: row.error,
  };
}

export async function cancelJobUseCase(context: OrgContext, jobId: string): Promise<void> {
  const row = await findJob(context.db, context.organizationId, jobId);
  if (!row) throw new TakeoffError('not_found');
  await assertAnalysisAccess(internalActor(context), row.analysisId, 'manage');
  if (row.workerJobId) await takeoffDeps.worker.cancel(row.workerJobId);
}

export async function applyEditsUseCase(
  context: OrgContext,
  analysisId: string,
  edits: TakeoffEdit[],
  expectedRevision: number,
) {
  const analysis = await assertAnalysisAccess(internalActor(context), analysisId, 'manage');
  if (analysis.status === 'approved') takeoffApprovedLocked();
  const bumped = await bumpAnalysisRevision(context.db, context.organizationId, analysisId, expectedRevision);
  if (bumped === null) takeoffRevisionConflict();
  let seq = await nextEditSeq(context.db, analysisId);
  const rows = edits.map((op) => ({
    organizationId: context.organizationId,
    projectId: analysis.projectId,
    analysisId,
    seq: seq++,
    actorUserId: context.userId,
    actorType: 'internal' as const,
    op: op as unknown as Record<string, unknown>,
  }));
  await persistLibraryFromReclassify(context, analysis.plannerKey, analysisId, edits);
  await appendEdits(context.db, rows);
  return getAnalysisViewUseCase(context, analysisId);
}

async function saveTradeMeaning(
  context: OrgContext,
  input: {
    organizationId: string;
    plannerKey: string;
    officeId: string | null;
    signatureKind: 'pdf-shape' | 'dwg-block' | 'legend-key';
    signature: string;
    typeKey: string;
    label: string | null;
    geometryHash?: string;
    discipline: string;
    userId: string;
    analysisId: string;
    jobId: string | null;
    verificationStatus?: 'proposed' | 'verified';
  },
): Promise<string | null> {
  const rows = await listLibrary(context.db, input.organizationId, input.plannerKey);
  const existing = rows.find((row) => row.signature === input.signature && row.signatureKind === input.signatureKind && !row.retiredAt);
  const inserted = existing
    ? null
    : await insertLibraryEntryIfAbsent(context.db, {
      organizationId: input.organizationId,
      plannerKey: input.plannerKey,
      officeId: input.officeId ?? undefined,
      signatureKind: input.signatureKind,
      signature: input.signature,
      typeKey: UNCLASSIFIED_LIBRARY_TYPE_KEY,
      label: input.label,
      template: null,
      geometryHash: input.geometryHash ?? '',
      learnedFromKind: 'analysis',
      learnedFromAnalysisId: input.analysisId,
      learnedFromJobId: input.jobId,
      createdByUserId: input.userId,
      verificationStatus: 'unverified',
    });
  const parentId = existing?.id ?? inserted?.id ?? null;
  if (!parentId) return null;
  if (input.officeId) {
    await insertLibraryHistory(context.db, {
      organizationId: input.organizationId,
      officeId: input.officeId,
      libraryEntryId: parentId,
      action: 'updated',
      discipline: input.discipline,
      toStatus: input.verificationStatus ?? 'proposed',
      payload: { typeKey: input.typeKey, discipline: input.discipline },
      createdByUserId: input.userId,
    });
  }
  await upsertLibraryMeaning(context.db, {
    organizationId: input.organizationId,
    libraryEntryId: parentId,
    discipline: input.discipline,
    typeKey: input.typeKey,
    verificationStatus: input.verificationStatus ?? 'proposed',
  });
  return parentId;
}

async function persistLibraryFromReclassify(
  context: OrgContext,
  plannerKey: string,
  analysisId: string,
  edits: TakeoffEdit[],
): Promise<void> {
  const legendSaves = edits.filter((op) => op.op === 'save_legend');
  const saves = edits.filter((op) => op.op === 'reclassify' && op.saveToLibrary && op.typeKey);
  if (legendSaves.length === 0 && saves.length === 0) return;
  if (isUnknownPlannerKey(plannerKey)) {
    throw new TakeoffError('planner_key_required');
  }
  if (!hasPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE)) return;

  const orgCatalog = await loadCatalogForOrg(context.db, context.organizationId);
  const archivedKeys = archivedCatalogKeys(orgCatalog);
  const libraryTypeKeys = [
    ...legendSaves.map((op) => op.typeKey),
    ...saves.flatMap((op) => (op.op === 'reclassify' && op.typeKey ? [op.typeKey] : [])),
  ];
  if (libraryTypeKeys.some((key) => archivedKeys.has(key))) {
    throw new TakeoffError('catalog_type_archived');
  }

  const job =
    saves.length > 0 || legendSaves.length > 0
      ? await latestSuccessfulJob(context.db, context.organizationId, analysisId)
      : null;
  const analysis = await findAnalysis(context.db, context.organizationId, analysisId);
  const analysisOfficeId = analysis?.officeId ?? null;
  const trade = analysis?.discipline && analysis.discipline !== 'electrical' ? analysis.discipline : null;
  const detections = job && saves.length > 0 ? await listDetectionsForJob(context.db, context.organizationId, job.id) : [];
  const legendRows =
    job && legendSaves.length > 0 ? await listLegendEntriesForJob(context.db, context.organizationId, job.id) : [];

  await asServiceRoleWrite(context.db, async () => {
    for (const op of legendSaves) {
      const stored = legendRows.find((row) => row.key === op.legendKey);
      const legendText = (stored?.decodedText || stored?.rawText || op.legendKey).replace(/\s+/g, ' ').trim();
      const entry = buildLegendLibraryEntry({
        id: crypto.randomUUID(),
        plannerKey,
        legendKey: op.legendKey,
        legendText,
        typeKey: op.typeKey,
        label: legendText,
      });
      if (trade) {
        await saveTradeMeaning(context, {
          organizationId: context.organizationId,
          plannerKey,
          officeId: analysisOfficeId,
          signatureKind: entry.signatureKind,
          signature: entry.signature,
          typeKey: entry.typeKey,
          label: entry.label ?? null,
          discipline: trade,
          userId: context.userId,
          analysisId,
          jobId: job?.id ?? null,
        });
        continue;
      }
      await upsertLibraryEntry(context.db, {
        organizationId: context.organizationId,
        plannerKey,
        officeId: analysisOfficeId ?? undefined,
        signatureKind: entry.signatureKind,
        signature: entry.signature,
        typeKey: entry.typeKey,
        label: entry.label ?? null,
        template: null,
        learnedFromKind: 'analysis',
        learnedFromAnalysisId: analysisId,
        learnedFromJobId: job?.id,
        createdByUserId: context.userId,
      });
    }
    const verifyIds: string[] = [];
    const libraryRows = await listLibrary(context.db, context.organizationId, plannerKey);
    for (const op of saves) {
      if (op.op !== 'reclassify' || !op.typeKey) continue;
      const detection = detections.find((row) => row.id === op.detectionId);
      if (trade) {
        if (!detection || (!detection.signature && !detection.legendKey)) continue;
        const entry = buildLibraryEntry({
          id: detection.id,
          plannerKey,
          detection,
          typeKey: op.typeKey,
          label: detection.tagText ?? undefined,
        });
        const parentId = await saveTradeMeaning(context, {
          organizationId: context.organizationId,
          plannerKey,
          officeId: analysisOfficeId,
          signatureKind: entry.signatureKind,
          signature: entry.signature,
          typeKey: entry.typeKey,
          label: entry.label ?? null,
          geometryHash: detection.geometryHash ?? '',
          discipline: trade,
          userId: context.userId,
          analysisId,
          jobId: job?.id ?? null,
          verificationStatus: op.verifyForFuture ? 'verified' : 'proposed',
        });
        if (op.linkAsAlias && detection.signature && parentId && analysisOfficeId) {
          await insertLibraryBlockAlias(context.db, {
            organizationId: context.organizationId,
            officeId: analysisOfficeId,
            libraryEntryId: parentId,
            aliasValue: detection.signature,
            userId: context.userId,
            discipline: trade,
          });
        }
        continue;
      }
      const geometryHash = detection?.geometryHash?.trim() ?? '';
      if (op.linkAsAlias && op.verifyForFuture && op.aliasOfSignature && detection?.signature && geometryHash.length >= 8 && analysisOfficeId) {
        const target = libraryRows.find(
          (row) =>
            row.signature === op.aliasOfSignature &&
            !row.retiredAt &&
            row.typeKey === op.typeKey &&
            (row.geometryHash ?? '').trim() === geometryHash,
        );
        const otherMeaning = libraryRows.some(
          (row) =>
            !row.retiredAt &&
            (row.geometryHash ?? '').trim() === geometryHash &&
            row.typeKey !== op.typeKey,
        );
        if (!target || otherMeaning || target.signature === detection.signature) {
          throw new TakeoffError('library_meaning_conflict');
        }
        const linked = await insertLibraryBlockAlias(context.db, {
          organizationId: context.organizationId,
          officeId: analysisOfficeId,
          libraryEntryId: target.id,
          aliasValue: detection.signature,
          userId: context.userId,
        });
        if (linked === 'conflict') throw new TakeoffError('library_meaning_conflict');
        continue;
      }
      if (!detection || (!detection.signature && !detection.legendKey)) continue;
      const entry = buildLibraryEntry({
        id: detection.id,
        plannerKey,
        detection,
        typeKey: op.typeKey,
        label: detection.tagText ?? undefined,
      });
      const saved = await upsertLibraryEntry(context.db, {
        organizationId: context.organizationId,
        plannerKey,
        officeId: analysisOfficeId ?? undefined,
        signatureKind: entry.signatureKind,
        signature: entry.signature,
        typeKey: entry.typeKey,
        label: entry.label ?? null,
        template: libraryTemplateForStorage(entry),
        geometryHash: detection.geometryHash ?? '',
        attrPresence: detection.attrPresence ?? 'not_applicable',
        dynamicPresence: detection.dynamicPresence ?? 'not_applicable',
        learnedFromKind: 'analysis',
        learnedFromAnalysisId: analysisId,
        learnedFromJobId: job?.id,
        createdByUserId: context.userId,
      });
      if (op.verifyForFuture) verifyIds.push(saved.id);
    }
    for (const entryId of verifyIds) {
      const verified = await verifyLibraryEntries(context.db, {
        organizationId: context.organizationId,
        entryId,
        mode: 'verify',
        userId: context.userId,
      });
      if (!verified) throw new TakeoffError('office_required');
    }
  });
}

export async function approveAnalysisUseCase(context: OrgContext, analysisId: string, expectedRevision: number) {
  await assertAnalysisAccess(internalActor(context), analysisId, 'approve');
  const analysis = await findAnalysis(context.db, context.organizationId, analysisId);
  if (!analysis) throw new TakeoffError('not_found');
  const preview = await buildAnalysisView(internalActor(context), analysisId);
  if (takeoffBoqApprovalBlocked(preview.boq)) throw new TakeoffError('approval_blocked_review');
  if (!preview.planReviewConfirmed) throw new TakeoffError('approval_blocked_plan_review');
  const bumped = await bumpAnalysisRevision(context.db, context.organizationId, analysisId, expectedRevision);
  if (bumped === null) takeoffRevisionConflict();
  const view = preview;
  const libraryRows = await listLibrary(context.db, context.organizationId, analysis.plannerKey);
  const boqDetections = stampLibraryEntryIds(
    view.detections.filter((detection) =>
      view.boq.lines.some((line) => line.detectionIds.includes(detection.id)),
    ),
    libraryRows,
  );
  const usedLibraryRows = usedLibrarySnapshot(libraryRows, boqDetections);
  const librarySnapshot = usedLibraryRows.map((row) => ({
    id: row.id,
    officeId: row.officeId,
    plannerKey: row.plannerKey,
    signatureKind: row.signatureKind,
    signature: row.signature,
    typeKey: row.typeKey,
    geometryHash: row.geometryHash,
    attrFingerprint: row.attrFingerprint,
    dynamicState: row.dynamicState,
    attrPresence: row.attrPresence,
    dynamicPresence: row.dynamicPresence,
    verificationStatus: row.verificationStatus,
    version: row.version,
    learnedFromKind: row.learnedFromKind,
    learnedFromAnalysisId: row.learnedFromAnalysisId,
    learnedFromJobId: row.learnedFromJobId,
  }));
  const libraryVersionFingerprint = librarySnapshot.length
    ? createHash('sha256').update(JSON.stringify(librarySnapshot)).digest('hex')
    : '';
  const templateDoc = await loadBoqTemplateDocumentForOfficeDb(
    context.db,
    context.organizationId,
    analysis.officeId ?? null,
  );
  const approval = await insertApproval(context.db, {
    organizationId: context.organizationId,
    projectId: analysis.projectId,
    analysisId,
    boqJson: view.boq as unknown as Record<string, unknown>,
    detectionsHash: createHash('sha256').update(JSON.stringify(view.detections)).digest('hex'),
    fileVersionsJson: Object.fromEntries(view.files.map((f) => [f.id, f.sha256])),
    ruleSetVersion: view.ruleSet.version,
    librarySnapshot,
    catalogSnapshot: view.catalog,
    templateSnapshot: (templateDoc ?? {}) as Record<string, unknown>,
    ruleSetSnapshot: view.ruleSet as unknown as Record<string, unknown>,
    engineVersions: {
      contractVersion: TAKEOFF_CONTRACT_VERSION,
      workerStats: view.workerStats ?? {},
    },
    approvalEditsJson: view.appliedEdits,
    detectionsSnapshot: boqDetections,
    linearSnapshot: view.linear,
    contractVersion: TAKEOFF_CONTRACT_VERSION,
    libraryVersionFingerprint,
    restoreComplete: true,
    approvedByUserId: context.userId,
  });
  await attachApprovalToAnalysis(context.db, context.organizationId, analysisId, approval.id, context.userId);
  return getAnalysisViewUseCase(context, analysisId);
}

export async function reopenAnalysisUseCase(context: OrgContext, analysisId: string, expectedRevision: number) {
  await assertAnalysisAccess(internalActor(context), analysisId, 'approve');
  const analysis = await findAnalysis(context.db, context.organizationId, analysisId);
  if (!analysis) throw new TakeoffError('not_found');
  if (analysis.persistenceMode === TAKEOFF_PERSISTENCE.ephemeral) throw new TakeoffError('forbidden');
  const bumped = await bumpAnalysisRevision(context.db, context.organizationId, analysisId, expectedRevision);
  if (bumped === null) takeoffRevisionConflict();
  await markLatestApprovalReopened(context.db, context.organizationId, analysisId);
  await setAnalysisStatus(context.db, context.organizationId, analysisId, 'in_review', {
    currentApprovalId: null,
    approvedAt: null,
    approvedByUserId: null,
  });
  return getAnalysisViewUseCase(context, analysisId);
}

export async function listLibraryUseCase(context: OrgContext, plannerKey: string): Promise<SymbolLibraryEntry[]> {
  let key = plannerKey;
  try {
    const office = await findDesignOffice(context.db, context.organizationId, plannerKey);
    if (office) key = office.slug;
  } catch {
    key = plannerKey;
  }
  const rows = await listLibrary(context.db, context.organizationId, key);
  return rows.map((r) => {
    const stored = splitStoredTemplate(r.template);
    return {
      id: r.id,
      plannerKey: r.plannerKey,
      signatureKind: r.signatureKind as SymbolLibraryEntry['signatureKind'],
      signature: r.signature,
      ...(stored.template ? { template: stored.template } : {}),
      ...(stored.geometryHash ? { geometryHash: stored.geometryHash } : {}),
      typeKey: r.typeKey,
      label: r.label ?? undefined,
      createdAtIso: r.createdAt.toISOString(),
      verificationStatus: r.verificationStatus as SymbolLibraryEntry['verificationStatus'],
      version: r.version,
      ...(r.geometryHash && r.geometryHash.trim().length >= 8 ? { geometryHash: r.geometryHash.trim() } : {}),
    };
  });
}

export async function deleteLibraryEntryUseCase(context: OrgContext, entryId: string): Promise<void> {
  assertAnyPermission(context, [PERMISSIONS.TAKEOFF_LIBRARY_MANAGE, PERMISSIONS.TAKEOFF_MANAGE]);
  await asServiceRoleWrite(context.db, async () => {
    await deleteLibraryEntry(context.db, context.organizationId, entryId);
  });
}

export async function listRuleSetsUseCase(context: OrgContext, projectId: string): Promise<MeasurementRuleSet[]> {
  await authorizeTakeoffProject(internalActor(context), projectId, 'view');
  const rows = await listRuleSets(context.db, context.organizationId, projectId);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    scope: r.scope as MeasurementRuleSet['scope'],
    version: r.version,
    rules: (r.rules as MeasurementRuleSet['rules']) ?? [],
  }));
}

export async function saveRuleSetUseCase(
  context: OrgContext,
  projectId: string,
  ruleSet: MeasurementRuleSet,
): Promise<MeasurementRuleSet> {
  await authorizeTakeoffProject(internalActor(context), projectId, 'manage');
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ruleSet.id)
    ? ruleSet.id
    : crypto.randomUUID();
  const saved = await asServiceRoleWrite(context.db, () =>
    saveRuleSetRow(context.db, {
      id,
      organizationId: context.organizationId,
      projectId: ruleSet.scope === 'organization' || ruleSet.scope === 'default' ? null : projectId,
      name: ruleSet.name,
      scope: ruleSet.scope,
      version: ruleSet.version,
      rules: ruleSet.rules,
    }),
  );
  return {
    id: saved.id,
    name: saved.name,
    scope: saved.scope as MeasurementRuleSet['scope'],
    version: saved.version,
    rules: (saved.rules as MeasurementRuleSet['rules']) ?? [],
  };
}

export async function setAnalysisRuleSetUseCase(
  context: OrgContext,
  analysisId: string,
  ruleSetId: string,
  expectedRevision: number,
) {
  const analysis = await assertAnalysisAccess(internalActor(context), analysisId, 'manage');
  const bumped = await bumpAnalysisRevision(context.db, context.organizationId, analysisId, expectedRevision);
  if (bumped === null) takeoffRevisionConflict();
  const ruleSet = await findRuleSet(context.db, context.organizationId, ruleSetId);
  if (!ruleSet) throw new TakeoffError('not_found');
  if (ruleSet.projectId && ruleSet.projectId !== analysis.projectId) throw new TakeoffError('forbidden');
  await setAnalysisRuleSetId(context.db, context.organizationId, analysisId, ruleSetId);
  return getAnalysisViewUseCase(context, analysisId);
}

export async function listCatalogUseCase(context: OrgContext): Promise<CatalogType[]> {
  return listOrgCatalogUseCase(context);
}

export async function saveCatalogTypeUseCase(context: OrgContext, type: CatalogType): Promise<CatalogType> {
  return saveOrgCatalogTypeUseCase(context, type);
}

export async function createCatalogTypeUseCase(context: OrgContext, input: Parameters<typeof createOrgCatalogTypeUseCase>[1]) {
  return createOrgCatalogTypeUseCase(context, input);
}

export async function updateCatalogTypeUseCase(context: OrgContext, input: Parameters<typeof updateOrgCatalogTypeUseCase>[1]) {
  return updateOrgCatalogTypeUseCase(context, input);
}

export async function archiveCatalogTypeUseCase(context: OrgContext, input: Parameters<typeof archiveOrgCatalogTypeUseCase>[1]) {
  return archiveOrgCatalogTypeUseCase(context, input);
}

export async function requestExportUseCase(
  context: OrgContext,
  analysisId: string,
  kind: ExportKind,
): Promise<{ url: string; fileName: string }> {
  await assertAnalysisAccess(internalActor(context), analysisId, 'view');
  const path = kind === 'xlsx' ? 'xlsx' : kind;
  return { url: `/api/takeoff/export/${analysisId}?kind=${path}`, fileName: `takeoff-${analysisId}.${path === 'xlsx' ? 'xlsx' : 'pdf'}` };
}

export { externalActor };