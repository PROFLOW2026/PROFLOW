/**
 * Final acceptance regression on isolated W5 Postgres.
 * Opens the existing Path A analysis without rewriting its first approval.
 * Fake worker for library/0222/explicit merge. Real DWG uses isolated Worker 8766.
 */
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  assignLibraryTypesUseCase,
  bulkVerifyLibraryUseCase,
} from '@/modules/electrical-takeoff/application/library-import';
import {
  compareApprovalBoqUseCase,
  listAnalysisApprovalsUseCase,
} from '@/modules/electrical-takeoff/application/approval-revisions';
import { buildExportBytesForOrgContext } from '@/modules/electrical-takeoff/application/export-download';
import { handleTakeoffChunk, resetChunkBuffersForTests } from '@/modules/electrical-takeoff/application/chunk-upload';
import { applyWorkerResult } from '@/modules/electrical-takeoff/application/worker-callbacks';
import {
  applyEditsUseCase,
  approveAnalysisUseCase,
  beginFileUploadUseCase,
  createAnalysisUseCase,
  getAnalysisViewUseCase,
  listLibraryUseCase,
  startAnalysisUseCase,
} from '@/modules/electrical-takeoff/application/use-cases';
import { findJob, insertJob } from '@/modules/electrical-takeoff/data/takeoff.repository';
import {
  TAKEOFF_CONTRACT_VERSION,
  type WorkerDetection,
  type WorkerResult,
} from '@/modules/electrical-takeoff/domain/contracts';
import { stampLibraryEntryIds } from '@/modules/electrical-takeoff/domain/library-approval-snapshot';
import { deriveAutomaticWorkerPairing } from '@/modules/electrical-takeoff/domain/worker-job-pairing';
import {
  createInMemoryTakeoffFileStore,
  setFakeWorkerDbForTests,
  setTakeoffFileStoreForTests,
} from '@/modules/electrical-takeoff/server';
import { resolveOrgContext } from '@/modules/tenancy';
import { createProjectAs } from '../../setup/dg-fixtures';
import {
  ISOLATED_W5_ORG_ID,
  ISOLATED_W5_OWNER_ID,
  ISOLATED_W5_PIR_ENTRY_ID,
  ISOLATED_W5_PIR_HASH,
  ISOLATED_W5_PIR_SIGNATURE,
  ISOLATED_W5_PIR_TYPE,
  ISOLATED_W5_PLANNER,
  isolatedW5Reachable,
  openIsolatedW5Database,
} from '../../setup/isolated-w5-postgres';
import type { TestDatabase } from '../../setup/database';

const EVIDENCE_DIR = path.resolve(
  process.cwd(),
  'docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30',
);
const TEST_MARK = '[TEST-ACCEPT]';
const PATH_A_ANALYSIS_ID = '2d673775-b583-4513-a3e3-005dbaaa5d10';
const PATH_A_PROJECT_ID = '8080f94e-e5f3-4aca-a9ae-8334bb1f72eb';
const PATH_A_FIRST_APPROVAL_ID = '352bca2d-974a-4775-a245-33d381018a33';
const DWG_PATH = path.resolve(process.cwd(), 'tmp-3096-el/3643-EL - Standard/3643-EL.dwg');
const WORKER_URL = 'http://127.0.0.1:8766';
const PROD_URL = 'http://127.0.0.1:8765';

process.env.TAKEOFF_WORKER_SECRET = process.env.TAKEOFF_WORKER_SECRET ?? 'e2e-takeoff-worker-secret-32chars!!';
process.env.TAKEOFF_FILE_STORE = process.env.TAKEOFF_FILE_STORE ?? 'memory';
process.env.TAKEOFF_FORCE_PERSISTENT = '1';

const store = createInMemoryTakeoffFileStore();
const evidence: Record<string, unknown> = {};
let database: TestDatabase;
let reachable = false;

function writeEvidence(step: string, payload: unknown) {
  mkdirSync(EVIDENCE_DIR, { recursive: true });
  writeFileSync(
    path.join(EVIDENCE_DIR, `regression-${step}.json`),
    JSON.stringify({ testData: true, notGt: true, mark: TEST_MARK, atIso: new Date().toISOString(), payload }, null, 2),
  );
}

function pirMark(fileId: string, id: string, overrides: Partial<WorkerDetection> = {}): WorkerDetection {
  return {
    id,
    sheetKey: 'p1',
    fileId,
    source: 'dwg',
    x: 40,
    y: 40,
    w: 12,
    h: 12,
    signature: ISOLATED_W5_PIR_SIGNATURE,
    signatureKind: 'dwg-block',
    rawClass: 'PIR',
    blockName: 'PIR',
    geometryHash: ISOLATED_W5_PIR_HASH,
    typeKey: ISOLATED_W5_PIR_TYPE,
    classifiedBy: 'library',
    confidence: 'high',
    reasons: [],
    ...overrides,
  };
}

const isolatedAvailable = await isolatedW5Reachable();

describe.skipIf(!isolatedAvailable)('EXLFY acceptance regression isolated W5', () => {
  beforeAll(async () => {
    reachable = isolatedAvailable;
    database = openIsolatedW5Database();
    resetChunkBuffersForTests();
    setTakeoffFileStoreForTests(store);
    process.env.TAKEOFF_USE_FAKE_WORKER = '1';
    await database.asService(async (db) => setFakeWorkerDbForTests(db));
  });

  afterAll(async () => {
    setFakeWorkerDbForTests(null);
    writeEvidence('00-summary', evidence);
    await database?.close().catch(() => undefined);
  });

  it('connects to isolated Postgres', async () => {
    expect(reachable).toBe(true);
  });

  it('opens the old Path A analysis without changing the first approval', async () => {
    const opened = await database.asUser(ISOLATED_W5_OWNER_ID, async (tx) => {
      const ctx = await resolveOrgContext(tx, {
        userId: ISOLATED_W5_OWNER_ID,
        organizationId: ISOLATED_W5_ORG_ID,
        locale: 'he',
      });
      const view = await getAnalysisViewUseCase(ctx, PATH_A_ANALYSIS_ID);
      const approvals = await listAnalysisApprovalsUseCase(ctx, PATH_A_ANALYSIS_ID);
      const first = approvals.find((row) => row.id === PATH_A_FIRST_APPROVAL_ID) ?? approvals[0];
      const latest = approvals[0];
      const compared =
        first && latest && first.id !== latest.id
          ? await compareApprovalBoqUseCase(ctx, PATH_A_ANALYSIS_ID, first.id, latest.id)
          : [];
      const exported = await buildExportBytesForOrgContext(ctx, PATH_A_ANALYSIS_ID, 'xlsx');
      const pdf = await buildExportBytesForOrgContext(ctx, PATH_A_ANALYSIS_ID, 'boq-pdf');
      return {
        status: view.summary.status,
        detectionCount: view.detections.length,
        classificationKept: view.detections.some((row) => row.typeKey === ISOLATED_W5_PIR_TYPE),
        editsKept: (view.appliedEdits?.length ?? 0) > 0 || view.detections.some((row) => row.status === 'confirmed'),
        approvalCount: approvals.length,
        firstApprovalId: first?.id ?? null,
        firstStillListed: approvals.some((row) => row.id === PATH_A_FIRST_APPROVAL_ID),
        qtyChanged: compared.length,
        xlsxBytes: exported.bytes.byteLength,
        pdfMagic: String.fromCharCode(...pdf.bytes.slice(0, 4)),
      };
    });
    expect(opened.firstStillListed).toBe(true);
    expect(opened.classificationKept).toBe(true);
    expect(opened.xlsxBytes).toBeGreaterThan(32);
    expect(opened.pdfMagic).toBe('%PDF');
    evidence.oldAnalysis = opened;
    writeEvidence('01-old-analysis', opened);
  });

  it('keeps a verified consultant library row and classifies from it', async () => {
    const result = await database.asUser(ISOLATED_W5_OWNER_ID, async (tx) => {
      const ctx = await resolveOrgContext(tx, {
        userId: ISOLATED_W5_OWNER_ID,
        organizationId: ISOLATED_W5_ORG_ID,
        locale: 'he',
      });
      const assigned = await assignLibraryTypesUseCase(ctx, [ISOLATED_W5_PIR_ENTRY_ID], ISOLATED_W5_PIR_TYPE);
      const verified = await bulkVerifyLibraryUseCase(ctx, [ISOLATED_W5_PIR_ENTRY_ID]);
      const library = await listLibraryUseCase(ctx, ISOLATED_W5_PLANNER);
      const pir = library.find((row) => row.id === ISOLATED_W5_PIR_ENTRY_ID);
      return {
        assigned,
        verified,
        typeKey: pir?.typeKey,
        verificationStatus: pir?.verificationStatus,
        signature: pir?.signature,
        geometryHash: pir?.geometryHash,
      };
    });
    expect(result.typeKey).toBe(ISOLATED_W5_PIR_TYPE);
    expect(result.signature).toBe(ISOLATED_W5_PIR_SIGNATURE);
    expect(result.geometryHash).toBe(ISOLATED_W5_PIR_HASH);
    evidence.library = result;
    writeEvidence('02-library', result);
  });

  it('keeps automatic pairing empty and records an explicit pair', async () => {
    expect(deriveAutomaticWorkerPairing([])).toEqual([]);
    const created = await database.asUser(ISOLATED_W5_OWNER_ID, async (tx) => {
      const ctx = await resolveOrgContext(tx, {
        userId: ISOLATED_W5_OWNER_ID,
        organizationId: ISOLATED_W5_ORG_ID,
        locale: 'he',
      });
      const analysis = await createAnalysisUseCase(ctx, PATH_A_PROJECT_ID, {
        name: `${TEST_MARK} explicit merge`,
        plannerKey: ISOLATED_W5_PLANNER,
      });
      const pdfBytes = new Uint8Array(Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(24)]));
      const dwgBytes = readFileSync(DWG_PATH).subarray(0, 32);
      const pdf = await beginFileUploadUseCase(ctx, analysis.id, { name: 'plan.pdf', sizeBytes: pdfBytes.byteLength, kind: 'pdf' });
      const dwg = await beginFileUploadUseCase(ctx, analysis.id, { name: 'plan.dwg', sizeBytes: dwgBytes.byteLength, kind: 'dwg' });
      await handleTakeoffChunk({
        db: ctx.db,
        store,
        organizationId: ISOLATED_W5_ORG_ID,
        projectId: PATH_A_PROJECT_ID,
        fileId: pdf.fileId,
        kind: 'pdf',
        offset: 0,
        totalBytes: pdfBytes.byteLength,
        sessionRaw: null,
        bytes: pdfBytes,
      });
      await handleTakeoffChunk({
        db: ctx.db,
        store,
        organizationId: ISOLATED_W5_ORG_ID,
        projectId: PATH_A_PROJECT_ID,
        fileId: dwg.fileId,
        kind: 'dwg',
        offset: 0,
        totalBytes: dwgBytes.byteLength,
        sessionRaw: null,
        bytes: dwgBytes,
      });
      const started = await startAnalysisUseCase(ctx, analysis.id, {
        fileIds: [pdf.fileId, dwg.fileId],
        pairing: [{ pdfFileId: pdf.fileId, dwgFileId: dwg.fileId }],
      });
      const job = await findJob(ctx.db, ISOLATED_W5_ORG_ID, started.jobId);
      const request = job?.requestJson as { pairing?: { pdfFileId: string; dwgFileId: string }[] };
      return { analysisId: analysis.id, pairing: request?.pairing ?? [] };
    });
    expect(created.pairing).toEqual([{ pdfFileId: expect.any(String), dwgFileId: expect.any(String) }]);
    expect(created.pairing).toHaveLength(1);
    evidence.explicitMerge = created;
    writeEvidence('03-explicit-merge', created);
  });

  it('allows 0222 library-use approval with libraryEntryId and keeps the first Path A approval', async () => {
    const projectId = await createProjectAs(database, ISOLATED_W5_OWNER_ID, ISOLATED_W5_ORG_ID, `${TEST_MARK} 0222`);
    const result = await database.asUser(ISOLATED_W5_OWNER_ID, async (tx) => {
      const ctx = await resolveOrgContext(tx, {
        userId: ISOLATED_W5_OWNER_ID,
        organizationId: ISOLATED_W5_ORG_ID,
        locale: 'he',
      });
      const analysis = await createAnalysisUseCase(ctx, projectId, {
        name: `${TEST_MARK} 0222 library use`,
        plannerKey: ISOLATED_W5_PLANNER,
      });
      const upload = await beginFileUploadUseCase(ctx, analysis.id, { name: 'lib.dwg', sizeBytes: 8, kind: 'dwg' });
      const job = await insertJob(tx, {
        organizationId: ISOLATED_W5_ORG_ID,
        projectId,
        analysisId: analysis.id,
        status: 'running',
      });
      const resultPayload: WorkerResult = {
        contractVersion: TAKEOFF_CONTRACT_VERSION,
        jobId: job.id,
        status: 'succeeded',
        startedAtIso: new Date().toISOString(),
        finishedAtIso: new Date().toISOString(),
        engineVersions: { workerBuild: 'test-accept' },
        sheets: [
          {
            sheetKey: 'p1',
            fileId: upload.fileId,
            name: 'p1',
            kind: 'dwg_layout',
            index: 0,
            widthPx: 100,
            heightPx: 100,
            previewArtifact: null,
            analyzed: 'full',
            scale: { ratio: 1, metersPerPreviewPx: 0.01, verified: true, source: 'insunits' },
            xrefsMissing: [],
            hiddenByLayers: 0,
          },
        ],
        detections: [pirMark(upload.fileId, 'p1#1')],
        linear: [],
        legend: [],
        warnings: [],
        errors: [],
        stats: { detection_count: 1 },
        conversionIntegrity: 'ok',
        conversionDropCount: 0,
      };
      await applyWorkerResult(tx, job.id, resultPayload);
      const view = await getAnalysisViewUseCase(ctx, analysis.id);
      const confirmed = await applyEditsUseCase(
        ctx,
        analysis.id,
        [
          { op: 'confirm', detectionIds: view.detections.map((row) => row.id) },
          { op: 'confirm_plan_review', confirmed: true },
        ],
        view.summary.revision,
      );
      const approved = await approveAnalysisUseCase(ctx, analysis.id, confirmed.summary.revision);
      const pathA = await listAnalysisApprovalsUseCase(ctx, PATH_A_ANALYSIS_ID);
      const library = await listLibraryUseCase(ctx, ISOLATED_W5_PLANNER);
      const stamped = stampLibraryEntryIds(approved.detections, library);
      return {
        status: approved.summary.status,
        firstPathAStillListed: pathA.some((row) => row.id === PATH_A_FIRST_APPROVAL_ID),
        classifiedBy: approved.detections.find((row) => row.id === 'p1#1')?.classifiedBy,
        libraryEntryId: stamped.find((row) => row.id === 'p1#1')?.libraryEntryId,
      };
    });
    expect(result.status).toBe('approved');
    expect(result.firstPathAStillListed).toBe(true);
    expect(result.classifiedBy).toBe('library');
    expect(result.libraryEntryId).toBe(ISOLATED_W5_PIR_ENTRY_ID);
    evidence.library0222 = result;
    writeEvidence('04-0222', result);
  });

  it('runs a regular project DWG on isolated Worker 8766', async ({ skip }) => {
    expect(existsSync(DWG_PATH)).toBe(true);
    let isolated: Response;
    try {
      isolated = await fetch(`${WORKER_URL}/healthz`, { signal: AbortSignal.timeout(2000) });
    } catch {
      skip();
      return;
    }
    if (!isolated.ok) {
      skip();
      return;
    }
    const prod = await fetch(`${PROD_URL}/healthz`);
    expect(isolated.ok).toBe(true);
    expect(prod.ok).toBe(true);
    const isolatedBody = (await isolated.json()) as { workerBuild?: string };
    const prodBody = (await prod.json()) as { workerBuild?: string };
    expect(isolatedBody.workerBuild).not.toBe(prodBody.workerBuild);

    const dwgBytes = readFileSync(DWG_PATH);
    const fileServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(dwgBytes.byteLength) });
      res.end(dwgBytes);
    });
    const callbackServer = createServer((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"ok":true}');
    });
    await new Promise<void>((resolve) => fileServer.listen(18791, '0.0.0.0', () => resolve()));
    await new Promise<void>((resolve) => callbackServer.listen(18792, '0.0.0.0', () => resolve()));
    const secret = process.env.TAKEOFF_WORKER_SECRET ?? 'e2e-takeoff-worker-secret-32chars!!';
    try {
      const projectId = await createProjectAs(database, ISOLATED_W5_OWNER_ID, ISOLATED_W5_ORG_ID, `${TEST_MARK} 3643`);
      const created = await database.asUser(ISOLATED_W5_OWNER_ID, async (tx) => {
        const ctx = await resolveOrgContext(tx, {
          userId: ISOLATED_W5_OWNER_ID,
          organizationId: ISOLATED_W5_ORG_ID,
          locale: 'he',
        });
        const analysis = await createAnalysisUseCase(ctx, projectId, {
          name: `${TEST_MARK} regular 3643 DWG`,
          plannerKey: ISOLATED_W5_PLANNER,
        });
        const upload = await beginFileUploadUseCase(ctx, analysis.id, {
          name: '3643-EL.dwg',
          sizeBytes: dwgBytes.byteLength,
          kind: 'dwg',
        });
        const chunk = await handleTakeoffChunk({
          db: ctx.db,
          store,
          organizationId: ISOLATED_W5_ORG_ID,
          projectId,
          fileId: upload.fileId,
          kind: 'dwg',
          offset: 0,
          totalBytes: dwgBytes.byteLength,
          sessionRaw: null,
          bytes: dwgBytes,
        });
        const job = await insertJob(tx, {
          organizationId: ISOLATED_W5_ORG_ID,
          projectId,
          analysisId: analysis.id,
          status: 'running',
        });
        return { analysisId: analysis.id, fileId: upload.fileId, jobId: job.id, chunkDone: chunk.done };
      });
      expect(created.chunkDone).toBe(true);
      const posted = await fetch(`${WORKER_URL}/v1/jobs`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-takeoff-secret': secret },
        body: JSON.stringify({
          contractVersion: TAKEOFF_CONTRACT_VERSION,
          jobId: created.jobId,
          plannerKey: ISOLATED_W5_PLANNER,
          files: [
            {
              fileId: created.fileId,
              name: '3643-EL.dwg',
              kind: 'dwg',
              sizeBytes: dwgBytes.byteLength,
              downloadUrl: 'http://host.docker.internal:18791/3643-EL.dwg',
            },
          ],
          pairing: [],
          options: {
            purpose: 'analysis',
            renderPreview: false,
            dwgRenderPreview: false,
            useAi: false,
            resolveXrefByAnchor: false,
          },
          catalog: [],
          symbolLibrary: [],
          callback: {
            progressUrl: 'http://host.docker.internal:18792/progress',
            resultUrl: 'http://host.docker.internal:18792/result',
            artifactUrl: 'http://host.docker.internal:18792/artifact',
            token: secret,
          },
        }),
      });
      expect(posted.ok, `worker dispatch ${posted.status}`).toBe(true);
      let result: WorkerResult | null = null;
      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline && !result) {
        const get = await fetch(`${WORKER_URL}/v1/jobs/${created.jobId}`, { headers: { 'x-takeoff-secret': secret } });
        if (get.ok) {
          const body = (await get.json()) as { result?: WorkerResult };
          if (body.result) result = body.result;
        }
        if (!result) await new Promise((resolve) => setTimeout(resolve, 1200));
      }
      expect(result?.status).toBe('succeeded');
      const view = await database.asUser(ISOLATED_W5_OWNER_ID, async (tx) => {
        await applyWorkerResult(tx, created.jobId, result!);
        const ctx = await resolveOrgContext(tx, {
          userId: ISOLATED_W5_OWNER_ID,
          organizationId: ISOLATED_W5_ORG_ID,
          locale: 'he',
        });
        return getAnalysisViewUseCase(ctx, created.analysisId);
      });
      const payload = {
        analysisId: created.analysisId,
        jobStatus: result?.status ?? null,
        detections: view.detections.length,
        linear: view.linear?.length ?? 0,
        isolatedBuild: isolatedBody.workerBuild,
        prodBuild: prodBody.workerBuild,
      };
      evidence.regularDwg = payload;
      writeEvidence('05-regular-dwg', payload);
      expect(payload.detections).toBeGreaterThan(0);
    } finally {
      fileServer.close();
      callbackServer.close();
    }
  }, 240_000);
});
