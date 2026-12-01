import { computeBoq } from '@/modules/electrical-takeoff/domain/boq-engine';
import { loadDefaultCatalog } from '@/modules/electrical-takeoff/domain/catalog';
import {
  analysisViewSchema,
  takeoffEditSchema,
  type AnalysisView,
  type TakeoffEdit,
  type WorkerDetection,
  type WorkerLegendEntry,
  type WorkerLinear,
  type WorkerSheet,
  type WorkerWarning,
} from '@/modules/electrical-takeoff/domain/contracts';
import { applyEdits, applyLinearEdits, linearForBoq } from '@/modules/electrical-takeoff/domain/edits';
import { sheetsWithVerifiedScale } from '@/modules/electrical-takeoff/domain/linear';
import { enrichDetectionsWithLegendIdentity } from '@/modules/electrical-takeoff/domain/legend-identity';
import { applyLegendZonePolicy } from '@/modules/electrical-takeoff/domain/legend-zone-policy';
import { DEFAULT_RULE_SET } from '@/modules/electrical-takeoff/domain/measurement';
import { planReviewConfirmed } from '@/modules/electrical-takeoff/domain/plan-review';
import { floorsFromEdits, sheetMultipliersFromEdits } from '@/modules/electrical-takeoff/domain/sheet-multipliers';

export interface ExternalReviewSource {
  sessionId: string;
  revision: number;
  reviewedAt: Date | null;
  updatedAt: Date;
  files: readonly { id: string; name: string; kind: 'dwg' | 'pdf' | 'dxf'; size: number; sha256: string | null }[];
  sheets: readonly WorkerSheet[];
  detections: readonly WorkerDetection[];
  legend: readonly WorkerLegendEntry[];
  warnings: readonly WorkerWarning[];
  linear?: readonly WorkerLinear[];
  workerStats?: Record<string, number | string | Record<string, string>>;
  edits: readonly TakeoffEdit[];
  canEdit: boolean;
}

/** The existing review model. External sessions do not create a project analysis row. */
export function externalAnalysisView(input: ExternalReviewSource): AnalysisView {
  const edits = input.edits.flatMap((edit) => {
    const parsed = takeoffEditSchema.safeParse(edit);
    return parsed.success ? [parsed.data] : [];
  });
  const catalog = loadDefaultCatalog();
  const floorEdits = floorsFromEdits(edits);
  const sheets = sheetsWithVerifiedScale(
    input.sheets.map((sheet) => ({
      ...sheet,
      previewUrl: null,
      floorLabel: floorEdits.has(sheet.sheetKey) ? (floorEdits.get(sheet.sheetKey) ?? null) : null,
    })),
    edits,
  );
  const files = input.files.map((file) => ({
    id: file.id,
    name: file.name,
    kind: file.kind,
    sizeBytes: file.size,
    uploadedAtIso: input.updatedAt.toISOString(),
    sha256: file.sha256,
  }));
  const edited = applyEdits(input.detections, edits, { floorBySheet: floorEdits });
  const detections = enrichDetectionsWithLegendIdentity(
    applyLegendZonePolicy(edited, { legend: input.legend, sheets, files }),
    input.legend,
    { classifiedByById: new Map(input.detections.map((row) => [row.id, row.classifiedBy])) },
  );
  const rawLinear = input.linear ?? [];
  const linear = applyLinearEdits(rawLinear, edits);
  const twinIdByDetectionId = new Map(input.detections.map((row) => [row.id, row.twinId]));
  const detectionFileIdById = new Map(input.detections.map((row) => [row.id, row.fileId]));
  const boq = computeBoq({
    detections,
    workerDetections: input.detections,
    sheets,
    areas: [],
    catalog,
    ruleSet: DEFAULT_RULE_SET,
    linear: linearForBoq(rawLinear, edits),
    state: input.reviewedAt ? 'approved' : 'draft',
    twinIdByDetectionId,
    detectionFileIdById,
    floorBySheet: floorEdits,
    sheetMultipliers: sheetMultipliersFromEdits(edits),
  });
  return analysisViewSchema.parse({
    summary: {
      id: input.sessionId,
      name: input.files[0]?.name ?? 'כלים מקצועיים',
      status: input.reviewedAt ? 'approved' : 'in_review',
      plannerKey: 'external',
      revision: input.revision,
      updatedAtIso: input.updatedAt.toISOString(),
      fileCount: input.files.length,
      approvedAtIso: input.reviewedAt?.toISOString() ?? null,
      persistenceMode: 'ephemeral',
    },
    files,
    sheets,
    detections,
    areas: [],
    boq,
    catalog,
    ruleSet: DEFAULT_RULE_SET,
    lastJob: null,
    workerWarnings: input.warnings,
    workerStats: input.workerStats ?? {},
    legend: input.legend,
    linear,
    permissions: {
      canRun: input.canEdit,
      canEdit: input.canEdit,
      canApprove: input.canEdit && !input.reviewedAt,
      canManageLibrary: false,
      canReopen: Boolean(input.reviewedAt),
      canPickFromProjectCloud: false,
      canPurgeEphemeral: input.canEdit,
    },
    appliedEdits: edits,
    planReviewConfirmed: planReviewConfirmed(edits),
  });
}
