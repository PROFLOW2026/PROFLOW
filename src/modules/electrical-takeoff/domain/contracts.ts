/**
 * Electrical takeoff ("כתב כמויות חכם לחשמל") - SHARED CONTRACTS.
 *
 * Single source of truth for:
 *   1. the worker protocol (app <-> Python `takeoff-worker`), mirrored by
 *      `takeoff-worker/takeoff_worker/models.py` (pydantic). A contract test feeds Python-produced JSON
 *      fixtures through these schemas - change both sides together and bump TAKEOFF_CONTRACT_VERSION.
 *   2. the DTOs that the UI consumes and the server actions return (`TakeoffClientApi`).
 *
 * Pure (no I/O, no server-only imports): safe in client bundles and in unit tests.
 * Owner: lead. Agents may ADD optional fields; they must not rename/remove/retype fields without the lead.
 */
import { z } from 'zod';
import type { LibraryCandidateSaveResult, LibraryRecoveryView } from './library-candidates';
import type { ComparisonReport } from './external-boq';
import type { RevisionCompareResult } from './revision-instances';

export const TAKEOFF_CONTRACT_VERSION = 2;

/* ----------------------------------------------------------------------------------------------- */
/* Vocabulary                                                                                      */
/* ----------------------------------------------------------------------------------------------- */

export const sourceKindSchema = z.enum(['pdf', 'dwg', 'dxf']);
export type TakeoffSourceKind = z.infer<typeof sourceKindSchema>;

/** Detection confidence. `none` = the engine could not classify (always needs a human). */
export const confidenceSchema = z.enum(['high', 'medium', 'low', 'none']);
export type TakeoffConfidence = z.infer<typeof confidenceSchema>;

/** Why a detection must be looked at by a human. A detection with any reason is "needs review". */
export const reviewReasonSchema = z.enum([
  'low_confidence',
  'unclassified',
  'type_ambiguous', // geometry-identical symbols (e.g. T20 vs T22) - tag text decides
  'possible_duplicate', // same block/layer/position/rotation more than once, or PDF/DWG double hit
  'xref_missing', // symbol may live in an Xref file that was not provided
  'dynamic_block_unresolved',
  'scale_unverified',
  'sheet_partial',
  'tag_unread',
  'pdf_dwg_mismatch',
  'pdf_only', // PDF plan symbol with no DWG twin after merge
  'dwg_only', // DWG plan symbol with no PDF twin after merge
  'legend_unmapped', // legend row has no catalog type yet
  'overlapping_symbols_peeled',
  'possible_exploded_symbol',
  /** In-sheet margin legend / title block — not a plan quantity (BOQ excludes). */
  'legend_zone',
  /** Legend row description could not be decoded from PDF text layer (mojibake / outline glyphs). */
  'legend_text_undecodable',
  /** Unclassified plan symbol grouped by shape signature for review / library naming. */
  'symbol_group_candidate',
  /** Line, text, or near-empty vector fragment. Not an electrical device and not counted. */
  'drawing_noise',
  /** The symbol sits on two partial sheets. Counted once. The sheet is not chosen. */
  'sheet_unassigned',
  /** User marked this plan symbol as not a BOQ item. The geometry stays; quantities do not. */
  'user_excluded',
  /** Paper-space INSERT — exception, not a primary quantity source. */
  'paper_space_insert',
  /** DWG conversion could not prove how many objects were dropped. */
  'conversion_integrity_unknown',
  /** Nested inserts: more than one accessory; no verified office split rule. */
  'multi_accessory_unresolved',
  /** User reversed an auto/manual confirm. System must not re-confirm unless the user overrides. */
  'user_unconfirmed',
  /** Verified library type disagrees with a single unambiguous legend row. */
  'library_legend_direct_conflict',
  /** Enlarged detail / typical callout — not counted until the user includes it. */
  'possible_detail_duplicate',
  /** Same floor appears on more than one issued sheet — no silent merge. */
  'same_floor_multi_sheet',
  /** Overview viewport when an issued layout sheet exists — not a primary count. */
  'overview_viewport',
  /** Installation status unknown — may appear in draft, never in an approved BOQ. */
  'install_unknown',
  /** Model-space symbol that no issued layout viewport contains. Counted, not assigned as a floor. */
  'not_on_issued_sheet',
  /** Same geometry hash as one library meaning. A suggestion only; it does not set the type. */
  'geometry_same_candidate',
  /** Same geometry hash as two or more professional meanings. No type is chosen. */
  'geometry_same_conflict',
  /** Similar geometry with one remaining library meaning. A suggestion only. */
  'geometry_similar_candidate',
  /** Similar geometry still matches more than one professional meaning. */
  'geometry_similar_conflict',
]);
export type TakeoffReviewReason = z.infer<typeof reviewReasonSchema>;

export const electricalCategorySchema = z.enum([
  'lighting',
  'emergency_lighting',
  'power', // sockets, power points
  'communication', // data, phone, TV, intercom
  'low_voltage', // sensors, access control, CCTV, speakers
  'fire_detection', // detectors, call points, sirens
  'panels_distribution',
  'control', // switches, dimmers, shutters, KNX
  'conduit_tray', // linear: trays, conduits, cables
  'other',
  'unknown',
]);
export type ElectricalCategory = z.infer<typeof electricalCategorySchema>;

/**
 * Separation required by the Owner: a DETECTION is a drawn symbol. What gets priced is decided by
 * the type's role and the measurement rule set - three sockets in one spot are three devices but not
 * necessarily three priced points.
 */
export const componentRoleSchema = z.enum([
  'fixture', // גוף תאורה
  'device', // אביזר (socket, switch, detector, ...)
  'equipment', // panel, UPS, generator, ...
  'point', // נקודה לתמחור - produced by a measurement rule, never drawn
  'linear', // length-based item
]);
export type ComponentRole = z.infer<typeof componentRoleSchema>;

export const lineKindSchema = z.enum(['fixture_count', 'device_count', 'equipment_count', 'point_count', 'length', 'area', 'manual']);
export type BoqLineKind = z.infer<typeof lineKindSchema>;

export const jobStatusSchema = z.enum(['queued', 'running', 'succeeded', 'partial', 'failed', 'cancelled']);
export type TakeoffJobStatus = z.infer<typeof jobStatusSchema>;

export const analysisStatusSchema = z.enum(['draft', 'processing', 'in_review', 'approved']);
export type TakeoffAnalysisStatus = z.infer<typeof analysisStatusSchema>;

export const jobStageSchema = z.enum([
  'queued',
  'downloading',
  'detect_type',
  'sheets',
  'legend',
  'extract',
  'classify',
  'merge',
  'render',
  'upload',
  'done',
]);
export type TakeoffJobStage = z.infer<typeof jobStageSchema>;

/* ----------------------------------------------------------------------------------------------- */
/* Catalog / symbol library / measurement rules                                                    */
/* ----------------------------------------------------------------------------------------------- */

export const catalogTypeSchema = z.object({
  key: z.string().min(1).max(80), // stable, dotted: 'light.recessed', 'power.socket.single'
  category: electricalCategorySchema,
  role: componentRoleSchema,
  nameHe: z.string().min(1),
  nameEn: z.string().optional(),
  unit: z.string().default("יח'"),
  /** Hebrew keywords used for rule-based legend text -> type mapping (decoded text, any order). */
  keywordsHe: z.array(z.string()).default([]),
  colorHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#2563eb'),
  builtIn: z.boolean().default(true),
  archived: z.boolean().default(false),
});
export type CatalogType = z.infer<typeof catalogTypeSchema>;

export const catalogTypeCreateSchema = z.object({
  category: electricalCategorySchema,
  nameHe: z.string().min(1).max(80),
});
export type CatalogTypeCreateInput = z.infer<typeof catalogTypeCreateSchema>;

export const catalogTypeUpdateSchema = z.object({
  key: z.string().min(1).max(80),
  nameHe: z.string().min(1).max(80),
});
export type CatalogTypeUpdateInput = z.infer<typeof catalogTypeUpdateSchema>;

export const catalogTypeArchiveSchema = z.object({
  key: z.string().min(1).max(80),
  archived: z.boolean(),
});
export type CatalogTypeArchiveInput = z.infer<typeof catalogTypeArchiveSchema>;

export const symbolSignatureKindSchema = z.enum(['pdf-shape', 'dwg-block', 'legend-key']);

/** One learned mapping, scoped to a planner (never global). Sent to the worker with every job. */
export const symbolLibraryEntrySchema = z.object({
  id: z.string(),
  plannerKey: z.string().min(1),
  signatureKind: symbolSignatureKindSchema,
  /** pdf-shape: 'shape:<sha1 of normalized mask>'; dwg-block: 'block:<trueName>'; legend-key: 'legend:<text hash>' */
  signature: z.string().min(1),
  /** pdf-shape only: 64x64 1-bit mask (row-major, base64 of packed bits) + dominant colour used for the colour gate. */
  template: z
    .object({ size: z.literal(64), maskB64: z.string(), colorHex: z.string().nullable().optional() })
    .nullable()
    .optional(),
  /** DWG block-definition fingerprint. A library hit applies only when this matches the drawing. */
  geometryHash: z.string().min(8).optional(),
  typeKey: z.string().min(1),
  label: z.string().optional(),
  createdAtIso: z.string().optional(),
  /** Present on planner library rows from the database; omitted on worker payloads. */
  verificationStatus: z.enum(['unverified', 'proposed', 'verified']).optional(),
  /** Office library version after assign/verify; omitted on worker payloads. */
  version: z.number().int().positive().optional(),
  /** Verified block-name aliases of this entry. A hit still requires the entry geometry hash. */
  aliases: z.array(z.string().min(1)).optional(),
});
export type SymbolLibraryEntry = z.infer<typeof symbolLibraryEntrySchema>;

export const libraryHistoryRowSchema = z.object({
  id: z.string(),
  libraryEntryId: z.string(),
  action: z.string(),
  fromStatus: z.string().nullable(),
  toStatus: z.string().nullable(),
  payload: z.record(z.string(), z.unknown()),
  createdAtIso: z.string(),
});
export type LibraryHistoryRow = z.infer<typeof libraryHistoryRowSchema>;

/** A rule decides how detections become priced quantities. Default rule set = count every detection once. */
export const measurementRuleSchema = z.object({
  id: z.string(),
  label: z.string(),
  appliesTo: z.object({
    categories: z.array(electricalCategorySchema).optional(),
    typeKeys: z.array(z.string()).optional(),
  }),
  mode: z.enum([
    'count_each', // each detection is one unit
    'group_by_proximity', // detections closer than the radius collapse into one unit (a "point")
    'exclude', // not priced (kept visible, listed as excluded)
  ]),
  /** For group_by_proximity. Meters need a verified sheet scale; px works always (preview pixels). */
  proximity: z.object({ radiusMeters: z.number().positive().optional(), radiusPx: z.number().positive().optional() }).optional(),
  output: z.object({ lineKind: lineKindSchema.optional(), label: z.string().optional(), pricingKey: z.string().optional() }),
});
export type MeasurementRule = z.infer<typeof measurementRuleSchema>;

export const measurementRuleSetSchema = z.object({
  id: z.string(),
  name: z.string(),
  scope: z.enum(['default', 'organization', 'project', 'analysis']),
  version: z.number().int().nonnegative(),
  rules: z.array(measurementRuleSchema),
});
export type MeasurementRuleSet = z.infer<typeof measurementRuleSetSchema>;

/* ----------------------------------------------------------------------------------------------- */
/* Worker protocol                                                                                 */
/* ----------------------------------------------------------------------------------------------- */

export const workerFileSchema = z.object({
  fileId: z.string(),
  name: z.string(),
  kind: sourceKindSchema,
  sizeBytes: z.number().int().nonnegative(),
  sha256: z.string().optional(),
  /** Short-lived URL the worker GETs (served by the app from the organization's own storage). */
  downloadUrl: z.string(),
  /** Xref files provided by the user for this DWG (name -> url). Missing ones are reported as warnings. */
  xrefs: z.array(z.object({ name: z.string(), downloadUrl: z.string() })).default([]),
});

export const workerCallbackSchema = z.object({
  progressUrl: z.string(),
  resultUrl: z.string(),
  artifactUrl: z.string(),
  /** Bearer token, single job, expires; the worker never sees user sessions or provider tokens. */
  token: z.string(),
  xrefUrl: z.string().optional(),
  heartbeatUrl: z.string().optional(),
  terminalUrl: z.string().optional(),
  progressToken: z.string().optional(),
  terminalToken: z.string().optional(),
});

export const workerJobRequestSchema = z.object({
  contractVersion: z.literal(TAKEOFF_CONTRACT_VERSION),
  jobId: z.string(),
  plannerKey: z.string().default('unknown'),
  files: z.array(workerFileSchema).min(1),
  /** Pair a PDF with the DWG it was plotted from (same project): enables cross-check + merge. */
  pairing: z.array(z.object({ pdfFileId: z.string(), dwgFileId: z.string() })).default([]),
  /** Restrict analysis. Empty = every sheet found. sheetKey as returned by an earlier job. */
  sheetSelection: z.array(z.object({ fileId: z.string(), sheetKey: z.string() })).default([]),
  options: z
    .object({
      previewMaxEdgePx: z.number().int().min(1000).max(12000).default(6000),
      renderPreview: z.boolean().default(true),
      /** Skip worker DWG viewport PNG when the WASM plan viewer is shown. */
      dwgRenderPreview: z.boolean().default(true),
      /** AI legend/text reading. Off unless the Owner configured a provider (cost). */
      useAi: z.boolean().default(false),
      legendRegionHints: z
        .array(z.object({ fileId: z.string(), sheetKey: z.string(), legend: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(), plan: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional() }))
        .default([]),
      /** Unused by BOQ. The quantity engine never loads external XREF files. */
      resolveXrefByAnchor: z.boolean().optional(),
      /** `library_import` scans block definitions without requiring INSERT. Default remains plan analysis. */
      purpose: z.enum(['analysis', 'library_import']).optional(),
      /** Missing on every current electrical job. The worker treats that as electrical. */
      discipline: z.string().optional(),
    })
    .default({
      previewMaxEdgePx: 6000,
      renderPreview: true,
      dwgRenderPreview: true,
      useAi: false,
      legendRegionHints: [],
    }),
  catalog: z.array(catalogTypeSchema),
  symbolLibrary: z.array(symbolLibraryEntrySchema).default([]),
  callback: workerCallbackSchema,
});
export type WorkerJobRequest = z.infer<typeof workerJobRequestSchema>;

export const workerProgressSchema = z.object({
  jobId: z.string(),
  stage: jobStageSchema,
  percent: z.number().min(0).max(100),
  message: z.string().nullish(),
  fileId: z.string().nullish(),
  sheetKey: z.string().nullish(),
});
export type WorkerProgress = z.infer<typeof workerProgressSchema>;

/** Scale of a sheet. `verified` is true ONLY when two independent sources agree or the user confirmed it. */
export const sheetScaleSchema = z.object({
  ratio: z.number().positive().nullable(), // 100 for 1:100
  metersPerPreviewPx: z.number().positive().nullable(),
  verified: z.boolean(),
  source: z.enum(['title_text', 'dimension', 'insunits', 'user', 'none']),
  note: z.string().nullish(),
});
export type SheetScale = z.infer<typeof sheetScaleSchema>;

export const workerSheetSchema = z.object({
  sheetKey: z.string(), // stable across re-analysis of the same file: 'p1', 'layout:<name>', 'model'
  fileId: z.string(),
  name: z.string(),
  kind: z.enum(['pdf_page', 'dwg_layout', 'dwg_model']),
  index: z.number().int().nonnegative(),
  widthPx: z.number().int().positive(), // preview raster size; detection coordinates live in this space
  heightPx: z.number().int().positive(),
  previewArtifact: z.string().nullable(), // artifact name posted to artifactUrl
  scale: sheetScaleSchema,
  analyzed: z.enum(['full', 'partial', 'skipped']),
  note: z.string().nullish(), // why partial/skipped (Hebrew-safe plain text)
  floorHint: z.string().nullish(),
  xrefsMissing: z.array(z.object({ name: z.string(), path: z.string().nullish() })).default([]),
  xrefRefs: z.array(z.object({ name: z.string(), path: z.string().nullish(), loaded: z.boolean() })).optional(),
  /** Hidden by frozen/off layers in the sheet viewport and therefore NOT counted (DWG). */
  hiddenByLayers: z.number().int().nonnegative().default(0),
});
export type WorkerSheet = z.infer<typeof workerSheetSchema>;

export const workerDetectionSchema = z.object({
  id: z.string(), // unique within the job: '<sheetKey>#<n>'
  sheetKey: z.string(),
  fileId: z.string(),
  source: z.enum(['pdf', 'dwg']),
  /** Preview pixel space, origin top-left. (x,y) = centre. */
  x: z.number(),
  y: z.number(),
  w: z.number().nonnegative(),
  h: z.number().nonnegative(),
  angleDeg: z.number().nullable().optional(),
  /** Stable identity of the symbol design, used to match the planner's library. See symbolLibraryEntry. */
  signature: z.string(),
  signatureKind: symbolSignatureKindSchema,
  /** Engine-level raw class: DWG block true name, or PDF legend row key ('L7'). */
  rawClass: z.string(),
  legendKey: z.string().optional(),
  blockName: z.string().optional(),
  layer: z.string().optional(),
  colorHex: z.string().optional(),
  tagText: z.string().optional(), // e.g. 'T22', '3a' read next to the symbol
  /** Catalog type proposed by the worker. null = not classified. */
  typeKey: z.string().nullable(),
  classifiedBy: z.enum(['library', 'dwg_block_map', 'legend_text', 'ai', 'shape_cluster', 'none']),
  confidence: confidenceSchema,
  score: z.number().optional(), // engine match score, lower is better
  margin: z.number().optional(),
  reasons: z.array(reviewReasonSchema).default([]),
  /** When PDF and DWG detections were merged: ids of the twin (same physical symbol). */
  twinId: z.string().optional(),
  /** 64×64 packed symbol mask (same encoding as SymbolTemplate.maskB64), when the engine stored it. */
  maskB64: z.string().optional(),
  /** Fingerprint of the DWG block definition. Rotation, scale and mirror of an insert do not change it. */
  geometryHash: z.string().min(8).optional(),
  /** Library shapes the worker noticed. They do not set typeKey and do not change quantities. */
  geometryCandidates: z
    .array(z.object({ signature: z.string().min(1), typeKey: z.string().min(1), score: z.number().optional() }))
    .optional(),
  /** Distinct inner INSERT names when the definition is a real multi-accessory group. Absent on older jobs. */
  innerLeafCount: z.number().int().nonnegative().optional(),
  attrPresence: z.enum(['not_applicable', 'absent', 'unreadable', 'present']).optional(),
  dynamicPresence: z.enum(['not_applicable', 'absent', 'unreadable', 'present']).optional(),
  attrFingerprint: z.string().optional(),
  dynamicState: z.string().optional(),
  visibilityState: z.string().optional(),
  paperSpace: z.boolean().optional(),
  native: z.object({ x: z.number(), y: z.number() }).optional(), // pdf pt (unrotated page) or dwg model units
  /** Partial sheets that contain this symbol when the sheet itself was not chosen. */
  candidateSheetKeys: z.array(z.string()).optional(),
  /** Legend row ids in this file that share the block signature. Absent on older jobs. */
  legendRowIds: z.array(z.string()).optional(),
  /** DXF handle of this INSERT instance, not the block definition. Absent on older jobs. */
  sourceHandle: z.string().optional(),
  sourceHandlePath: z.array(z.string()).optional(),
});
export type WorkerDetection = z.infer<typeof workerDetectionSchema>;

const legendTextBoxSchema = z.object({
  x0: z.number(),
  y0: z.number(),
  x1: z.number(),
  y1: z.number(),
});

export const workerLegendEntrySchema = z.object({
  key: z.string(), // 'L7' for pdf rows; 'block:<name>' for dwg legend blocks
  fileId: z.string(),
  sheetKey: z.string().nullish(),
  rowIndex: z.number().int().nonnegative().nullish(),
  rawText: z.string().nullish(), // as found (visual order / kbd-encoded)
  decodedText: z.string().nullish(), // logical Hebrew after reversal / keyboard decode / AI
  decodedBy: z.enum(['pdf_text', 'dwg_kbd', 'ai', 'none']).nullish(),
  textBox: legendTextBoxSchema.nullable().optional(), // display-pt bounds of description text next to symbol
  reasons: z.array(reviewReasonSchema).optional().default([]),
  signature: z.string(),
  signatureKind: symbolSignatureKindSchema,
  previewArtifact: z.string().nullable().optional(), // cropped symbol png
  typeKey: z.string().nullable().optional(),
  confidence: confidenceSchema.optional(),
  count: z.number().int().nonnegative().nullish(),
  continuation: z.boolean().optional(),
  continuesFrom: z.string().optional(),
});
export type WorkerLegendEntry = z.infer<typeof workerLegendEntrySchema>;

/** Length of a linear element (tray / conduit / cable run) - only when geometry is reliable. */
export const workerLinearSchema = z.object({
  id: z.string(),
  sheetKey: z.string(),
  fileId: z.string(),
  layer: z.string().optional(),
  typeKey: z.string().nullable(),
  points: z.array(z.tuple([z.number(), z.number()])).min(2), // preview px polyline
  lengthMeters: z.number().nonnegative().nullable(), // null when scale is unverified
  lengthPreviewPx: z.number().nonnegative(),
  scaleVerified: z.boolean(),
  /** Millimetres from ATTRIB/layer text when readable. Absent ≠ invented. */
  diameterMm: z.number().positive().nullable().optional(),
  attrPresence: z.enum(['not_applicable', 'absent', 'unreadable', 'present']).optional(),
  sourceHandle: z.string().optional(),
  material: z.string().nullable().optional(),
  /** `user` after a manual route edit. Absent means the worker measurement. */
  measureSource: z.enum(['auto', 'user']).optional(),
  reasons: z.array(reviewReasonSchema).optional(),
  candidateSheetKeys: z.array(z.string()).optional(),
});
export type WorkerLinear = z.infer<typeof workerLinearSchema>;

export const workerWarningSchema = z.object({
  code: z.string(), // 'xref_missing' | 'sheet_partial' | 'dwg_unstable_objects' | ...
  severity: z.enum(['info', 'warning', 'error']),
  message: z.string(),
  fileId: z.string().nullish(),
  sheetKey: z.string().nullish(),
});
export type WorkerWarning = z.infer<typeof workerWarningSchema>;

/** Worker-originated warnings/errors surfaced on {@link AnalysisView.workerWarnings} (latest successful job). */
export const analysisWorkerWarningSchema = workerWarningSchema;
export type AnalysisWorkerWarning = z.infer<typeof analysisWorkerWarningSchema>;

export const workerResultSchema = z.object({
  contractVersion: z.literal(TAKEOFF_CONTRACT_VERSION),
  jobId: z.string(),
  status: z.enum(['succeeded', 'partial', 'failed']),
  startedAtIso: z.string(),
  finishedAtIso: z.string(),
  engineVersions: z.record(z.string(), z.string()).default({}),
  sheets: z.array(workerSheetSchema),
  detections: z.array(workerDetectionSchema),
  legend: z.array(workerLegendEntrySchema).default([]),
  linear: z.array(workerLinearSchema).default([]),
  warnings: z.array(workerWarningSchema).default([]),
  errors: z.array(z.object({ code: z.string(), message: z.string(), fileId: z.string().optional(), sheetKey: z.string().optional() })).default([]),
  stats: z.record(z.string(), z.number()).default({}),
  /** Which geometric sources the engine actually scanned. Absent on older jobs. */
  sourcesScanned: z.array(z.enum(['model', 'viewports', 'paper', 'exploded', 'xref'])).optional(),
  /** `unknown` when LibreDWG/ezdxf cannot count dropped objects. Never treat missing as healthy. */
  conversionIntegrity: z.enum(['ok', 'lossy', 'unknown']).optional(),
  conversionDropCount: z.number().int().nonnegative().nullable().optional(),
  /** Present on `purpose: library_import` jobs. Absent on analysis results and older workers. */
  libraryProposals: z.array(z.record(z.string(), z.unknown())).nullish(),
});
export type WorkerResult = z.infer<typeof workerResultSchema>;

/* Export endpoints of the worker (the app passes data; the worker draws and returns bytes). */
export const typeStyleSchema = z.object({ typeKey: z.string().nullable(), label: z.string(), colorHex: z.string() });
export const exportAnnotatedPdfRequestSchema = z.object({
  contractVersion: z.literal(TAKEOFF_CONTRACT_VERSION),
  file: workerFileSchema,
  sheet: workerSheetSchema,
  detections: z.array(workerDetectionSchema.pick({ id: true, x: true, y: true, w: true, h: true, typeKey: true, confidence: true })),
  styles: z.array(typeStyleSchema),
  title: z.string(),
  boqSummary: z.array(z.object({ label: z.string(), quantity: z.number(), unit: z.string() })).default([]),
});
export type ExportAnnotatedPdfRequest = z.infer<typeof exportAnnotatedPdfRequestSchema>;

export const exportBoqPdfRequestSchema = z.object({
  contractVersion: z.literal(TAKEOFF_CONTRACT_VERSION),
  title: z.string(),
  subtitle: z.string().optional(),
  approved: z.boolean(),
  generatedAtIso: z.string(),
  limitations: z.array(z.string()),
  lines: z.array(z.object({ label: z.string(), category: z.string(), unit: z.string(), quantity: z.number(), floor: z.string().optional(), area: z.string().optional(), status: z.string() })),
});
export type ExportBoqPdfRequest = z.infer<typeof exportBoqPdfRequestSchema>;

/* ----------------------------------------------------------------------------------------------- */
/* App DTOs (what server actions return and the UI renders)                                        */
/* ----------------------------------------------------------------------------------------------- */

export const detectionOriginSchema = z.enum(['auto', 'user_added', 'user_changed']);
export type DetectionOrigin = z.infer<typeof detectionOriginSchema>;
export const detectionStatusSchema = z.enum(['suggested', 'confirmed']);
export type DetectionStatus = z.infer<typeof detectionStatusSchema>;

export const identitySourceSchema = z.enum(['legend', 'catalog', 'library', 'manual', 'uncertain']);
export type IdentitySource = z.infer<typeof identitySourceSchema>;

export const effectiveDetectionSchema = z.object({
  id: z.string(),
  sheetKey: z.string(),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
  typeKey: z.string().nullable(),
  origin: detectionOriginSchema,
  status: detectionStatusSchema,
  confidence: confidenceSchema,
  reasons: z.array(reviewReasonSchema),
  rawClass: z.string(),
  tagText: z.string().nullable(),
  /** Stable symbol identity from the worker. Missing on a hand-added mark, so it cannot be saved to the library. */
  signature: z.string().min(1).nullable().optional(),
  source: z.enum(['pdf', 'dwg', 'manual', 'merged']),
  areaId: z.string().nullable(),
  needsReview: z.boolean(),
  /** DWG model units (or PDF points) from the worker. Absent after a manual move. */
  native: z.object({ x: z.number(), y: z.number() }).optional(),
  legendRowIds: z.array(z.string()).optional(),
  legendKey: z.string().optional(),
  classifiedBy: z.enum(['library', 'dwg_block_map', 'legend_text', 'ai', 'shape_cluster', 'none']).optional(),
  /** Present on an approval snapshot when this detection used an office-library row. */
  libraryEntryId: z.string().min(1).optional(),
  identitySource: identitySourceSchema.optional(),
  originalText: z.string().nullable().optional(),
  legendLabel: z.string().nullable().optional(),
  legendUnambiguous: z.boolean().optional(),
  legendHoldReason: z
    .enum(['none', 'conflict', 'unread', 'weak_match', 'sheet_unassigned', 'note', 'linear', 'site_work'])
    .optional(),
  /** Packed 64×64 symbol mask from the worker, when stored. */
  maskB64: z.string().optional(),
  colorHex: z.string().optional(),
  /** User-chosen bill-of-quantities name. Does not change the counted quantity. */
  userLabel: z.string().nullable().optional(),
  geometryHash: z.string().min(8).optional(),
  blockName: z.string().optional(),
  layer: z.string().optional(),
  sourceHandle: z.string().optional(),
  angleDeg: z.number().nullable().optional(),
  geometryCandidates: z
    .array(z.object({ signature: z.string().min(1), typeKey: z.string().min(1), score: z.number().optional() }))
    .optional(),
  innerLeafCount: z.number().int().nonnegative().optional(),
  attrPresence: z.enum(['not_applicable', 'absent', 'unreadable', 'present']).optional(),
  dynamicPresence: z.enum(['not_applicable', 'absent', 'unreadable', 'present']).optional(),
  paperSpace: z.boolean().optional(),
  installStatus: z.enum(['new', 'existing', 'demolish', 'unknown']).optional(),
});
export type EffectiveDetection = z.infer<typeof effectiveDetectionSchema>;

export const sheetDtoSchema = workerSheetSchema.omit({ previewArtifact: true }).extend({
  /** Relative URL served by the app route (permission-checked): /api/takeoff/artifact/<id> */
  previewUrl: z.string().nullable(),
  floorLabel: z.string().nullable(),
});
export type SheetDto = z.infer<typeof sheetDtoSchema>;

export const areaSchema = z.object({
  id: z.string(),
  sheetKey: z.string(),
  name: z.string(),
  polygon: z.array(z.tuple([z.number(), z.number()])).min(3), // preview px
  role: z.enum(['region', 'opening']).optional(),
  parentAreaId: z.string().optional(),
  typeKey: z.string().nullable().optional(),
  source: z.enum(['auto', 'user']).optional(),
});
export type TakeoffArea = z.infer<typeof areaSchema>;

export const boqLineSchema = z.object({
  key: z.string(), // deterministic: '<lineKind>|<typeKey>|<floor>|<areaId>|<ruleId>'
  typeKey: z.string().nullable(),
  label: z.string(),
  originalLabel: z.string().nullable().optional(),
  identitySource: identitySourceSchema.optional(),
  category: electricalCategorySchema,
  /** Absent on a historical electrical line. */
  discipline: z.string().optional(),
  lineKind: lineKindSchema,
  unit: z.string(),
  quantity: z.number(),
  measuredQuantity: z.number().optional(),
  multiplier: z.number().optional(),
  /** `user` is a manual measurement. Absent on historical and automatic rows. */
  measureSource: z.enum(['auto', 'user']).optional(),
  /** Drawn symbols in this line. Differs from `quantity` when an X2 note makes one symbol two devices. */
  symbolCount: z.number().optional(),
  floor: z.string().nullable(),
  areaId: z.string().nullable(),
  ruleId: z.string().nullable(),
  detectionIds: z.array(z.string()),
  /** Where a unified line came from. Absent on a single-plan line. */
  sources: z.array(z.object({
    analysisId: z.string(),
    fileName: z.string(),
    building: z.string().nullable(),
    floor: z.string().nullable(),
    area: z.string().nullable(),
    measured: z.number(),
    repeat: z.number(),
    total: z.number(),
    approved: z.boolean(),
  })).optional(),
  breakdown: z.object({ high: z.number(), medium: z.number(), low: z.number(), unclassified: z.number(), userAdded: z.number(), userConfirmed: z.number() }),
  /** `verified` is TRUE only for an approved analysis and a line with no unresolved review items. Never invent. */
  verified: z.boolean(),
  excluded: z.boolean().default(false),
});
export type BoqLine = z.infer<typeof boqLineSchema>;

export const boqSchema = z.object({
  lines: z.array(boqLineSchema),
  unclassifiedCount: z.number(),
  needsReviewCount: z.number(),
  completeness: z.object({
    sheetsTotal: z.number(),
    sheetsFullyAnalyzed: z.number(),
    partialSheets: z.array(z.string()),
    skippedSheets: z.array(z.string()),
    xrefsMissing: z.array(z.string()),
    scaleUnverifiedSheets: z.array(z.string()),
  }),
  warnings: z.array(z.string()),
  state: z.enum(['draft', 'approved']),
  counting: z
    .object({
      countedTotal: z.number(),
      countedBySource: z.object({
        pdf: z.number(),
        dwg: z.number(),
        manual: z.number(),
        merged: z.number(),
      }),
      excluded: z.object({
        legendZone: z.number(),
        pdfOnly: z.number(),
        hiddenLayersOnSheets: z.number(),
        sheetExcluded: z.number().optional(),
      }),
      twinsCollapsed: z.number().optional(),
      composition: z
        .object({
          dwgCounted: z.number(),
          pdfCounted: z.number(),
          unpairedPdfExcluded: z.number(),
        })
        .optional(),
    })
    .optional(),
});
export type Boq = z.infer<typeof boqSchema>;

export const jobDtoSchema = z.object({
  id: z.string(),
  status: jobStatusSchema,
  stage: jobStageSchema,
  percent: z.number(),
  message: z.string().nullable(),
  startedAtIso: z.string().nullable(),
  finishedAtIso: z.string().nullable(),
  updatedAtIso: z.string().nullable().optional(),
  error: z.string().nullable(),
  /** Numeric pipeline stats plus optional workerBuild / engineVersions from JSONB. */
  stats: z.record(z.string(), z.union([z.number(), z.string(), z.record(z.string(), z.string())])).optional(),
});
export type TakeoffJobDto = z.infer<typeof jobDtoSchema>;

export const fileDtoSchema = z.object({ id: z.string(), name: z.string(), kind: sourceKindSchema, sizeBytes: z.number(), uploadedAtIso: z.string(), sha256: z.string().nullable() });
export type TakeoffFileDto = z.infer<typeof fileDtoSchema>;

export const takeoffPersistenceModeSchema = z.enum(['persistent', 'ephemeral']);
export type TakeoffPersistenceMode = z.infer<typeof takeoffPersistenceModeSchema>;

export const analysisSummarySchema = z.object({
  id: z.string(),
  name: z.string(),
  status: analysisStatusSchema,
  plannerKey: z.string(),
  revision: z.number().int(),
  updatedAtIso: z.string(),
  fileCount: z.number(),
  approvedAtIso: z.string().nullable(),
  persistenceMode: takeoffPersistenceModeSchema.default('persistent'),
  archivedAtIso: z.string().nullable().optional(),
  officeId: z.string().uuid().nullable().optional(),
  /** Present when the server loaded the analysis. False means this job does not send the library. */
  useLibrary: z.boolean().optional(),
  officeName: z.string().nullable().optional(),
  /** Absent on every analysis saved before the discipline column exists. Those stay electrical. */
  discipline: z.string().optional(),
});
export type AnalysisSummary = z.infer<typeof analysisSummarySchema>;

/** User edits are APPEND-ONLY events; the effective state is `applyEdits(base, edits)` (pure, see edits.ts). */
export const takeoffEditSchema = z.discriminatedUnion('op', [
  z.object({
    op: z.literal('reclassify'),
    detectionId: z.string(),
    typeKey: z.string().nullable(),
    saveToLibrary: z.boolean().default(false),
    /** Second, explicit step: verify the saved row for later plans. Does not change this plan's quantities. */
    verifyForFuture: z.boolean().optional(),
    /** Save this block name as an alias of an existing library entry. Requires the same geometry and type. */
    linkAsAlias: z.boolean().optional(),
    aliasOfSignature: z.string().min(1).optional(),
  }),
  z.object({
    op: z.literal('assign_consultant'),
    officeId: z.string().uuid(),
    plannerKey: z.string().min(1),
    previousPlannerKey: z.string(),
    useLibrary: z.boolean(),
  }),
  z.object({
    op: z.literal('set_unified_members'),
    members: z.array(z.object({
      analysisId: z.string().uuid(),
      included: z.boolean(),
      building: z.string().max(80).optional(),
      floor: z.string().max(80).optional(),
      area: z.string().max(80).optional(),
      repeat: z.number().positive().max(200).default(1),
      repeatFloors: z.array(z.string().min(1).max(80)).max(200).default([]),
    })).max(200),
  }),
  /** Set or clear an X2 note on one symbol. Null clears the note and leaves the type. */
  z.object({ op: z.literal('set_note'), detectionId: z.string(), tagText: z.string().nullable() }),
  /** Rename the displayed accessory name in the BOQ. Quantity is unchanged. */
  z.object({ op: z.literal('set_label'), detectionId: z.string(), label: z.string().min(1).max(200) }),
  /** Point this mark at a different stored legend row, or clear the match. */
  z.object({ op: z.literal('assign_legend'), detectionId: z.string(), legendRowId: z.string().nullable() }),
  /** Save a legend key to the planner library. No detection is required (zero plan occurrences). */
  z.object({ op: z.literal('save_legend'), legendKey: z.string().min(1), typeKey: z.string().min(1) }),
  z.object({
    op: z.literal('confirm'),
    detectionIds: z.array(z.string()).min(1),
    /** Set when this confirm was copied from a prior analysis of the same DWG. */
    reusedFromAnalysisId: z.string().uuid().optional(),
    actorType: z.enum(['user', 'system']).optional(),
    libraryEntryId: z.string().uuid().optional(),
    knowledgeVersion: z.string().optional(),
    /** User explicitly re-confirms after `unconfirm`. Required for system to override a sticky unconfirm. */
    overrideUnconfirm: z.boolean().optional(),
  }),
  z.object({
    op: z.literal('unconfirm'),
    detectionIds: z.array(z.string()).min(1),
  }),
  z.object({ op: z.literal('delete'), detectionId: z.string() }),
  z.object({ op: z.literal('restore'), detectionId: z.string() }),
  /** Keep the mark on the plan, but drop it from BOQ / review / export. */
  z.object({ op: z.literal('set_boq_excluded'), detectionId: z.string(), excluded: z.boolean() }),
  z.object({ op: z.literal('add'), tempId: z.string(), sheetKey: z.string(), x: z.number(), y: z.number(), typeKey: z.string().nullable() }),
  z.object({ op: z.literal('move'), detectionId: z.string(), x: z.number(), y: z.number() }),
  z.object({ op: z.literal('set_floor'), sheetKey: z.string(), floorLabel: z.string().nullable() }),
  z.object({
    op: z.literal('set_sheet_multiplier'),
    sheetKey: z.string(),
    multiplier: z.number().positive().nullable(),
  }),
  z.object({ op: z.literal('set_scale'), sheetKey: z.string(), ratio: z.number().positive() }),
  z.object({ op: z.literal('upsert_area'), area: areaSchema }),
  z.object({ op: z.literal('delete_area'), areaId: z.string() }),
  z.object({
    op: z.literal('set_sheet_included'),
    fileId: z.string(),
    sheetKey: z.string(),
    included: z.boolean(),
  }),
  z.object({
    op: z.literal('pair_sheets'),
    pdfFileId: z.string(),
    pdfSheetKey: z.string(),
    dwgFileId: z.string(),
    dwgSheetKey: z.string(),
  }),
  z.object({
    op: z.literal('unpair_sheets'),
    pdfFileId: z.string(),
    pdfSheetKey: z.string(),
    dwgFileId: z.string(),
    dwgSheetKey: z.string(),
  }),
  /** Separate from per-item review: the user checked the plan for devices the engine missed. */
  z.object({ op: z.literal('confirm_plan_review'), confirmed: z.boolean() }),
  /** Drop a linear run from the BOQ. The geometry stays on the plan. */
  z.object({ op: z.literal('set_linear_excluded'), linearId: z.string().min(1), excluded: z.boolean() }),
  /**
   * User-verified length audit. The number is stored on the run.
   * It becomes BOQ metres only when that run's scale is already verified.
   */
  z.object({
    op: z.literal('set_linear_length'),
    linearId: z.string().min(1),
    lengthMeters: z.number().finite().nonnegative(),
  }),
  /** Confirm linear measurements. Does not invent metres or a scale. */
  z.object({ op: z.literal('confirm_linear'), linearIds: z.array(z.string().min(1)).min(1) }),
  z.object({
    op: z.literal('calibrate_distance'),
    sheetKey: z.string().min(1),
    x1: z.number().finite(),
    y1: z.number().finite(),
    x2: z.number().finite(),
    y2: z.number().finite(),
    knownMeters: z.number().positive().finite(),
  }),
  z.object({ op: z.literal('set_linear_type'), linearId: z.string().min(1), typeKey: z.string().nullable() }),
  z.object({ op: z.literal('set_linear_diameter'), linearId: z.string().min(1), diameterMm: z.number().positive().finite().nullable() }),
  z.object({ op: z.literal('set_linear_material'), linearId: z.string().min(1), material: z.string().max(80).nullable() }),
  z.object({
    op: z.literal('set_linear_points'),
    linearId: z.string().min(1),
    points: z.array(z.tuple([z.number(), z.number()])).min(2),
  }),
  z.object({ op: z.literal('append_linear_point'), linearId: z.string().min(1), x: z.number().finite(), y: z.number().finite() }),
  z.object({ op: z.literal('remove_linear_vertex'), linearId: z.string().min(1), index: z.number().int().nonnegative() }),
  z.object({ op: z.literal('split_linear'), linearId: z.string().min(1), vertexIndex: z.number().int().positive(), newId: z.string().min(1) }),
  z.object({ op: z.literal('join_linear'), keepId: z.string().min(1), dropId: z.string().min(1) }),
  z.object({ op: z.literal('reset_linear'), linearId: z.string().min(1) }),
]);
export type TakeoffEdit = z.infer<typeof takeoffEditSchema>;

export const completenessLayerStatusSchema = z.enum(['green', 'blocked', 'unknown']);
export type CompletenessLayerStatus = z.infer<typeof completenessLayerStatusSchema>;

export const completenessSnapshotSchema = z.object({
  technical: completenessLayerStatusSchema,
  identification: completenessLayerStatusSchema,
  classification: completenessLayerStatusSchema,
  quantities: completenessLayerStatusSchema,
  autoConfirmEligible: completenessLayerStatusSchema,
  finalProduce: completenessLayerStatusSchema,
  conversionIntegrity: z.enum(['ok', 'lossy', 'unknown']),
  /**
   * Measured objects dropped in DWG conversion. Omitted when the worker did not count.
   * A positive count blocks produce even if `conversionIntegrity` is `ok`.
   * `0` does not promote `unknown`.
   */
  conversionDropCount: z.number().int().nonnegative().optional(),
  linearIngestEnabled: z.boolean(),
  templateRequiresLengths: z.boolean(),
  autoConfirmEnabled: z.boolean(),
});
export type CompletenessSnapshotDto = z.infer<typeof completenessSnapshotSchema>;

export const exceptionQueueKindSchema = z.enum([
  'hard_hold',
  'unclassified',
  'legend_conflict',
  'conversion',
  'orphan_edit',
  'linear_unscaled',
  'multi_accessory',
  'detail_duplicate',
  'install_unknown',
]);
export type ExceptionQueueKind = z.infer<typeof exceptionQueueKindSchema>;
export const exceptionQueueItemSchema = z.object({
  id: z.string(),
  kind: exceptionQueueKindSchema,
  detectionId: z.string().optional(),
  linearId: z.string().optional(),
  sheetKey: z.string().optional(),
  reason: reviewReasonSchema.optional(),
  message: z.string(),
});
export type ExceptionQueueItem = z.infer<typeof exceptionQueueItemSchema>;

export const revisionBoqDiffKindSchema = z.enum(['added', 'removed', 'qty_changed', 'length_changed', 'area_changed']);
export const revisionBoqDiffRowSchema = z.object({
  kind: revisionBoqDiffKindSchema,
  itemKey: z.string(),
  typeKey: z.string().nullable().optional(),
  floorLabel: z.string().nullable().optional(),
  previousQty: z.number().nullable(),
  nextQty: z.number().nullable(),
  previousLengthMeters: z.number().nullable().optional(),
  nextLengthMeters: z.number().nullable().optional(),
  previousAreaM2: z.number().nullable().optional(),
  nextAreaM2: z.number().nullable().optional(),
});
export type RevisionBoqDiffRow = z.infer<typeof revisionBoqDiffRowSchema>;

export const takeoffApprovalSummarySchema = z.object({
  id: z.string().uuid(),
  approvedAtIso: z.string(),
  reopenedAtIso: z.string().nullable(),
  ruleSetVersion: z.number().int(),
  /** 1-based order among approvals for this analysis (oldest = 1). */
  sequence: z.number().int().positive(),
});
export type TakeoffApprovalSummary = z.infer<typeof takeoffApprovalSummarySchema>;

/** Everything the review screen needs in one round trip. `revision` is the optimistic-concurrency token. */
export const analysisViewSchema = z.object({
  summary: analysisSummarySchema,
  files: z.array(fileDtoSchema),
  sheets: z.array(sheetDtoSchema),
  detections: z.array(effectiveDetectionSchema),
  areas: z.array(areaSchema),
  boq: boqSchema,
  catalog: z.array(catalogTypeSchema),
  ruleSet: measurementRuleSetSchema,
  lastJob: jobDtoSchema.nullable(),
  /** Warnings/errors from the latest successful job (`[]` when none). Includes persisted worker + sheet-derived rows. */
  workerWarnings: z.array(analysisWorkerWarningSchema).default([]),
  /** Same as `lastJob.stats` when present; convenience for limits/metrics panels. */
  workerStats: z.record(z.string(), z.union([z.number(), z.string(), z.record(z.string(), z.string())])).default({}),
  /** Legend rows from the latest ingested job. Empty on older analyses. */
  legend: z.array(workerLegendEntrySchema).default([]),
  /** Linear runs from the latest ingested job. Empty until Wave 2 ingest is wired. */
  linear: z.array(workerLinearSchema).default([]),
  permissions: z.object({
    canRun: z.boolean(),
    canEdit: z.boolean(),
    canApprove: z.boolean(),
    canManageLibrary: z.boolean(),
    canReopen: z.boolean(),
    canPickFromProjectCloud: z.boolean(),
    canPurgeEphemeral: z.boolean(),
    /** Owner-only historical library recovery. Absent on older payloads. */
    canRecoverLibrary: z.boolean().optional(),
  }),
  /** Append-only edit log (when server sends it). Drives sheet inclusion / pairing UI. */
  appliedEdits: z.array(takeoffEditSchema).optional(),
  /** True only after an explicit plan-completeness confirmation that later quantity edits have not cleared. */
  planReviewConfirmed: z.boolean().optional(),
  unified: z.object({
    active: z.boolean(),
    locked: z.boolean(),
    plans: z.array(z.object({
      analysisId: z.string(),
      fileName: z.string(),
      plannerKey: z.string(),
      officeName: z.string().nullable(),
      trade: z.string(),
      building: z.string(),
      floor: z.string(),
      area: z.string(),
      repeat: z.number(),
      repeatFloors: z.array(z.string()),
      status: z.string(),
      approved: z.boolean(),
      counted: z.number(),
      needsReview: z.number(),
      included: z.boolean(),
      blockedReason: z.string().nullable(),
    })),
    warnings: z.array(z.string()),
  }).optional(),
  completeness: completenessSnapshotSchema.optional(),
  exceptionQueue: z.array(exceptionQueueItemSchema).optional(),
  orphanEdits: z.array(takeoffEditSchema).optional(),
});
export type AnalysisView = z.infer<typeof analysisViewSchema>;

export type ExportKind = 'xlsx' | 'boq-pdf' | 'annotated-pdf';

export type TakeoffDesignOffice = {
  readonly id: string;
  readonly name: string;
  readonly isDefault: boolean;
};

/** What server actions expose. Server actions implement it (Agent 5); the UI consumes it (Agent 4). */
export interface TakeoffClientApi {
  listAnalyses(projectId: string, options?: { includeArchived?: boolean }): Promise<AnalysisSummary[]>;
  renameAnalysis(analysisId: string, name: string): Promise<void>;
  archiveAnalysis(analysisId: string): Promise<void>;
  restoreAnalysis(analysisId: string): Promise<void>;
  deleteAnalysis(analysisId: string): Promise<void>;
  createAnalysis(
    projectId: string,
    input: { name: string; plannerKey?: string; officeId?: string | null; useLibrary?: boolean; discipline?: string },
  ): Promise<AnalysisSummary>;
  /** Open the project's draft unified takeoff, creating it once if needed. */
  openUnifiedTakeoff(projectId: string): Promise<{ analysisId: string }>;
  assignAnalysisConsultant(
    analysisId: string,
    input: { officeId: string; useLibrary: boolean },
    expectedRevision: number,
  ): Promise<AnalysisView>;
  getLibraryRecovery(analysisId: string): Promise<LibraryRecoveryView>;
  saveLibraryCandidates(
    analysisId: string,
    input: {
      groups: readonly { signature: string; geometryHash: string; typeKey: string }[];
      verifyForFuture: boolean;
    },
  ): Promise<LibraryCandidateSaveResult>;
  listDesignOffices(): Promise<TakeoffDesignOffice[]>;
  createDesignOffice(input: { name: string }): Promise<TakeoffDesignOffice>;
  renameDesignOffice(officeId: string, name: string): Promise<TakeoffDesignOffice>;
  setDefaultDesignOffice(officeId: string): Promise<TakeoffDesignOffice>;
  /** Includes `workerWarnings` and `workerStats` from the latest successful job (default empty). */
  getAnalysisView(analysisId: string): Promise<AnalysisView>;
  /** Registers a file slot; bytes go through the chunk transport (see upload-transport). */
  getTakeoffInputCapabilities(projectId: string): Promise<{
    persistenceDefault: TakeoffPersistenceMode;
    canPickFromProjectCloud: boolean;
    canManageLibrary: boolean;
  }>;
  beginFileUpload(analysisId: string, input: { name: string; sizeBytes: number; kind: TakeoffSourceKind }): Promise<{ fileId: string; chunkBytes: number }>;
  linkCloudFile(
    analysisId: string,
    input: { providerFileId: string; fileName: string; mimeType: string; parentFolderId: string },
  ): Promise<{ fileId: string; kind: TakeoffSourceKind }>;
  purgeEphemeralTakeoff(analysisId: string): Promise<void>;
  startAnalysis(
    analysisId: string,
    input: {
      fileIds: string[];
      pairing?: { pdfFileId: string; dwgFileId: string }[];
      sheetKeys?: string[];
      sheetSelection?: { fileId: string; sheetKey: string }[];
      ruleSetId?: string;
      useAi?: boolean;
    },
  ): Promise<{ jobId: string }>;
  getJobProgress(jobId: string): Promise<TakeoffJobDto>;
  cancelJob(jobId: string): Promise<void>;
  /** Throws a typed conflict if `expectedRevision` is stale. Returns the fresh view. */
  applyEdits(analysisId: string, edits: TakeoffEdit[], expectedRevision: number): Promise<AnalysisView>;
  approveAnalysis(analysisId: string, expectedRevision: number): Promise<AnalysisView>;
  reopenAnalysis(analysisId: string, expectedRevision: number): Promise<AnalysisView>;
  listLibrary(plannerKey: string): Promise<SymbolLibraryEntry[]>;
  deleteLibraryEntry(entryId: string): Promise<void>;
  /** Scan DWG/DXF block definitions into proposed library rows. Does not require INSERT. */
  importOfficeLibrary(plannerKey: string, fileIds: string[]): Promise<{ proposedCount: number }>;
  /** Assign a catalog type to office-library rows. Does not verify. */
  assignLibraryTypes(entryIds: string[], typeKey: string): Promise<{ assignedCount: number }>;
  bulkVerifyLibrary(entryIds: string[]): Promise<{ verifiedCount: number }>;
  listLibraryHistory(entryId: string): Promise<LibraryHistoryRow[]>;
  listRuleSets(projectId: string): Promise<MeasurementRuleSet[]>;
  saveRuleSet(projectId: string, ruleSet: MeasurementRuleSet): Promise<MeasurementRuleSet>;
  setAnalysisRuleSet(analysisId: string, ruleSetId: string, expectedRevision: number): Promise<AnalysisView>;
  listCatalog(): Promise<CatalogType[]>;
  saveCatalogType(type: CatalogType): Promise<CatalogType>;
  createCatalogType(input: CatalogTypeCreateInput): Promise<CatalogType>;
  updateCatalogType(input: CatalogTypeUpdateInput): Promise<CatalogType>;
  archiveCatalogType(input: CatalogTypeArchiveInput): Promise<CatalogType>;
  listBoqTemplates(): Promise<TakeoffBoqTemplateSummary[]>;
  saveBoqTemplate(input: TakeoffBoqTemplateDraft): Promise<TakeoffBoqTemplateSummary>;
  /** Returns a same-origin download URL (permission-checked route). */
  requestExport(analysisId: string, kind: ExportKind): Promise<{ url: string; fileName: string }>;
  exportExternalComparison(
    kind: 'xlsx' | 'boq-pdf',
    report: ComparisonReport,
  ): Promise<{ base64: string; fileName: string; mimeType: string }>;
  exportRevisionReport(
    kind: 'xlsx' | 'boq-pdf',
    input: { result: RevisionCompareResult; previousName: string; nextName: string },
  ): Promise<{ base64: string; fileName: string; mimeType: string }>;
  /** Immutable approval snapshots for this analysis (newest first). */
  listAnalysisApprovals(analysisId: string): Promise<TakeoffApprovalSummary[]>;
  /** Layer-1 BOQ diff between two approval snapshots (previous → next). */
  compareApprovalBoq(
    analysisId: string,
    previousApprovalId: string,
    nextApprovalId: string,
  ): Promise<RevisionBoqDiffRow[]>;
}

export type TakeoffBoqTemplateSummary = {
  readonly id: string;
  readonly name: string;
  readonly version: number;
  readonly updatedAtIso: string;
  readonly officeId: string | null;
  /** Present on list/save for template editors; omitted on lightweight client caches when unused. */
  readonly chaptersJson?: unknown;
};

export type TakeoffBoqTemplateDraft = {
  readonly id?: string;
  readonly name: string;
  readonly officeId?: string | null;
  readonly chaptersJson: unknown;
};

/** Typed domain errors the UI must handle (mapped by the server layer). */
export const TAKEOFF_ERROR_CODES = [
  'revision_conflict',
  'analysis_locked_approved',
  'file_type_unsupported',
  'file_too_large',
  'worker_unavailable',
  'job_failed',
  'forbidden',
  'not_found',
  'approval_blocked_review',
  'approval_blocked_plan_review',
  'catalog_duplicate',
  'catalog_invalid',
  'catalog_type_archived',
  'planner_key_required',
  'office_required',
  'library_type_required',
  'library_meaning_conflict',
  'discipline_unknown',
  'discipline_not_enabled',
  'worker_discipline_unsupported',
] as const;
export type TakeoffErrorCode = (typeof TAKEOFF_ERROR_CODES)[number];
