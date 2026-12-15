import { and, desc, eq, inArray, max, ne, sql } from 'drizzle-orm';
import type { DbExecutor } from '@/shared/db/types';
import {
  takeoffAnalyses,
  takeoffApprovals,
  takeoffAreas,
  takeoffArtifacts,
  takeoffCatalogTypes,
  takeoffDesignOffices,
  takeoffDetections,
  takeoffEdits,
  takeoffFiles,
  takeoffJobs,
  takeoffLegendEntries,
  takeoffLinear,
  takeoffPlannerSymbolLibrary,
  takeoffPlannerSymbolLibraryAliases,
  takeoffLibraryMeanings,
  takeoffPlannerSymbolLibraryHistory,
  takeoffBoqTemplates,
  takeoffRuleSets,
  takeoffSheets,
  takeoffWarnings,
} from '@drizzle/schema';
import type { TakeoffEdit, WorkerDetection, WorkerLegendEntry, WorkerLinear, WorkerResult, WorkerSheet } from '../domain/contracts';
import { persistableWorkerJobStats } from '../domain/job-stats';
import { collectWorkerWarningsFromResult, warningRowPayload } from '../domain/worker-warnings';

export const TAKEOFF_CHUNK_BYTES = 4 * 1024 * 1024;
export const TAKEOFF_MAX_FILE_BYTES = 250 * 1024 * 1024;

const TAKEOFF_ARCHIVED_PREFIX = '[ARCHIVED] ';

export function isTakeoffArchivedAnalysisName(name: string): boolean {
  return name.startsWith(TAKEOFF_ARCHIVED_PREFIX);
}

export function takeoffArchivedDisplayName(name: string): string {
  return isTakeoffArchivedAnalysisName(name) ? name.slice(TAKEOFF_ARCHIVED_PREFIX.length) : name;
}

export function isTakeoffAnalysisArchived(row: { name: string; archivedAt?: Date | null }): boolean {
  return row.archivedAt != null || isTakeoffArchivedAnalysisName(row.name);
}

export async function listAnalysesForProject(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  options?: { includeArchived?: boolean },
) {
  const rows = await db
    .select()
    .from(takeoffAnalyses)
    .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.projectId, projectId)))
    .orderBy(desc(takeoffAnalyses.updatedAt));
  if (options?.includeArchived === true) return rows;
  return rows.filter((row) => !isTakeoffAnalysisArchived(row));
}

/** The newest unapproved unified takeoff in the project, so a second click reopens it. */
export async function findOpenUnifiedAnalysisId(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<string | null> {
  const rows = await db
    .select({
      id: takeoffAnalyses.id,
      name: takeoffAnalyses.name,
      approvedAt: takeoffAnalyses.approvedAt,
      archivedAt: takeoffAnalyses.archivedAt,
      updatedAt: takeoffAnalyses.updatedAt,
    })
    .from(takeoffEdits)
    .innerJoin(takeoffAnalyses, eq(takeoffAnalyses.id, takeoffEdits.analysisId))
    .where(
      and(
        eq(takeoffAnalyses.organizationId, organizationId),
        eq(takeoffAnalyses.projectId, projectId),
        sql`${takeoffEdits.op}->>'op' = 'set_unified_members'`,
      ),
    )
    .orderBy(desc(takeoffAnalyses.updatedAt));
  const open = rows.find((row) => row.approvedAt == null && !isTakeoffAnalysisArchived(row));
  return open?.id ?? null;
}

export async function updateAnalysisName(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
  name: string,
): Promise<void> {
  await db
    .update(takeoffAnalyses)
    .set({ name: name.trim(), updatedAt: new Date() })
    .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.id, analysisId)));
}

export async function setAnalysisArchived(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
  archived: boolean,
): Promise<void> {
  const [row] = await db
    .select({ name: takeoffAnalyses.name })
    .from(takeoffAnalyses)
    .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.id, analysisId)))
    .limit(1);
  if (!row) return;
  const display = takeoffArchivedDisplayName(row.name);
  await db
    .update(takeoffAnalyses)
    .set({
      name: display,
      archivedAt: archived ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.id, analysisId)));
}

export async function clearAnalysisApprovalPointer(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
): Promise<void> {
  await db
    .update(takeoffAnalyses)
    .set({ currentApprovalId: null, updatedAt: new Date() })
    .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.id, analysisId)));
}

export async function insertAnalysis(
  db: DbExecutor,
  row: typeof takeoffAnalyses.$inferInsert,
): Promise<typeof takeoffAnalyses.$inferSelect> {
  const values = Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined),
  ) as typeof takeoffAnalyses.$inferInsert;
  const [created] = await db.insert(takeoffAnalyses).values(values).returning();
  if (!created) throw new Error('insertAnalysis failed');
  return created;
}

/** Default office for a new analysis. Returns null when 0218 is not applied yet. */
const OFFICE_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function findDesignOffice(
  db: DbExecutor,
  organizationId: string,
  officeId: string,
): Promise<typeof takeoffDesignOffices.$inferSelect | null> {
  const key = officeId.trim();
  if (!key) return null;
  const [row] = await db
    .select()
    .from(takeoffDesignOffices)
    .where(
      and(
        eq(takeoffDesignOffices.organizationId, organizationId),
        OFFICE_ID_RE.test(key) ? eq(takeoffDesignOffices.id, key) : eq(takeoffDesignOffices.slug, key),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listBoqTemplateRows(db: DbExecutor, organizationId: string) {
  return db
    .select()
    .from(takeoffBoqTemplates)
    .where(
      and(eq(takeoffBoqTemplates.organizationId, organizationId), sql`${takeoffBoqTemplates.archivedAt} IS NULL`),
    )
    .orderBy(desc(takeoffBoqTemplates.version), desc(takeoffBoqTemplates.updatedAt));
}

export async function findBoqTemplateRow(
  db: DbExecutor,
  organizationId: string,
  templateId: string,
): Promise<typeof takeoffBoqTemplates.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(takeoffBoqTemplates)
    .where(and(eq(takeoffBoqTemplates.organizationId, organizationId), eq(takeoffBoqTemplates.id, templateId)))
    .limit(1);
  return row ?? null;
}

export async function saveBoqTemplateRow(
  db: DbExecutor,
  row: typeof takeoffBoqTemplates.$inferInsert,
): Promise<typeof takeoffBoqTemplates.$inferSelect> {
  const [saved] = await db
    .insert(takeoffBoqTemplates)
    .values({
      ...row,
      version: sql`(
        SELECT COALESCE(MAX(${takeoffBoqTemplates.version}), 0) + 1
        FROM ${takeoffBoqTemplates}
        WHERE ${takeoffBoqTemplates.organizationId} = ${row.organizationId}
          AND ${takeoffBoqTemplates.officeId} = ${row.officeId}
          AND ${takeoffBoqTemplates.name} = ${row.name}
      )`,
    })
    .returning();
  if (!saved) throw new Error('saveBoqTemplateRow failed');
  return saved;
}

export async function archiveBoqTemplateRow(
  db: DbExecutor,
  organizationId: string,
  templateId: string,
): Promise<void> {
  await db
    .update(takeoffBoqTemplates)
    .set({ archivedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(takeoffBoqTemplates.organizationId, organizationId),
        eq(takeoffBoqTemplates.id, templateId),
        sql`${takeoffBoqTemplates.archivedAt} IS NULL`,
      ),
    );
}

export async function findDefaultOfficeId(
  db: DbExecutor,
  organizationId: string,
): Promise<string | null> {
  try {
    const [row] = await db
      .select({ id: takeoffDesignOffices.id })
      .from(takeoffDesignOffices)
      .where(and(eq(takeoffDesignOffices.organizationId, organizationId), eq(takeoffDesignOffices.isDefault, true)))
      .limit(1);
    return row?.id ?? null;
  } catch {
    return null;
  }
}

export async function findAnalysis(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
): Promise<typeof takeoffAnalyses.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(takeoffAnalyses)
    .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.id, analysisId)))
    .limit(1);
  return row ?? null;
}

export async function deleteAnalysis(db: DbExecutor, organizationId: string, analysisId: string): Promise<void> {
  await db
    .delete(takeoffAnalyses)
    .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.id, analysisId)));
}

/** Binds a real office without touching detections, approvals, or quantities. */
export async function assignAnalysisConsultantRow(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
  expectedRevision: number,
  patch: { officeId: string; plannerKey: string; useLibrary: boolean },
): Promise<number | null> {
  const [row] = await db
    .update(takeoffAnalyses)
    .set({
      officeId: patch.officeId,
      plannerKey: patch.plannerKey,
      useLibrary: patch.useLibrary,
      revision: expectedRevision + 1,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(takeoffAnalyses.organizationId, organizationId),
        eq(takeoffAnalyses.id, analysisId),
        eq(takeoffAnalyses.revision, expectedRevision),
      ),
    )
    .returning({ revision: takeoffAnalyses.revision });
  return row?.revision ?? null;
}

export async function bumpAnalysisRevision(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
  expectedRevision: number,
): Promise<number | null> {
  const [row] = await db
    .update(takeoffAnalyses)
    .set({ revision: expectedRevision + 1, updatedAt: new Date() })
    .where(
      and(
        eq(takeoffAnalyses.organizationId, organizationId),
        eq(takeoffAnalyses.id, analysisId),
        eq(takeoffAnalyses.revision, expectedRevision),
      ),
    )
    .returning({ revision: takeoffAnalyses.revision });
  return row?.revision ?? null;
}

export async function listFilesForAnalysis(db: DbExecutor, organizationId: string, analysisId: string) {
  return db
    .select()
    .from(takeoffFiles)
    .where(and(eq(takeoffFiles.organizationId, organizationId), eq(takeoffFiles.analysisId, analysisId)));
}

/** Older analyses in the same project whose source file is the same DWG/PDF (name+size, or sha256). */
export async function listPriorSameSourceAnalysisIds(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  analysisId: string,
): Promise<string[]> {
  const currentFiles = await listFilesForAnalysis(db, organizationId, analysisId);
  if (currentFiles.length === 0) return [];
  const rows = await db
    .select({
      analysisId: takeoffFiles.analysisId,
      name: takeoffFiles.name,
      sizeBytes: takeoffFiles.sizeBytes,
      sha256: takeoffFiles.sha256,
      updatedAt: takeoffAnalyses.updatedAt,
    })
    .from(takeoffFiles)
    .innerJoin(takeoffAnalyses, eq(takeoffAnalyses.id, takeoffFiles.analysisId))
    .where(
      and(
        eq(takeoffFiles.organizationId, organizationId),
        eq(takeoffFiles.projectId, projectId),
        ne(takeoffFiles.analysisId, analysisId),
      ),
    )
    .orderBy(desc(takeoffAnalyses.updatedAt));
  const matched = new Set<string>();
  for (const row of rows) {
    const same = currentFiles.some((file) => {
      if (file.sha256 && row.sha256 && file.sha256 === row.sha256) return true;
      return file.name === row.name && file.sizeBytes === row.sizeBytes;
    });
    if (same) matched.add(row.analysisId);
  }
  return [...matched];
}

export async function insertFile(db: DbExecutor, row: typeof takeoffFiles.$inferInsert) {
  const [created] = await db.insert(takeoffFiles).values(row).returning();
  if (!created) throw new Error('insertFile failed');
  return created;
}

export async function findFile(db: DbExecutor, organizationId: string, fileId: string) {
  const [row] = await db
    .select()
    .from(takeoffFiles)
    .where(and(eq(takeoffFiles.organizationId, organizationId), eq(takeoffFiles.id, fileId)))
    .limit(1);
  return row ?? null;
}

export async function updateFileUpload(
  db: DbExecutor,
  organizationId: string,
  fileId: string,
  patch: Partial<typeof takeoffFiles.$inferInsert>,
) {
  await db
    .update(takeoffFiles)
    .set({ ...patch, updatedAt: new Date() })
    .where(and(eq(takeoffFiles.organizationId, organizationId), eq(takeoffFiles.id, fileId)));
}

export async function insertJob(db: DbExecutor, row: typeof takeoffJobs.$inferInsert) {
  const [created] = await db.insert(takeoffJobs).values(row).returning();
  if (!created) throw new Error('insertJob failed');
  return created;
}

export async function findJob(db: DbExecutor, organizationId: string, jobId: string) {
  const where = organizationId
    ? and(eq(takeoffJobs.organizationId, organizationId), eq(takeoffJobs.id, jobId))
    : eq(takeoffJobs.id, jobId);
  const [row] = await db.select().from(takeoffJobs).where(where).limit(1);
  return row ?? null;
}

export async function latestSuccessfulJob(db: DbExecutor, organizationId: string, analysisId: string) {
  const [row] = await db
    .select()
    .from(takeoffJobs)
    .where(
      and(
        eq(takeoffJobs.organizationId, organizationId),
        eq(takeoffJobs.analysisId, analysisId),
        sql`${takeoffJobs.status} IN ('succeeded', 'partial')`,
      ),
    )
    .orderBy(desc(takeoffJobs.finishedAt))
    .limit(1);
  return row ?? null;
}

export async function previousSuccessfulJob(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
  currentJobId: string,
) {
  const [row] = await db
    .select()
    .from(takeoffJobs)
    .where(
      and(
        eq(takeoffJobs.organizationId, organizationId),
        eq(takeoffJobs.analysisId, analysisId),
        ne(takeoffJobs.id, currentJobId),
        sql`${takeoffJobs.status} IN ('succeeded', 'partial')`,
      ),
    )
    .orderBy(desc(takeoffJobs.finishedAt))
    .limit(1);
  return row ?? null;
}

export async function listEdits(db: DbExecutor, organizationId: string, analysisId: string) {
  return db
    .select()
    .from(takeoffEdits)
    .where(and(eq(takeoffEdits.organizationId, organizationId), eq(takeoffEdits.analysisId, analysisId)))
    .orderBy(takeoffEdits.seq);
}

export async function nextEditSeq(db: DbExecutor, analysisId: string): Promise<number> {
  const [row] = await db
    .select({ m: max(takeoffEdits.seq) })
    .from(takeoffEdits)
    .where(eq(takeoffEdits.analysisId, analysisId));
  return (row?.m ?? 0) + 1;
}

export async function appendEdits(db: DbExecutor, rows: (typeof takeoffEdits.$inferInsert)[]) {
  if (rows.length === 0) return;
  await db.insert(takeoffEdits).values(rows);
}

export async function listLegendEntriesForJob(
  db: DbExecutor,
  organizationId: string,
  jobId: string,
): Promise<WorkerLegendEntry[]> {
  const rows = await db
    .select()
    .from(takeoffLegendEntries)
    .where(and(eq(takeoffLegendEntries.organizationId, organizationId), eq(takeoffLegendEntries.jobId, jobId)));
  return rows.map((r) => r.payload as unknown as WorkerLegendEntry);
}

export async function listDetectionsForJob(db: DbExecutor, organizationId: string, jobId: string): Promise<WorkerDetection[]> {
  const rows = await db
    .select()
    .from(takeoffDetections)
    .where(and(eq(takeoffDetections.organizationId, organizationId), eq(takeoffDetections.jobId, jobId)));
  return rows.map((r) => r.payload as unknown as WorkerDetection);
}

export async function listLinearForJob(db: DbExecutor, organizationId: string, jobId: string): Promise<WorkerLinear[]> {
  const rows = await db
    .select()
    .from(takeoffLinear)
    .where(and(eq(takeoffLinear.organizationId, organizationId), eq(takeoffLinear.jobId, jobId)));
  return rows.map((r) => r.payload as unknown as WorkerLinear);
}

export async function listSheetsForJob(db: DbExecutor, organizationId: string, jobId: string): Promise<WorkerSheet[]> {
  const rows = await db
    .select()
    .from(takeoffSheets)
    .where(and(eq(takeoffSheets.organizationId, organizationId), eq(takeoffSheets.jobId, jobId)));
  return rows.map((r) => r.payload as unknown as WorkerSheet);
}

export async function listWarningsForJob(db: DbExecutor, organizationId: string, jobId: string) {
  return db
    .select()
    .from(takeoffWarnings)
    .where(and(eq(takeoffWarnings.organizationId, organizationId), eq(takeoffWarnings.jobId, jobId)))
    .orderBy(takeoffWarnings.createdAt);
}

export async function listAreas(db: DbExecutor, organizationId: string, analysisId: string) {
  return db
    .select()
    .from(takeoffAreas)
    .where(and(eq(takeoffAreas.organizationId, organizationId), eq(takeoffAreas.analysisId, analysisId)));
}

export async function ingestWorkerResult(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
  analysisId: string,
  jobId: string,
  result: WorkerResult,
): Promise<{ alreadyIngested: boolean }> {
  const [job] = await db
    .select({ ingested: takeoffJobs.resultIngestedAt })
    .from(takeoffJobs)
    .where(and(eq(takeoffJobs.organizationId, organizationId), eq(takeoffJobs.id, jobId)))
    .limit(1);
  if (job?.ingested) return { alreadyIngested: true };

  await db.transaction(async (tx) => {
    await tx.execute(sql`set local role service_role`);
    const [again] = await tx
      .select({ ingested: takeoffJobs.resultIngestedAt })
      .from(takeoffJobs)
      .where(and(eq(takeoffJobs.organizationId, organizationId), eq(takeoffJobs.id, jobId)))
      .limit(1);
    if (again?.ingested) return;

    if (result.sheets.length > 0) {
      await tx.insert(takeoffSheets).values(
        result.sheets.map((s) => ({
          organizationId,
          projectId,
          jobId,
          analysisId,
          sheetKey: s.sheetKey,
          fileId: s.fileId,
          payload: s as unknown as Record<string, unknown>,
        })),
      );
    }
    if (result.detections.length > 0) {
      await tx.insert(takeoffDetections).values(
        result.detections.map((d) => ({
          organizationId,
          projectId,
          jobId,
          analysisId,
          detectionKey: d.id,
          sheetKey: d.sheetKey,
          payload: d as unknown as Record<string, unknown>,
        })),
      );
    }
    if (result.legend.length > 0) {
      const seen = new Set<string>();
      const legendRows: Array<typeof takeoffLegendEntries.$inferInsert> = [];
      for (const entry of result.legend) {
        if (!entry.key || seen.has(entry.key)) continue;
        seen.add(entry.key);
        legendRows.push({
          organizationId,
          projectId,
          jobId,
          entryKey: entry.key,
          payload: entry as unknown as Record<string, unknown>,
        });
      }
      if (legendRows.length > 0) {
        await tx.insert(takeoffLegendEntries).values(legendRows);
      }
    }
    if (result.linear.length > 0) {
      const seenLinear = new Set<string>();
      const linearRows: Array<typeof takeoffLinear.$inferInsert> = [];
      for (const item of result.linear) {
        if (!item.id || seenLinear.has(item.id)) continue;
        seenLinear.add(item.id);
        linearRows.push({
          organizationId,
          projectId,
          jobId,
          linearKey: item.id,
          payload: item as unknown as Record<string, unknown>,
        });
      }
      if (linearRows.length > 0) {
        await tx.insert(takeoffLinear).values(linearRows);
      }
    }

    await tx
      .delete(takeoffWarnings)
      .where(and(eq(takeoffWarnings.organizationId, organizationId), eq(takeoffWarnings.jobId, jobId)));
    const warningRows = collectWorkerWarningsFromResult(result);
    if (warningRows.length > 0) {
      await tx.insert(takeoffWarnings).values(
        warningRows.map((w) => ({
          organizationId,
          projectId,
          jobId,
          code: w.code,
          payload: warningRowPayload(w),
        })),
      );
    }

    await tx
      .update(takeoffJobs)
      .set({
        status: result.status === 'failed' ? 'failed' : result.status === 'partial' ? 'partial' : 'succeeded',
        stage: 'done',
        percent: 100,
        finishedAt: new Date(),
        resultIngestedAt: new Date(),
        resultStats: persistableWorkerJobStats(result),
        updatedAt: new Date(),
      })
      .where(and(eq(takeoffJobs.organizationId, organizationId), eq(takeoffJobs.id, jobId)));

    if (result.status !== 'failed') {
      await tx
        .update(takeoffAnalyses)
        .set({ status: 'in_review', updatedAt: new Date() })
        .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.id, analysisId)));
    } else {
      await tx
        .update(takeoffJobs)
        .set({ error: result.errors[0]?.message ?? 'failed', updatedAt: new Date() })
        .where(and(eq(takeoffJobs.organizationId, organizationId), eq(takeoffJobs.id, jobId)));
    }
  });

  return { alreadyIngested: false };
}

/** Result ingest failed after progress reached 100% — no partial sheet/detection rows. */
export async function markJobIngestFailed(
  db: DbExecutor,
  organizationId: string,
  jobId: string,
  error: string,
) {
  await db
    .update(takeoffJobs)
    .set({
      status: 'failed',
      stage: 'done',
      percent: 100,
      finishedAt: new Date(),
      error,
      updatedAt: new Date(),
    })
    .where(and(eq(takeoffJobs.organizationId, organizationId), eq(takeoffJobs.id, jobId)));
}

export async function updateJobProgress(
  db: DbExecutor,
  organizationId: string,
  jobId: string,
  patch: { stage: string; percent: number; message?: string | null; status?: string },
) {
  await db
    .update(takeoffJobs)
    .set({
      stage: patch.stage as (typeof takeoffJobs.$inferInsert)['stage'],
      percent: Math.round(patch.percent),
      message: patch.message ?? null,
      ...(patch.status ? { status: patch.status as (typeof takeoffJobs.$inferInsert)['status'] } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(takeoffJobs.organizationId, organizationId), eq(takeoffJobs.id, jobId)));
}

export async function markJobStarted(
  db: DbExecutor,
  organizationId: string,
  jobId: string,
  workerJobId: string,
) {
  await db
    .update(takeoffJobs)
    .set({
      status: 'running',
      workerJobId,
      startedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(and(eq(takeoffJobs.organizationId, organizationId), eq(takeoffJobs.id, jobId)));
}

export async function insertArtifact(db: DbExecutor, row: typeof takeoffArtifacts.$inferInsert) {
  const [created] = await db.insert(takeoffArtifacts).values(row).returning();
  if (!created) throw new Error('insertArtifact');
  return created;
}

export async function setAnalysisStatus(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
  status: (typeof takeoffAnalyses.$inferInsert)['status'],
  extra?: Partial<typeof takeoffAnalyses.$inferInsert>,
) {
  await db
    .update(takeoffAnalyses)
    .set({ status, ...extra, updatedAt: new Date() })
    .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.id, analysisId)));
}

export async function attachApprovalToAnalysis(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
  approvalId: string,
  approvedByUserId: string,
) {
  await db
    .update(takeoffAnalyses)
    .set({
      status: 'approved',
      currentApprovalId: approvalId,
      approvedAt: new Date(),
      approvedByUserId,
      updatedAt: new Date(),
    })
    .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.id, analysisId)));
}

export async function markLatestApprovalReopened(db: DbExecutor, organizationId: string, analysisId: string) {
  await db
    .update(takeoffApprovals)
    .set({ reopenedAt: new Date() })
    .where(
      and(
        eq(takeoffApprovals.organizationId, organizationId),
        eq(takeoffApprovals.analysisId, analysisId),
        sql`${takeoffApprovals.reopenedAt} IS NULL`,
      ),
    );
}

export async function insertApproval(db: DbExecutor, row: typeof takeoffApprovals.$inferInsert) {
  const [created] = await db.insert(takeoffApprovals).values(row).returning();
  if (!created) throw new Error('insertApproval');
  return created;
}

export async function findApproval(
  db: DbExecutor,
  organizationId: string,
  approvalId: string,
) {
  const [row] = await db
    .select()
    .from(takeoffApprovals)
    .where(and(eq(takeoffApprovals.organizationId, organizationId), eq(takeoffApprovals.id, approvalId)))
    .limit(1);
  return row ?? null;
}

export async function listApprovalsForAnalysis(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
) {
  return db
    .select({
      id: takeoffApprovals.id,
      approvedAt: takeoffApprovals.approvedAt,
      reopenedAt: takeoffApprovals.reopenedAt,
      ruleSetVersion: takeoffApprovals.ruleSetVersion,
    })
    .from(takeoffApprovals)
    .where(and(eq(takeoffApprovals.organizationId, organizationId), eq(takeoffApprovals.analysisId, analysisId)))
    .orderBy(desc(takeoffApprovals.approvedAt));
}

function geometryHashFromTemplate(template: Record<string, unknown> | null | undefined): string {
  const raw = template?.geometryHash;
  return typeof raw === 'string' && raw.trim().length >= 8 ? raw.trim() : '';
}

export async function upsertLibraryEntry(
  db: DbExecutor,
  row: typeof takeoffPlannerSymbolLibrary.$inferInsert,
) {
  const geometryHash = row.geometryHash?.trim() || geometryHashFromTemplate(row.template ?? null);
  const [saved] = await db
    .insert(takeoffPlannerSymbolLibrary)
    .values({
      ...row,
      geometryHash,
      verificationStatus: row.verificationStatus ?? 'unverified',
    })
    .onConflictDoUpdate({
      // Legacy unique remains the conflict target until 0221 AND deployed app+worker no longer use it.
      target: [
        takeoffPlannerSymbolLibrary.organizationId,
        takeoffPlannerSymbolLibrary.plannerKey,
        takeoffPlannerSymbolLibrary.signatureKind,
        takeoffPlannerSymbolLibrary.signature,
      ],
      set: {
        typeKey: row.typeKey,
        label: row.label ?? null,
        template: row.template ?? null,
        geometryHash,
        ...(row.officeId ? { officeId: row.officeId } : {}),
        updatedAt: new Date(),
      },
    })
    .returning();
  if (!saved) throw new Error('upsertLibraryEntry failed');
  return saved;
}

/** Insert a library row. A conflicting signature is left untouched and reported as null. */
export async function insertLibraryEntryIfAbsent(
  db: DbExecutor,
  row: typeof takeoffPlannerSymbolLibrary.$inferInsert,
) {
  const [saved] = await db
    .insert(takeoffPlannerSymbolLibrary)
    .values({
      ...row,
      geometryHash: row.geometryHash?.trim() || '',
      verificationStatus: row.verificationStatus ?? 'unverified',
    })
    .onConflictDoNothing({
      target: [
        takeoffPlannerSymbolLibrary.organizationId,
        takeoffPlannerSymbolLibrary.plannerKey,
        takeoffPlannerSymbolLibrary.signatureKind,
        takeoffPlannerSymbolLibrary.signature,
      ],
    })
    .returning();
  return saved ?? null;
}

export async function findLibraryEntryBySignature(
  db: DbExecutor,
  organizationId: string,
  plannerKey: string,
  signatureKind: string,
  signature: string,
) {
  const [row] = await db
    .select()
    .from(takeoffPlannerSymbolLibrary)
    .where(
      and(
        eq(takeoffPlannerSymbolLibrary.organizationId, organizationId),
        eq(takeoffPlannerSymbolLibrary.plannerKey, plannerKey),
        eq(takeoffPlannerSymbolLibrary.signatureKind, signatureKind as 'dwg-block'),
        eq(takeoffPlannerSymbolLibrary.signature, signature),
        sql`${takeoffPlannerSymbolLibrary.retiredAt} IS NULL`,
      ),
    )
    .limit(1);
  return row ?? null;
}

/** A non-electrical meaning. Never updates the parent type key or its verification. */
export async function upsertLibraryMeaning(
  db: DbExecutor,
  row: { organizationId: string; libraryEntryId: string; discipline: string; typeKey: string; verificationStatus?: string },
): Promise<void> {
  if (row.discipline === 'electrical') throw new Error('electrical meaning stays on the parent row');
  await db
    .insert(takeoffLibraryMeanings)
    .values({
      organizationId: row.organizationId,
      libraryEntryId: row.libraryEntryId,
      discipline: row.discipline,
      typeKey: row.typeKey,
      verificationStatus: row.verificationStatus ?? 'proposed',
    })
    .onConflictDoUpdate({
      target: [takeoffLibraryMeanings.libraryEntryId, takeoffLibraryMeanings.discipline],
      set: {
        typeKey: row.typeKey,
        verificationStatus: row.verificationStatus ?? 'proposed',
        version: sql`${takeoffLibraryMeanings.version} + 1`,
        updatedAt: new Date(),
      },
    });
}

export async function listLibraryMeanings(
  db: DbExecutor,
  organizationId: string,
  discipline: string,
) {
  return db
    .select({
      libraryEntryId: takeoffLibraryMeanings.libraryEntryId,
      discipline: takeoffLibraryMeanings.discipline,
      typeKey: takeoffLibraryMeanings.typeKey,
      verificationStatus: takeoffLibraryMeanings.verificationStatus,
    })
    .from(takeoffLibraryMeanings)
    .where(and(eq(takeoffLibraryMeanings.organizationId, organizationId), eq(takeoffLibraryMeanings.discipline, discipline)));
}

export async function deleteLibraryEntry(db: DbExecutor, organizationId: string, entryId: string): Promise<void> {
  await db
    .delete(takeoffPlannerSymbolLibrary)
    .where(and(eq(takeoffPlannerSymbolLibrary.organizationId, organizationId), eq(takeoffPlannerSymbolLibrary.id, entryId)));
}

export async function upsertCatalogType(
  db: DbExecutor,
  row: typeof takeoffCatalogTypes.$inferInsert,
) {
  const [saved] = await db
    .insert(takeoffCatalogTypes)
    .values(row)
    .onConflictDoUpdate({
      target: [takeoffCatalogTypes.organizationId, takeoffCatalogTypes.key],
      set: {
        payload: row.payload,
        archived: row.archived ?? false,
        nameNorm: row.nameNorm ?? '',
        updatedAt: new Date(),
      },
    })
    .returning();
  if (!saved) throw new Error('upsertCatalogType failed');
  return saved;
}

export async function findRuleSet(db: DbExecutor, organizationId: string, ruleSetId: string) {
  const [row] = await db
    .select()
    .from(takeoffRuleSets)
    .where(and(eq(takeoffRuleSets.organizationId, organizationId), eq(takeoffRuleSets.id, ruleSetId)))
    .limit(1);
  return row ?? null;
}

export async function saveRuleSetRow(
  db: DbExecutor,
  row: typeof takeoffRuleSets.$inferInsert,
) {
  const [saved] = await db
    .insert(takeoffRuleSets)
    .values(row)
    .onConflictDoUpdate({
      target: [takeoffRuleSets.id, takeoffRuleSets.organizationId],
      set: {
        name: row.name,
        scope: row.scope,
        projectId: row.projectId ?? null,
        analysisId: row.analysisId ?? null,
        rules: row.rules,
        version: row.version,
        updatedAt: new Date(),
      },
    })
    .returning();
  if (!saved) throw new Error('saveRuleSetRow failed');
  return saved;
}

export async function setAnalysisRuleSetId(
  db: DbExecutor,
  organizationId: string,
  analysisId: string,
  ruleSetId: string | null,
): Promise<void> {
  await db
    .update(takeoffAnalyses)
    .set({ ruleSetId, updatedAt: new Date() })
    .where(and(eq(takeoffAnalyses.organizationId, organizationId), eq(takeoffAnalyses.id, analysisId)));
}

export async function listActiveLibraryAliases(db: DbExecutor, organizationId: string, officeId: string, discipline = 'electrical') {
  return db
    .select({
      libraryEntryId: takeoffPlannerSymbolLibraryAliases.libraryEntryId,
      aliasKind: takeoffPlannerSymbolLibraryAliases.aliasKind,
      aliasValue: takeoffPlannerSymbolLibraryAliases.aliasValue,
    })
    .from(takeoffPlannerSymbolLibraryAliases)
    .where(
      and(
        eq(takeoffPlannerSymbolLibraryAliases.organizationId, organizationId),
        eq(takeoffPlannerSymbolLibraryAliases.officeId, officeId),
        eq(takeoffPlannerSymbolLibraryAliases.aliasKind, 'block_name'),
        eq(takeoffPlannerSymbolLibraryAliases.discipline, discipline),
        sql`${takeoffPlannerSymbolLibraryAliases.retiredAt} IS NULL`,
      ),
    );
}

export async function insertLibraryBlockAlias(
  db: DbExecutor,
  row: {
    organizationId: string;
    officeId: string;
    libraryEntryId: string;
    aliasValue: string;
    userId: string;
    discipline?: string;
  },
): Promise<'inserted' | 'exists' | 'conflict'> {
  const existing = await db
    .select({
      libraryEntryId: takeoffPlannerSymbolLibraryAliases.libraryEntryId,
    })
    .from(takeoffPlannerSymbolLibraryAliases)
    .where(
      and(
        eq(takeoffPlannerSymbolLibraryAliases.organizationId, row.organizationId),
        eq(takeoffPlannerSymbolLibraryAliases.officeId, row.officeId),
        eq(takeoffPlannerSymbolLibraryAliases.aliasKind, 'block_name'),
        eq(takeoffPlannerSymbolLibraryAliases.aliasValue, row.aliasValue),
        eq(takeoffPlannerSymbolLibraryAliases.discipline, row.discipline ?? 'electrical'),
        sql`${takeoffPlannerSymbolLibraryAliases.retiredAt} IS NULL`,
      ),
    );
  if (existing.length > 0) {
    return existing.every((item) => item.libraryEntryId === row.libraryEntryId) ? 'exists' : 'conflict';
  }
  await db.insert(takeoffPlannerSymbolLibraryAliases).values({
    organizationId: row.organizationId,
    officeId: row.officeId,
    libraryEntryId: row.libraryEntryId,
    aliasKind: 'block_name',
    aliasValue: row.aliasValue,
    discipline: row.discipline ?? 'electrical',
  });
  await insertLibraryHistory(db, {
    organizationId: row.organizationId,
    officeId: row.officeId,
    libraryEntryId: row.libraryEntryId,
    action: 'alias',
    payload: { aliasKind: 'block_name', aliasValue: row.aliasValue },
    createdByUserId: row.userId,
  });
  return 'inserted';
}

export async function listLibrary(db: DbExecutor, organizationId: string, plannerKey: string) {
  return db
    .select()
    .from(takeoffPlannerSymbolLibrary)
    .where(
      and(
        eq(takeoffPlannerSymbolLibrary.organizationId, organizationId),
        eq(takeoffPlannerSymbolLibrary.plannerKey, plannerKey),
        sql`${takeoffPlannerSymbolLibrary.retiredAt} IS NULL`,
      ),
    );
}

export async function listRuleSets(db: DbExecutor, organizationId: string, projectId: string) {
  return db
    .select()
    .from(takeoffRuleSets)
    .where(
      and(
        eq(takeoffRuleSets.organizationId, organizationId),
        sql`(${takeoffRuleSets.projectId} IS NULL OR ${takeoffRuleSets.projectId} = ${projectId})`,
      ),
    );
}

export async function listCatalogOverrides(db: DbExecutor, organizationId: string) {
  return db.select().from(takeoffCatalogTypes).where(eq(takeoffCatalogTypes.organizationId, organizationId));
}

export async function findArtifact(db: DbExecutor, organizationId: string, artifactId: string) {
  const [row] = await db
    .select()
    .from(takeoffArtifacts)
    .where(and(eq(takeoffArtifacts.organizationId, organizationId), eq(takeoffArtifacts.id, artifactId)))
    .limit(1);
  return row ?? null;
}

export async function findArtifactByJobAndName(db: DbExecutor, organizationId: string, jobId: string, name: string) {
  const [row] = await db
    .select()
    .from(takeoffArtifacts)
    .where(
      and(
        eq(takeoffArtifacts.organizationId, organizationId),
        eq(takeoffArtifacts.jobId, jobId),
        eq(takeoffArtifacts.name, name),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function listArtifactsForJob(db: DbExecutor, organizationId: string, jobId: string) {
  return db
    .select()
    .from(takeoffArtifacts)
    .where(and(eq(takeoffArtifacts.organizationId, organizationId), eq(takeoffArtifacts.jobId, jobId)));
}

export function editsFromRows(rows: { op: unknown }[]): TakeoffEdit[] {
  return rows.map((r) => r.op as TakeoffEdit);
}

export async function findOfficeIdByPlannerKey(
  db: DbExecutor,
  organizationId: string,
  plannerKey: string,
): Promise<string | null> {
  try {
    const [row] = await db
      .select({ id: takeoffDesignOffices.id })
      .from(takeoffDesignOffices)
      .where(and(eq(takeoffDesignOffices.organizationId, organizationId), eq(takeoffDesignOffices.slug, plannerKey)))
      .limit(1);
    return row?.id ?? null;
  } catch {
    return null;
  }
}

export async function listDesignOffices(db: DbExecutor, organizationId: string) {
  try {
    return await db
      .select()
      .from(takeoffDesignOffices)
      .where(eq(takeoffDesignOffices.organizationId, organizationId))
      .orderBy(desc(takeoffDesignOffices.isDefault), desc(takeoffDesignOffices.updatedAt));
  } catch {
    return [];
  }
}

export async function insertDesignOffice(
  db: DbExecutor,
  row: {
    organizationId: string;
    name: string;
    slug: string;
    isDefault: boolean;
    createdByUserId?: string | null;
  },
): Promise<typeof takeoffDesignOffices.$inferSelect> {
  const [created] = await db.insert(takeoffDesignOffices).values(row).returning();
  if (!created) throw new Error('insertDesignOffice failed');
  return created;
}

export async function updateDesignOfficeName(
  db: DbExecutor,
  organizationId: string,
  officeId: string,
  name: string,
): Promise<typeof takeoffDesignOffices.$inferSelect | null> {
  const [row] = await db
    .update(takeoffDesignOffices)
    .set({ name, updatedAt: new Date() })
    .where(and(eq(takeoffDesignOffices.organizationId, organizationId), eq(takeoffDesignOffices.id, officeId)))
    .returning();
  return row ?? null;
}

export async function setDefaultDesignOffice(
  db: DbExecutor,
  organizationId: string,
  officeId: string,
): Promise<typeof takeoffDesignOffices.$inferSelect | null> {
  await db
    .update(takeoffDesignOffices)
    .set({ isDefault: false, updatedAt: new Date() })
    .where(and(eq(takeoffDesignOffices.organizationId, organizationId), eq(takeoffDesignOffices.isDefault, true)));
  const [row] = await db
    .update(takeoffDesignOffices)
    .set({ isDefault: true, updatedAt: new Date() })
    .where(and(eq(takeoffDesignOffices.organizationId, organizationId), eq(takeoffDesignOffices.id, officeId)))
    .returning();
  return row ?? null;
}

/** Open (or reuse) the design office for a planner key. Never creates slug `unknown`. */
export async function ensureDesignOfficeForPlannerKey(
  db: DbExecutor,
  organizationId: string,
  plannerKey: string,
  createdByUserId?: string | null,
): Promise<string | null> {
  const slug = plannerKey.trim();
  if (!slug || slug === 'unknown') return null;
  const existing = await findOfficeIdByPlannerKey(db, organizationId, slug);
  if (existing) return existing;
  const defaultId = await findDefaultOfficeId(db, organizationId);
  try {
    const [row] = await db
      .insert(takeoffDesignOffices)
      .values({
        organizationId,
        name: slug,
        slug,
        isDefault: defaultId == null,
        createdByUserId: createdByUserId ?? null,
      })
      .returning({ id: takeoffDesignOffices.id });
    return row?.id ?? null;
  } catch {
    return (await findOfficeIdByPlannerKey(db, organizationId, slug)) ?? defaultId;
  }
}

export async function attachPlannerLibraryOfficeId(
  db: DbExecutor,
  organizationId: string,
  plannerKey: string,
  officeId: string,
): Promise<void> {
  await db
    .update(takeoffPlannerSymbolLibrary)
    .set({ officeId, updatedAt: new Date() })
    .where(
      and(
        eq(takeoffPlannerSymbolLibrary.organizationId, organizationId),
        eq(takeoffPlannerSymbolLibrary.plannerKey, plannerKey),
        sql`${takeoffPlannerSymbolLibrary.officeId} IS NULL`,
        sql`${takeoffPlannerSymbolLibrary.retiredAt} IS NULL`,
      ),
    );
}

export async function listLibraryEntriesByIds(db: DbExecutor, organizationId: string, entryIds: readonly string[]) {
  if (entryIds.length === 0) return [];
  return db
    .select()
    .from(takeoffPlannerSymbolLibrary)
    .where(and(eq(takeoffPlannerSymbolLibrary.organizationId, organizationId), inArray(takeoffPlannerSymbolLibrary.id, [...entryIds])));
}

export async function verifyLibraryEntries(
  db: DbExecutor,
  input: {
    organizationId: string;
    entryId: string;
    mode: 'verify' | 'reject';
    userId: string;
  },
): Promise<boolean> {
  if (input.mode === 'verify') {
    const updated = await db
      .update(takeoffPlannerSymbolLibrary)
      .set({
        verificationStatus: 'verified',
        verifiedByUserId: input.userId,
        verifiedAt: new Date(),
        // 0218 CHECK: standalone library_import has no analysis/job FK. The row
        // kind becomes manual so verify can persist; original kind + file stay in
        // template.learnedFromKindOriginal / template.importSource and history.
        template: sql`(COALESCE(${takeoffPlannerSymbolLibrary.template}, '{}'::jsonb) || jsonb_build_object(
          'learnedFromKindOriginal', ${takeoffPlannerSymbolLibrary.learnedFromKind}
        ))`,
        learnedFromKind: sql`(CASE
          WHEN learned_from_kind = 'backfill' THEN 'manual'
          WHEN learned_from_kind = 'library_import'
            AND learned_from_analysis_id IS NULL
            AND learned_from_job_id IS NULL THEN 'manual'
          ELSE learned_from_kind
        END)`,
        updatedAt: new Date(),
        version: sql`${takeoffPlannerSymbolLibrary.version} + 1`,
      })
      .where(
        and(
          eq(takeoffPlannerSymbolLibrary.organizationId, input.organizationId),
          eq(takeoffPlannerSymbolLibrary.id, input.entryId),
          sql`${takeoffPlannerSymbolLibrary.retiredAt} IS NULL`,
          sql`${takeoffPlannerSymbolLibrary.verificationStatus} IN ('proposed', 'unverified')`,
          sql`char_length(${takeoffPlannerSymbolLibrary.geometryHash}) >= 8`,
          sql`${takeoffPlannerSymbolLibrary.officeId} IS NOT NULL`,
          sql`${takeoffPlannerSymbolLibrary.attrPresence} IN ('not_applicable', 'absent', 'present')`,
          sql`${takeoffPlannerSymbolLibrary.dynamicPresence} IN ('not_applicable', 'absent', 'present')`,
          sql`${takeoffPlannerSymbolLibrary.officeId} NOT IN (
            SELECT id FROM takeoff_design_offices
            WHERE organization_id = ${input.organizationId}
              AND slug = 'unknown'
          )`,
          sql`char_length(btrim(${takeoffPlannerSymbolLibrary.typeKey})) > 0`,
          sql`${takeoffPlannerSymbolLibrary.typeKey} <> 'unknown.unclassified'`,
        ),
      )
      .returning({ id: takeoffPlannerSymbolLibrary.id });
    return updated.length > 0;
  }
  const updated = await db
    .update(takeoffPlannerSymbolLibrary)
    .set({ retiredAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(takeoffPlannerSymbolLibrary.organizationId, input.organizationId),
        eq(takeoffPlannerSymbolLibrary.id, input.entryId),
        sql`${takeoffPlannerSymbolLibrary.retiredAt} IS NULL`,
        sql`${takeoffPlannerSymbolLibrary.verificationStatus} IN ('proposed', 'unverified')`,
      ),
    )
    .returning({ id: takeoffPlannerSymbolLibrary.id });
  return updated.length > 0;
}

export async function assignLibraryEntryType(
  db: DbExecutor,
  input: {
    organizationId: string;
    entryId: string;
    typeKey: string;
    label?: string | null;
    stripVerify: boolean;
  },
): Promise<boolean> {
  const updated = await db
    .update(takeoffPlannerSymbolLibrary)
    .set({
      typeKey: input.typeKey,
      ...(input.label != null ? { label: input.label } : {}),
      updatedAt: new Date(),
      version: sql`${takeoffPlannerSymbolLibrary.version} + 1`,
      ...(input.stripVerify
        ? {
            verificationStatus: 'proposed' as const,
            verifiedAt: null,
            verifiedByUserId: null,
          }
        : {}),
    })
    .where(
      and(
        eq(takeoffPlannerSymbolLibrary.organizationId, input.organizationId),
        eq(takeoffPlannerSymbolLibrary.id, input.entryId),
        sql`${takeoffPlannerSymbolLibrary.retiredAt} IS NULL`,
      ),
    )
    .returning({ id: takeoffPlannerSymbolLibrary.id });
  return updated.length > 0;
}

export async function listLibraryHistory(db: DbExecutor, organizationId: string, entryId: string) {
  return db
    .select()
    .from(takeoffPlannerSymbolLibraryHistory)
    .where(
      and(
        eq(takeoffPlannerSymbolLibraryHistory.organizationId, organizationId),
        eq(takeoffPlannerSymbolLibraryHistory.libraryEntryId, entryId),
      ),
    )
    .orderBy(desc(takeoffPlannerSymbolLibraryHistory.createdAt));
}

export async function insertLibraryHistory(
  db: DbExecutor,
  row: typeof takeoffPlannerSymbolLibraryHistory.$inferInsert,
): Promise<void> {
  try {
    await db.insert(takeoffPlannerSymbolLibraryHistory).values(row);
  } catch {
    /* history table may be absent until 0219 is applied */
  }
}