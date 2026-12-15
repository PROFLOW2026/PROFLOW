import type {
  AnalysisSummary,
  AnalysisView,
  TakeoffJobDto,
} from '../domain/contracts';
import { resolveTakeoffPermissions } from '../domain/permissions';
import {
  editsFromRows,
  findAnalysis,
  latestSuccessfulJob,
  previousSuccessfulJob,
  listAreas,
  listDetectionsForJob,
  listEdits,
  listFilesForAnalysis,
  listLegendEntriesForJob,
  listLinearForJob,
  listSheetsForJob,
  listWarningsForJob,
  findRuleSet,
  findApproval,
  findDesignOffice,
  listLibrary,
} from '../data/takeoff.repository';
import { warningFromRow } from '../domain/worker-warnings';
import { computeBoq } from '../domain/boq-engine';
import { areasAfterEdits, withAreaQuantities } from '../domain/measurement-boq';
import { applyLinearEdits, linearForBoq } from '../domain/edits';
import { sheetsWithVerifiedScale } from '../domain/linear';
import { enrichDetectionsWithLegendIdentity } from '../domain/legend-identity';
import { applyLegendZonePolicy } from '../domain/legend-zone-policy';
import { freezeApprovedBoq } from '../domain/approved-boq';
import { DEFAULT_RULE_SET } from '../domain/measurement';
import type { MeasurementRuleSet } from '../domain/contracts';
import type { DbExecutor } from '@/shared/db/types';
import { loadCatalogForOrg } from './org-catalog';
import { resolveSheetInclusion, sheetRefId } from '../domain/sheet-selection';
import { isUnknownPlannerKey } from '../domain/planner-key';
import { evaluateCompletenessLayers } from '../domain/completeness-layers';
import { conversionDropCountFromStats } from '../domain/conversion-layer';
import { buildExceptionQueue } from '../domain/exception-queue';
import { isOccurrenceEligibleForAutoConfirm } from '../domain/eligibility';
import { loadBoqTemplateDocumentForOfficeDb } from './boq-templates';
import {
  boqTemplateRequiresLengths,
  conversionIntegrityFromStats,
  eligibilityContextForDetection,
  sourcesScannedFromStats,
} from './completeness-view';
import { loadApplyEdits } from './domain-runtime';
import type { SheetDto } from '../domain/contracts';
import type { TakeoffActor } from './access';
import { loadPermissionFacts } from './access';
import { isOrganizationStorageConfigured } from '@/modules/external-storage/application/org-storage-gate';
import { TAKEOFF_PERSISTENCE } from './takeoff-persistence';
import { takeoffNotFound } from '../domain/errors';
import { attachSheetPreviewUrls } from './resolve-sheet-previews';
import { formatTakeoffDisplayName, sanitizeWorkerSheetName } from '../domain/format-display-name';
import { planReviewConfirmed } from '../domain/plan-review';
import { sheetMultipliersFromEdits } from '../domain/sheet-multipliers';
import { blankLabel, composeUnifiedBoq, unifiedMembersFromEdits, type UnifiedPlanInput } from '../domain/unified-boq';
import {
  sanitizeTakeoffLegendForActor,
  sanitizeTakeoffSheetXrefsForActor,
  sanitizeTakeoffWorkerStatsForActor,
} from './takeoff-analysis-xref-view';

export async function buildAnalysisView(
  actor: TakeoffActor,
  analysisId: string,
  trail: ReadonlySet<string> = new Set(),
): Promise<AnalysisView> {
  const orgId = actor.kind === 'internal' ? actor.context.organizationId : actor.context.grants[0]?.organizationId;
  if (!orgId) takeoffNotFound();
  const db = actor.kind === 'internal' ? actor.context.db : actor.context.db;
  const analysis = await findAnalysis(db, orgId, analysisId);
  if (!analysis) takeoffNotFound();

  const files = await listFilesForAnalysis(db, orgId, analysisId);
  const job = await latestSuccessfulJob(db, orgId, analysisId);
  const editRows = await listEdits(db, orgId, analysisId);
  const areas = await listAreas(db, orgId, analysisId);

  const applyEdits = await loadApplyEdits();
  const catalog = await loadCatalogForOrg(db, orgId);

  const baseDetections = job ? await listDetectionsForJob(db, orgId, job.id) : [];
  const workerSheets = job ? await listSheetsForJob(db, orgId, job.id) : [];
  const rawLinear = job ? await listLinearForJob(db, orgId, job.id) : [];
  const editList = editsFromRows(editRows);
  const priorJob = job ? await previousSuccessfulJob(db, orgId, analysisId, job.id) : null;
  const priorDetections = priorJob ? await listDetectionsForJob(db, orgId, priorJob.id) : [];
  const { detections: edited, orphanEdits, appliedEdits } = applyEdits(baseDetections, editList, {
    priorDetections: priorDetections.length > 0 ? priorDetections : undefined,
    linearIds: rawLinear.map((row) => row.id),
  });

  const sheetDtos: SheetDto[] = sheetsWithVerifiedScale(workerSheets.map((s, index) => {
    const xrefs = sanitizeTakeoffSheetXrefsForActor(actor, {
      xrefRefs: (s.xrefRefs ?? []) as NonNullable<SheetDto['xrefRefs']>,
      xrefsMissing: (s.xrefsMissing ?? []) as NonNullable<SheetDto['xrefsMissing']>,
    });
    return {
      sheetKey: s.sheetKey,
      fileId: s.fileId,
      name: sanitizeWorkerSheetName(s.name, index),
      kind: s.kind,
      index: s.index,
      widthPx: s.widthPx,
      heightPx: s.heightPx,
      previewUrl: s.previewArtifact ?? null,
      floorLabel: s.floorHint ?? null,
      scale: s.scale,
      analyzed: s.analyzed,
      xrefsMissing: xrefs.xrefsMissing,
      xrefRefs: xrefs.xrefRefs,
      hiddenByLayers: s.hiddenByLayers ?? 0,
    };
  }), appliedEdits);

  const twinIdByDetectionId = new Map<string, string | undefined>();
  const detectionFileIdById = new Map<string, string>();
  for (const d of baseDetections) {
    twinIdByDetectionId.set(d.id, d.twinId);
    detectionFileIdById.set(d.id, d.fileId);
  }

  const fileDtos = files.map((f) => ({
    id: f.id,
    name: formatTakeoffDisplayName(f.name),
    kind: f.kind as 'pdf' | 'dwg' | 'dxf',
    sizeBytes: f.sizeBytes,
    uploadedAtIso: f.createdAt.toISOString(),
    sha256: f.sha256,
  }));
  const inclusion = resolveSheetInclusion(sheetDtos, fileDtos, appliedEdits);
  const includedSheetRefIds = new Set(
    [...inclusion.entries()].filter(([, on]) => on).map(([ref]) => ref),
  );

  const ruleSet = await loadRuleSetForAnalysis(db, orgId, analysis.ruleSetId);
  const approved = analysis.status === 'approved';
  const workerStats = sanitizeTakeoffWorkerStatsForActor(
    actor,
    (job?.resultStats ?? {}) as Record<string, number | string | Record<string, string>>,
  );
  const mergeMatched =
    typeof workerStats.merge_matched_pairs === 'number'
      ? workerStats.merge_matched_pairs
      : typeof workerStats['merge_matched_pairs:lightg'] === 'number'
        ? workerStats['merge_matched_pairs:lightg']
        : undefined;
  const legendRows = job ? await listLegendEntriesForJob(db, orgId, job.id) : [];
  const legend = sanitizeTakeoffLegendForActor(actor, legendRows);
  const linear = applyLinearEdits(rawLinear, appliedEdits);
  const detections = enrichDetectionsWithLegendIdentity(
    applyLegendZonePolicy(edited, { legend, sheets: sheetDtos, files: fileDtos }),
    legend,
    {
      classifiedByById: new Map(baseDetections.map((row) => [row.id, row.classifiedBy])),
    },
  );
  const measuredAreas = areasAfterEdits(
    areas.map((a) => ({
      id: a.id,
      sheetKey: a.sheetKey,
      name: a.name,
      polygon: a.polygon as [number, number][],
    })),
    appliedEdits,
  );
  const liveBoq = withAreaQuantities(computeBoq({
    detections,
    workerDetections: baseDetections,
    sheets: sheetDtos,
    areas: areas.map((a) => ({
      id: a.id,
      sheetKey: a.sheetKey,
      name: a.name,
      polygon: a.polygon as [number, number][],
    })),
    catalog,
    ruleSet,
    linear: linearForBoq(rawLinear, appliedEdits),
    state: approved ? 'approved' : 'draft',
    twinIdByDetectionId,
    detectionFileIdById,
    includedSheetRefIds,
    mergeMatchedPairs: mergeMatched,
    sheetMultipliers: sheetMultipliersFromEdits(appliedEdits),
    discipline: analysis.discipline ?? 'electrical',
  }), measuredAreas, sheetDtos, appliedEdits);
  const unifiedRollup = await composeUnifiedView(actor, analysisId, appliedEdits, trail);
  const composedBoq = unifiedRollup?.boq ?? liveBoq;
  const approval =
    approved && analysis.currentApprovalId
      ? await findApproval(db, orgId, analysis.currentApprovalId)
      : null;
  const boq = approved ? freezeApprovedBoq(approval?.boqJson, composedBoq) : composedBoq;

  const summary: AnalysisSummary = {
    id: analysis.id,
    name: analysis.name,
    status: analysis.status as AnalysisSummary['status'],
    plannerKey: analysis.plannerKey,
    revision: analysis.revision,
    updatedAtIso: analysis.updatedAt.toISOString(),
    fileCount: files.length,
    approvedAtIso: analysis.approvedAt?.toISOString() ?? null,
    persistenceMode: (analysis.persistenceMode ?? 'persistent') as AnalysisSummary['persistenceMode'],
    officeId: analysis.officeId ?? null,
    useLibrary: analysis.useLibrary === true,
    discipline: analysis.discipline ?? 'electrical',
    officeName: analysis.officeId
      ? ((await findDesignOffice(db, orgId, analysis.officeId))?.name ?? null)
      : null,
  };

  const warningRows = job ? await listWarningsForJob(db, orgId, job.id) : [];
  const workerWarnings = warningRows.map((row) => warningFromRow(row.code, row.payload as Record<string, unknown>));

  const lastJob: TakeoffJobDto | null = job
    ? {
        id: job.id,
        status: job.status as TakeoffJobDto['status'],
        stage: job.stage as TakeoffJobDto['stage'],
        percent: job.percent,
        message: job.message,
        startedAtIso: job.startedAt?.toISOString() ?? null,
        finishedAtIso: job.finishedAt?.toISOString() ?? null,
        updatedAtIso: job.updatedAt?.toISOString() ?? null,
        error: job.error,
        stats: Object.keys(workerStats).length ? workerStats : undefined,
      }
    : null;

  const sheetsForView = job ? await attachSheetPreviewUrls(db, orgId, job.id, sheetDtos) : sheetDtos;

  const persistenceMode =
    (analysis.persistenceMode as 'persistent' | 'ephemeral' | null) ?? TAKEOFF_PERSISTENCE.persistent;
  const canPickFromProjectCloud =
    actor.kind === 'internal' &&
    persistenceMode === TAKEOFF_PERSISTENCE.persistent &&
    (await isOrganizationStorageConfigured(actor.context));
  const permissions = resolveTakeoffPermissions(
    await loadPermissionFacts(actor, {
      projectId: analysis.projectId,
      analysisApproved: approved,
      persistenceMode,
      canPickFromProjectCloud,
    }),
  );

  const libraryRows = await listLibrary(db, orgId, analysis.plannerKey);
  const templateDoc = await loadBoqTemplateDocumentForOfficeDb(db, orgId, analysis.officeId ?? null);
  const conversionIntegrity = conversionIntegrityFromStats(workerStats);
  const conversionDropCount = conversionDropCountFromStats(workerStats);
  const verifiedRows = libraryRows.filter((row) => row.verificationStatus === 'verified');
  const officeKnown = Boolean(analysis.officeId) && !isUnknownPlannerKey(analysis.plannerKey);
  const eligibility = new Map<string, boolean>();
  const eligibleIds = new Set<string>();
  for (const detection of detections) {
    const sheet = sheetDtos.find((row) => row.sheetKey === detection.sheetKey);
    const included = sheet ? inclusion.get(sheetRefId(sheet.fileId, sheet.sheetKey)) !== false : true;
    const result = isOccurrenceEligibleForAutoConfirm(
      detection,
      eligibilityContextForDetection(detection, {
        verifiedRows,
        officeKnown,
        conversionIntegrity,
        conversionDropCount,
        ...(sheet ? { sheetAnalyzedFull: included && sheet.analyzed === 'full' } : {}),
      }),
    );
    eligibility.set(detection.id, result.eligible);
    if (result.eligible) eligibleIds.add(detection.id);
  }
  const completeness = evaluateCompletenessLayers({
    conversionIntegrity,
    conversionDropCount,
    sourcesScanned: sourcesScannedFromStats(workerStats),
    jobFailed: job?.status === 'failed',
    sheets: sheetDtos.map((sheet) => ({
      analyzed: sheet.analyzed,
      xrefsMissing: sheet.xrefsMissing,
      included: inclusion.get(sheetRefId(sheet.fileId, sheet.sheetKey)) !== false,
    })),
    detections,
    eligibility,
    verifiedLibraryPresent: verifiedRows.length > 0,
    nEligible: eligibleIds.size,
    officeSplitRuleVerified: false,
    linearIngestEnabled: true,
    templateRequiresLengths: boqTemplateRequiresLengths(templateDoc),
    autoConfirmEnabled: false,
  });
  const exceptionQueue = buildExceptionQueue({
    detections,
    linear,
    completeness,
    conversionIntegrity,
    conversionDropCount,
    eligibleIds,
    officeSplitRuleVerified: false,
  });

  return {
    summary,
    files: files.map((f) => ({
      id: f.id,
      name: f.name,
      kind: f.kind as AnalysisView['files'][number]['kind'],
      sizeBytes: f.sizeBytes,
      uploadedAtIso: f.createdAt.toISOString(),
      sha256: f.sha256,
    })),
    sheets: sheetsForView,
    detections,
    areas: measuredAreas,
    boq,
    catalog: [...catalog],
    ruleSet,
    lastJob,
    workerWarnings,
    workerStats,
    legend,
    linear,
    permissions,
    appliedEdits,
    orphanEdits,
    completeness,
    exceptionQueue,
    planReviewConfirmed: planReviewConfirmed(appliedEdits),
    ...(unifiedRollup
      ? { unified: { active: true, locked: approved, plans: unifiedRollup.plans, warnings: unifiedRollup.warnings } }
      : {}),
  };
}

async function composeUnifiedView(
  actor: TakeoffActor,
  analysisId: string,
  edits: AnalysisView['appliedEdits'],
  trail: ReadonlySet<string>,
) {
  const membership = unifiedMembersFromEdits(edits ?? []);
  if (!membership.active) return null;
  const nextTrail = new Set(trail);
  nextTrail.add(analysisId);
  const plans: UnifiedPlanInput[] = [];
  for (const member of membership.members) {
    if (member.analysisId === analysisId || trail.has(member.analysisId)) {
      plans.push(missingPlan(member, 'nested'));
      continue;
    }
    try {
      const view = await buildAnalysisView(actor, member.analysisId, nextTrail);
      const file = view.files[0];
      const jobStatus = view.lastJob?.status;
      const status =
        jobStatus === 'queued' || jobStatus === 'running' || view.summary.status === 'processing'
          ? 'processing'
          : jobStatus === 'failed' || jobStatus === 'cancelled'
            ? 'failed'
            : view.summary.status;
      plans.push({
        analysisId: member.analysisId,
        fileName: file?.name || view.summary.name,
        fileSha: file?.sha256 ?? null,
        fileKind: file?.kind ?? null,
        plannerKey: view.summary.plannerKey,
        officeName: view.summary.officeName ?? null,
        status,
        approved: view.summary.status === 'approved',
        counted: view.boq.counting?.countedTotal ?? view.detections.length,
        needsReview: view.boq.needsReviewCount,
        updatedAtIso: view.summary.updatedAtIso,
        nested: view.unified?.active === true,
        included: member.included,
        building: blankLabel(member.building),
        floor: blankLabel(member.floor),
        area: blankLabel(member.area),
        repeat: member.repeat && member.repeat > 0 ? member.repeat : 1,
        repeatFloors: member.repeatFloors ?? [],
        lines: view.boq.lines.map((line) => ({
          typeKey: line.typeKey,
          label: line.label,
          unit: line.unit,
          category: line.category,
          lineKind: line.lineKind,
          quantity: line.quantity,
          excluded: line.excluded,
          verified: line.verified,
          detectionIds: line.detectionIds,
          sourceMultiplier: line.multiplier,
        })),
      });
    } catch {
      plans.push(missingPlan(member, 'missing'));
    }
  }
  return composeUnifiedBoq(plans);
}

function missingPlan(member: { analysisId: string; included: boolean; building?: string; floor?: string; area?: string; repeat?: number; repeatFloors?: readonly string[] }, status: 'nested' | 'missing'): UnifiedPlanInput {
  return {
    analysisId: member.analysisId,
    fileName: member.analysisId,
    fileSha: null,
    fileKind: null,
    plannerKey: 'unknown',
    officeName: null,
    status,
    approved: false,
    counted: 0,
    needsReview: 0,
    updatedAtIso: '',
    nested: status === 'nested',
    included: member.included,
    building: blankLabel(member.building),
    floor: blankLabel(member.floor),
    area: blankLabel(member.area),
    repeat: member.repeat && member.repeat > 0 ? member.repeat : 1,
    repeatFloors: member.repeatFloors ?? [],
    lines: [],
  };
}

async function loadRuleSetForAnalysis(
  db: DbExecutor,
  organizationId: string,
  ruleSetId: string | null,
): Promise<MeasurementRuleSet> {
  if (!ruleSetId) return DEFAULT_RULE_SET;
  const row = await findRuleSet(db, organizationId, ruleSetId);
  if (!row) return DEFAULT_RULE_SET;
  return {
    id: row.id,
    name: row.name,
    scope: row.scope,
    version: row.version,
    rules: (row.rules as MeasurementRuleSet['rules']) ?? [],
  };
}