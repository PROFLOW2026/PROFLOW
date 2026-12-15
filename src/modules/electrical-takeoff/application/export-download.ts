import 'server-only';

import {
  TAKEOFF_CONTRACT_VERSION,
  type ExportKind,
  exportAnnotatedPdfRequestSchema,
  exportBoqPdfRequestSchema,
} from '../domain/contracts';
import { assertAnalysisAccess, internalActorFrom, takeoffOrgScope, type TakeoffActor } from './access';
import { buildAnalysisView } from './get-analysis-view';
import { exportTakeoffBoqXlsx } from './export-xlsx';
import { loadBoqTemplateDocumentForOfficeDb } from './boq-templates';
import { takeoffDeps } from '../server';
import {
  findAnalysis,
  latestSuccessfulJob,
  listDetectionsForJob,
  listFilesForAnalysis,
  listSheetsForJob,
} from '../data/takeoff.repository';
import { buildTemplateExportRows } from '../domain/boq-template';
import type { EffectiveDetection } from '../domain/contracts';
import { sealJobToken } from './worker-token';
import { takeoffNotFound } from '../domain/errors';
import type { OrgContext } from '@/shared/auth/context';
import { isUndeterminedQuantityLine, undeterminedQuantityRemarkHe, classifyLegendText } from '../domain/legend-identity';
import { unifiedPdfLines, unifiedPdfSubtitle } from '../domain/unified-boq';
import type { ComparisonReport } from '../domain/external-boq';
import type { RevisionCompareResult } from '../domain/revision-instances';

/** Safe Content-Disposition for Hebrew / non-ASCII takeoff export filenames (RFC 5987). */
const LEGEND_PDF = /מקרא|legend|מפתח/i;
const ANNOTATED_DET_CAP = 400;

function isLegendPdfName(name: string): boolean {
  return LEGEND_PDF.test(name);
}

/** Runtime origin for worker file GET URLs (not client-bundled). Prefer TAKEOFF_WORKER_FILE_ORIGIN in harness/E2E. */
export function resolveTakeoffWorkerFileOrigin(): string {
  const explicit =
    process.env.TAKEOFF_WORKER_FILE_ORIGIN?.trim() ||
    process.env.TAKEOFF_EXPORT_ORIGIN?.trim() ||
    process.env.APP_URL?.trim();
  if (explicit) return explicit.replace(/\/$/, '');
  const baked = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (baked) return baked.replace(/\/$/, '');
  return 'http://127.0.0.1:3100';
}

export function resolveAnnotatedExportTarget(
  files: Awaited<ReturnType<typeof listFilesForAnalysis>>,
  rawSheets: Awaited<ReturnType<typeof listSheetsForJob>>,
  jobRequest: Record<string, unknown> | null | undefined,
  detections: readonly EffectiveDetection[],
  detectionFileIdById: ReadonlyMap<string, string>,
): {
  pdf: (typeof files)[number];
  sheet: (typeof rawSheets)[number];
  overlayDetections: EffectiveDetection[];
} | null {
  const pairing = (jobRequest?.pairing as { pdfFileId: string; dwgFileId: string }[] | undefined) ?? [];
  const pairedPdfIds = new Set(pairing.map((p) => p.pdfFileId));
  const pdfs = files.filter((f) => f.kind === 'pdf' && f.uploadState === 'complete');
  const pdf =
    pdfs.find((f) => pairedPdfIds.has(f.id) && !isLegendPdfName(f.name)) ??
    pdfs.find((f) => !isLegendPdfName(f.name)) ??
    pdfs[0];
  if (!pdf) return null;
  const sheet =
    rawSheets.find((s) => s.fileId === pdf.id && s.sheetKey === 'p1') ??
    rawSheets.find((s) => s.fileId === pdf.id) ??
    rawSheets[0];
  if (!sheet) return null;
  const overlayDetections = detections
    .filter(
      (d) =>
        detectionFileIdById.get(d.id) === sheet.fileId &&
        d.sheetKey === sheet.sheetKey &&
        Number.isFinite(d.x) &&
        Number.isFinite(d.y),
    )
    .slice(0, ANNOTATED_DET_CAP);
  return { pdf, sheet, overlayDetections };
}

export function takeoffExportDownloadHeaders(fileName: string, mimeType: string): HeadersInit {
  const asciiFallback = fileName.replace(/[^\w.\-]+/g, '_') || 'takeoff-export.bin';
  const encoded = encodeURIComponent(fileName);
  return {
    'Content-Type': mimeType,
    'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`,
    'Cache-Control': 'private, no-store',
  };
}

export async function buildExportBytes(
  actor: TakeoffActor,
  analysisId: string,
  kind: ExportKind,
): Promise<{ bytes: Uint8Array; fileName: string; mimeType: string }> {
  await assertAnalysisAccess(actor, analysisId, 'view');
  const view = await buildAnalysisView(actor, analysisId);
  const { db, organizationId } = takeoffOrgScope(actor);
  const analysisRow = await findAnalysis(db, organizationId, analysisId);
  const template = await loadBoqTemplateDocumentForOfficeDb(db, organizationId, analysisRow?.officeId ?? null);

  if (kind === 'xlsx') {
    const buffer = await exportTakeoffBoqXlsx({
      title: view.summary.name,
      boq: view.boq,
      catalog: view.catalog,
      detections: view.detections,
      sheets: view.sheets,
      approvedAtIso: view.summary.approvedAtIso,
      template,
    });
    return { bytes: new Uint8Array(buffer), fileName: `${view.summary.name}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  }

  const job = await latestSuccessfulJob(db, organizationId, analysisId);
  if (!job) takeoffNotFound();
  const files = await listFilesForAnalysis(db, organizationId, analysisId);

  const secret = process.env.TAKEOFF_WORKER_SECRET;
  if (!secret) throw new Error('worker secret missing');
  const token = sealJobToken(job.id, secret, 1000 * 60 * 15, Date.now());
  const origin = resolveTakeoffWorkerFileOrigin();

  if (kind === 'annotated-pdf') {
    const rawSheets = await listSheetsForJob(db, organizationId, job.id);
    const jobRequest =
      job.requestJson && typeof job.requestJson === 'object' ? (job.requestJson as Record<string, unknown>) : null;
    const baseDetections = await listDetectionsForJob(db, organizationId, job.id);
    const detectionFileIdById = new Map(baseDetections.map((d) => [d.id, d.fileId]));
    const target = resolveAnnotatedExportTarget(files, rawSheets, jobRequest, view.detections, detectionFileIdById);
    if (!target) takeoffNotFound();
    const { pdf, sheet, overlayDetections } = target;
    const body = exportAnnotatedPdfRequestSchema.parse({
      contractVersion: TAKEOFF_CONTRACT_VERSION,
      file: {
        fileId: pdf.id,
        name: pdf.name,
        kind: pdf.kind,
        sizeBytes: pdf.sizeBytes,
        downloadUrl: `${origin}/api/takeoff/worker/file/${job.id}/${pdf.id}`,
      },
      sheet,
      detections: overlayDetections.map((d) => ({
        id: d.id,
        x: d.x,
        y: d.y,
        w: d.w,
        h: d.h,
        typeKey: d.typeKey,
        confidence: d.confidence,
      })),
      styles: view.catalog.map((t) => ({
        typeKey: t.key,
        label: t.nameHe,
        colorHex: t.colorHex,
      })),
      title: view.summary.name,
      boqSummary: view.boq.lines
        .filter((l) => !l.excluded && !isUndeterminedQuantityLine(l))
        .slice(0, 20)
        .map((l) => ({ label: l.label, quantity: l.quantity, unit: l.unit })),
    });
    const bytes = await takeoffDeps.worker.exportAnnotatedPdf({ ...body, jobBearer: token.bearer });
    return { bytes, fileName: `${view.summary.name}-annotated.pdf`, mimeType: 'application/pdf' };
  }

  const pdfTemplateLines = template
    ? buildTemplateExportRows(template, view.boq.lines).map((row) => ({
        label: row.chapterTitle ? `${row.chapterTitle} — ${row.description}` : row.description,
        category: row.chapterTitle || 'כללי',
        unit: row.unit,
        quantity: typeof row.quantity === 'number' ? row.quantity : 0,
        floor: undefined,
        area: undefined,
        status: row.verified ? 'verified' : row.note ?? 'draft',
      }))
    : view.boq.lines.some((line) => (line.sources?.length ?? 0) > 0)
      ? unifiedPdfLines(view.boq.lines)
      : view.boq.lines.map((l) => {
        const undetermined = isUndeterminedQuantityLine(l);
        return {
          label: l.label,
          category: l.category,
          unit: l.unit,
          quantity: undetermined ? 0 : l.quantity,
          floor: l.floor ?? undefined,
          area: l.areaId ?? undefined,
          status: undetermined ? 'כמות לא נקבעה' : l.verified ? 'verified' : 'draft',
        };
      });

  const boqBody = exportBoqPdfRequestSchema.parse({
    contractVersion: TAKEOFF_CONTRACT_VERSION,
    title: view.summary.name,
    subtitle: unifiedPdfSubtitle(view.boq.lines),
    approved: view.summary.status === 'approved',
    generatedAtIso: new Date().toISOString(),
    limitations: [
      ...view.boq.warnings.filter((warning) => !warning.startsWith('תוכניות כלולות')),
      ...view.boq.lines
        .filter((l) => !l.excluded && isUndeterminedQuantityLine(l))
        .map((l) =>
          undeterminedQuantityRemarkHe(
            l.originalLabel ? classifyLegendText(l.originalLabel) : 'device',
            l.symbolCount ?? l.detectionIds.length,
          ),
        ),
    ],
    lines: pdfTemplateLines,
  });
  const bytes = await takeoffDeps.worker.exportBoqPdf(boqBody);
  return { bytes, fileName: `${view.summary.name}-boq.pdf`, mimeType: 'application/pdf' };
}

const COMPARISON_STATUS_HE: Record<string, string> = {
  match: 'כמות תואמת',
  higher: 'כמות גבוהה יותר ב-EXLFY',
  lower: 'כמות נמוכה יותר ב-EXLFY',
  missing_external: 'סעיף חסר בכתב החיצוני',
  missing_internal: 'סעיף שלא נמצא ב-EXLFY',
  unit_mismatch: 'יחידת מידה שונה',
  needs_review: 'התאמה הדורשת בדיקה',
  insufficient: 'אין מספיק מידע להשוואה',
};

export async function renderComparisonPdf(report: ComparisonReport, title: string): Promise<{ bytes: Buffer; fileName: string; mimeType: string }> {
  const boqBody = exportBoqPdfRequestSchema.parse({
    contractVersion: TAKEOFF_CONTRACT_VERSION,
    title,
    subtitle: report.draft ? 'טיוטה. פער מול טיוטה אינו הוכחה לטעות בכתב החיצוני.' : 'השוואה לכתב כמויות חיצוני',
    approved: !report.draft,
    generatedAtIso: new Date().toISOString(),
    limitations: [
      `נבדקו ${report.summary.checked}, תואמים ${report.summary.matched}, פערים ${report.summary.gaps}, חסרים ${report.summary.missing}, לבדיקה ${report.summary.review}.`,
      report.summary.complete ? 'ההשוואה מלאה.' : 'ההשוואה חלקית.',
    ],
    lines: report.rows.slice(0, 200).map((row) => ({
      label: row.externalDescription || row.internalLabel,
      category: row.externalItem || row.typeKey || '',
      unit: row.unit,
      quantity: row.internalQuantity ?? row.externalQuantity ?? 0,
      status: `${COMPARISON_STATUS_HE[row.status] ?? row.status}${row.source ? ` | ${row.source}` : ''}`,
    })),
  });
  const bytes = Buffer.from(await takeoffDeps.worker.exportBoqPdf(boqBody));
  return { bytes, fileName: 'boq-comparison.pdf', mimeType: 'application/pdf' };
}

export async function renderRevisionPdf(input: {
  result: RevisionCompareResult;
  previousName: string;
  nextName: string;
}): Promise<{ bytes: Buffer; fileName: string; mimeType: string }> {
  const boqBody = exportBoqPdfRequestSchema.parse({
    contractVersion: TAKEOFF_CONTRACT_VERSION,
    title: 'השוואת רוויזיות',
    subtitle: `${input.previousName} מול ${input.nextName}`,
    approved: !input.result.partial,
    generatedAtIso: new Date().toISOString(),
    limitations: [
      input.result.alignment.warning ?? 'היישור מאומת.',
      input.result.partial ? 'השוואה חלקית או זמנית.' : 'שתי הרוויזיות מאושרות.',
    ],
    lines: input.result.quantities.slice(0, 200).map((row) => ({
      label: row.label,
      category: row.typeKey ?? '',
      unit: row.unit,
      quantity: row.net,
      status: `ישן ${row.previous}, חדש ${row.next}, נוספו ${row.added}, הוסרו ${row.removed}, הוזזו ${row.moved}`,
    })),
  });
  const bytes = Buffer.from(await takeoffDeps.worker.exportBoqPdf(boqBody));
  return { bytes, fileName: 'revision-comparison.pdf', mimeType: 'application/pdf' };
}

/** @deprecated prefer `buildExportBytes(actor, …)` */
export async function buildExportBytesForOrgContext(context: OrgContext, analysisId: string, kind: ExportKind) {
  return buildExportBytes(internalActorFrom(context), analysisId, kind);
}