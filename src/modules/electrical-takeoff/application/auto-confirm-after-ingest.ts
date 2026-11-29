import type { WorkerResult } from '../domain/contracts';
import { TAKEOFF_CONTRACT_VERSION } from '../domain/contracts';
import { applyEdits } from '../domain/edits';
import { isUnknownPlannerKey } from '../domain/planner-key';
import {
  applyAutoConfirmPlan,
  isAutoConfirmWriteEnabled,
} from './auto-confirm';
import {
  conversionIntegrityFromStats,
  eligibilityContextForDetection,
  libraryHashFromRow,
} from './completeness-view';
import { conversionDropCountFromStats } from '../domain/conversion-layer';
import {
  appendEdits,
  bumpAnalysisRevision,
  editsFromRows,
  findAnalysis,
  listDetectionsForJob,
  listEdits,
  listLibrary,
  listSheetsForJob,
  nextEditSeq,
} from '../data/takeoff.repository';
import type { DbExecutor } from '@/shared/db/types';

function writeEnv() {
  return {
    NODE_ENV: process.env.NODE_ENV,
    VERCEL_ENV: process.env.VERCEL_ENV,
    TAKEOFF_AUTO_CONFIRM: process.env.TAKEOFF_AUTO_CONFIRM,
  };
}

function knowledgeVersionOf(result: WorkerResult): string {
  const build = result.engineVersions?.workerBuild?.trim();
  return build ? `contract:${TAKEOFF_CONTRACT_VERSION}+${build}` : `contract:${TAKEOFF_CONTRACT_VERSION}`;
}

/**
 * After ingest: append system confirms when the test gate is on.
 * Production and unset TAKEOFF_AUTO_CONFIRM write nothing.
 */
export async function persistAutoConfirmsAfterIngest(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly projectId: string;
    readonly analysisId: string;
    readonly jobId: string;
    readonly result: WorkerResult;
  },
): Promise<{ written: number }> {
  if (!isAutoConfirmWriteEnabled({ env: writeEnv() })) return { written: 0 };

  const analysis = await findAnalysis(db, input.organizationId, input.analysisId);
  if (!analysis || analysis.status === 'approved') return { written: 0 };

  const [detections, editRows, libraryRows, sheets] = await Promise.all([
    listDetectionsForJob(db, input.organizationId, input.jobId),
    listEdits(db, input.organizationId, input.analysisId),
    listLibrary(db, input.organizationId, analysis.plannerKey),
    listSheetsForJob(db, input.organizationId, input.jobId),
  ]);
  const effective = applyEdits(detections, editsFromRows(editRows));
  const verifiedRows = libraryRows.filter((row) => row.verificationStatus === 'verified');
  const conversionIntegrity = conversionIntegrityFromStats({
    conversionIntegrity: input.result.conversionIntegrity,
  });
  const conversionDropCount = conversionDropCountFromStats({
    conversionDropCount: input.result.conversionDropCount,
  });
  const officeKnown = Boolean(analysis.officeId) && !isUnknownPlannerKey(analysis.plannerKey);
  const sheetByKey = new Map(sheets.map((sheet) => [sheet.sheetKey, sheet]));
  const eligibilityResults = effective.map((detection) => {
    const sheet = sheetByKey.get(detection.sheetKey);
    return {
      detectionId: detection.id,
      context: eligibilityContextForDetection(detection, {
        verifiedRows,
        officeKnown,
        conversionIntegrity,
        conversionDropCount,
        ...(sheet ? { sheetAnalyzedFull: sheet.analyzed === 'full' } : {}),
      }),
    };
  });
  const libraryEntryIdByDetectionId: Record<string, string> = {};
  for (const detection of effective) {
    const hash = detection.geometryHash?.trim() ?? '';
    const row =
      hash.length >= 8 ? verifiedRows.find((item) => libraryHashFromRow(item) === hash) : undefined;
    if (row?.id) libraryEntryIdByDetectionId[detection.id] = row.id;
  }

  const edits = applyAutoConfirmPlan({
    detections: effective,
    eligibilityResults,
    knowledgeVersion: knowledgeVersionOf(input.result),
    libraryEntryIdByDetectionId,
    env: writeEnv(),
  });
  if (edits.length === 0) return { written: 0 };

  const latest = await findAnalysis(db, input.organizationId, input.analysisId);
  if (!latest) return { written: 0 };
  const bumped = await bumpAnalysisRevision(db, input.organizationId, input.analysisId, latest.revision);
  if (bumped === null) return { written: 0 };
  let seq = await nextEditSeq(db, input.analysisId);
  await appendEdits(
    db,
    edits.map((op) => ({
      organizationId: input.organizationId,
      projectId: input.projectId,
      analysisId: input.analysisId,
      seq: seq++,
      actorUserId: null,
      actorType: 'internal' as const,
      op: op as unknown as Record<string, unknown>,
    })),
  );
  return { written: edits.reduce((sum, edit) => sum + (edit.op === 'confirm' ? edit.detectionIds.length : 0), 0) };
}
