'use server';

import { requireSession, runInOrgContext } from '@/shared/auth/session';
import type { OrgContext } from '@/shared/auth/context';
import { catalogActionFailure, mapTakeoffCaught, TakeoffError, type CatalogActionFailure } from './domain/errors';
import {
  assignLibraryTypesUseCase,
  bulkVerifyLibraryUseCase,
  importOfficeLibraryUseCase,
  listLibraryHistoryUseCase,
} from './application/library-import';
import { listBoqTemplatesUseCase, saveBoqTemplateUseCase } from './application/boq-templates';
import {
  assignAnalysisConsultantUseCase,
  getLibraryRecoveryUseCase,
  saveLibraryCandidatesUseCase,
} from './application/library-recovery';
import type { LibraryCandidateSaveResult, LibraryRecoveryView } from './domain/library-candidates';
import type { ComparisonReport } from './domain/external-boq';
import type { RevisionCompareResult } from './domain/revision-instances';
import {
  createDesignOfficeUseCase,
  listDesignOfficesUseCase,
  renameDesignOfficeUseCase,
  setDefaultDesignOfficeUseCase,
} from './application/design-offices';
import type {
  AnalysisSummary,
  AnalysisView,
  CatalogType,
  CatalogTypeArchiveInput,
  CatalogTypeCreateInput,
  CatalogTypeUpdateInput,
  ExportKind,
  MeasurementRuleSet,
  LibraryHistoryRow,
  SymbolLibraryEntry,
  TakeoffBoqTemplateDraft,
  TakeoffEdit,
  TakeoffJobDto,
  TakeoffSourceKind,
  RevisionBoqDiffRow,
  TakeoffApprovalSummary,
  TakeoffDesignOffice,
} from './domain/contracts';
import {
  compareApprovalBoqUseCase,
  listAnalysisApprovalsUseCase,
} from './application/approval-revisions';
import {
  applyEditsUseCase,
  approveAnalysisUseCase,
  beginFileUploadUseCase,
  cancelJobUseCase,
  createAnalysisUseCase,
  openUnifiedTakeoffUseCase,
  getAnalysisViewUseCase,
  getJobProgressUseCase,
  listAnalysesUseCase,
  archiveCatalogTypeUseCase,
  createCatalogTypeUseCase,
  listCatalogUseCase,
  listLibraryUseCase,
  listRuleSetsUseCase,
  reopenAnalysisUseCase,
  requestExportUseCase,
  saveCatalogTypeUseCase,
  updateCatalogTypeUseCase,
  saveRuleSetUseCase,
  setAnalysisRuleSetUseCase,
  startAnalysisUseCase,
  deleteLibraryEntryUseCase,
  getTakeoffInputCapabilitiesUseCase,
  linkTakeoffCloudFile,
  purgeEphemeralTakeoff,
  renameAnalysisUseCase,
  archiveAnalysisUseCase,
  restoreAnalysisUseCase,
  deleteAnalysisUseCase,
} from './application/use-cases';

async function withOrg<T>(run: (ctx: OrgContext) => Promise<T>): Promise<T> {
  const session = await requireSession();
  if (!session.activeOrganizationId) throw new Error('forbidden');
  try {
    return await runInOrgContext(session.user.id, session.activeOrganizationId, (context) => run(context));
  } catch (error) {
    return mapTakeoffCaught(error);
  }
}

export async function listAnalyses(
  projectId: string,
  options?: { includeArchived?: boolean },
): Promise<AnalysisSummary[]> {
  return withOrg((ctx) => listAnalysesUseCase(ctx, projectId, options));
}

export async function renameAnalysis(analysisId: string, name: string): Promise<void> {
  return withOrg((ctx) => renameAnalysisUseCase(ctx, analysisId, name));
}

export async function archiveAnalysis(analysisId: string): Promise<void> {
  return withOrg((ctx) => archiveAnalysisUseCase(ctx, analysisId));
}

export async function restoreAnalysis(analysisId: string): Promise<void> {
  return withOrg((ctx) => restoreAnalysisUseCase(ctx, analysisId));
}

export async function deleteAnalysisAction(analysisId: string): Promise<void> {
  return withOrg((ctx) => deleteAnalysisUseCase(ctx, analysisId));
}

export async function openUnifiedTakeoff(projectId: string): Promise<{ analysisId: string }> {
  return withOrg((ctx) => openUnifiedTakeoffUseCase(ctx, projectId));
}

export async function createAnalysis(
  projectId: string,
  input: { name: string; plannerKey?: string; officeId?: string | null; useLibrary?: boolean; discipline?: string },
): Promise<AnalysisSummary> {
  return withOrg((ctx) => createAnalysisUseCase(ctx, projectId, input));
}

export async function assignAnalysisConsultant(
  analysisId: string,
  input: { officeId: string; useLibrary: boolean },
  expectedRevision: number,
): Promise<AnalysisView> {
  return withOrg((ctx) => assignAnalysisConsultantUseCase(ctx, analysisId, input, expectedRevision));
}

export async function getLibraryRecovery(analysisId: string): Promise<LibraryRecoveryView> {
  return withOrg((ctx) => getLibraryRecoveryUseCase(ctx, analysisId));
}

export async function saveLibraryCandidates(
  analysisId: string,
  input: {
    groups: readonly { signature: string; geometryHash: string; typeKey: string }[];
    verifyForFuture: boolean;
  },
): Promise<LibraryCandidateSaveResult> {
  return withOrg((ctx) => saveLibraryCandidatesUseCase(ctx, analysisId, input));
}

export async function listDesignOffices(): Promise<TakeoffDesignOffice[]> {
  return withOrg((ctx) => listDesignOfficesUseCase(ctx));
}

export async function createDesignOffice(input: { name: string }): Promise<TakeoffDesignOffice> {
  return withOrg((ctx) => createDesignOfficeUseCase(ctx, input));
}

export async function renameDesignOffice(officeId: string, name: string): Promise<TakeoffDesignOffice> {
  return withOrg((ctx) => renameDesignOfficeUseCase(ctx, officeId, name));
}

export async function setDefaultDesignOffice(officeId: string): Promise<TakeoffDesignOffice> {
  return withOrg((ctx) => setDefaultDesignOfficeUseCase(ctx, officeId));
}

export async function getAnalysisView(analysisId: string): Promise<AnalysisView> {
  return withOrg((ctx) => getAnalysisViewUseCase(ctx, analysisId));
}

export async function beginFileUpload(
  analysisId: string,
  input: { name: string; sizeBytes: number; kind: TakeoffSourceKind },
): Promise<{ fileId: string; chunkBytes: number }> {
  return withOrg((ctx) => beginFileUploadUseCase(ctx, analysisId, input));
}

export async function startAnalysis(
  analysisId: string,
  input: {
    fileIds: string[];
    pairing?: { pdfFileId: string; dwgFileId: string }[];
    sheetKeys?: string[];
    sheetSelection?: { fileId: string; sheetKey: string }[];
    ruleSetId?: string;
    useAi?: boolean;
  },
): Promise<{ jobId: string }> {
  return withOrg((ctx) => startAnalysisUseCase(ctx, analysisId, input));
}

export async function getJobProgress(jobId: string): Promise<TakeoffJobDto> {
  return withOrg((ctx) => getJobProgressUseCase(ctx, jobId));
}

export async function cancelJob(jobId: string): Promise<void> {
  return withOrg((ctx) => cancelJobUseCase(ctx, jobId));
}

export async function applyEdits(analysisId: string, edits: TakeoffEdit[], expectedRevision: number): Promise<AnalysisView> {
  return withOrg((ctx) => applyEditsUseCase(ctx, analysisId, edits, expectedRevision));
}

export async function approveAnalysis(analysisId: string, expectedRevision: number): Promise<AnalysisView> {
  return withOrg((ctx) => approveAnalysisUseCase(ctx, analysisId, expectedRevision));
}

export async function reopenAnalysis(analysisId: string, expectedRevision: number): Promise<AnalysisView> {
  return withOrg((ctx) => reopenAnalysisUseCase(ctx, analysisId, expectedRevision));
}

export async function listLibrary(plannerKey: string): Promise<SymbolLibraryEntry[]> {
  return withOrg((ctx) => listLibraryUseCase(ctx, plannerKey));
}

export async function deleteLibraryEntry(entryId: string): Promise<void> {
  return withOrg((ctx) => deleteLibraryEntryUseCase(ctx, entryId));
}

export async function listRuleSets(projectId: string): Promise<MeasurementRuleSet[]> {
  return withOrg((ctx) => listRuleSetsUseCase(ctx, projectId));
}

export async function saveRuleSet(projectId: string, ruleSet: MeasurementRuleSet): Promise<MeasurementRuleSet> {
  return withOrg((ctx) => saveRuleSetUseCase(ctx, projectId, ruleSet));
}

export async function setAnalysisRuleSet(
  analysisId: string,
  ruleSetId: string,
  expectedRevision: number,
): Promise<AnalysisView> {
  return withOrg((ctx) => setAnalysisRuleSetUseCase(ctx, analysisId, ruleSetId, expectedRevision));
}

export async function listCatalog(): Promise<CatalogType[]> {
  return withOrg((ctx) => listCatalogUseCase(ctx));
}

export async function saveCatalogType(type: CatalogType): Promise<CatalogType> {
  return withOrg((ctx) => saveCatalogTypeUseCase(ctx, type));
}

async function withOrgCatalog(run: (ctx: OrgContext) => Promise<CatalogType>): Promise<CatalogType | CatalogActionFailure> {
  try {
    return await withOrg(run);
  } catch (error) {
    if (error instanceof TakeoffError) return catalogActionFailure(error);
    throw error;
  }
}

export async function createCatalogType(input: CatalogTypeCreateInput): Promise<CatalogType | CatalogActionFailure> {
  return withOrgCatalog((ctx) => createCatalogTypeUseCase(ctx, input));
}

export async function updateCatalogType(input: CatalogTypeUpdateInput): Promise<CatalogType | CatalogActionFailure> {
  return withOrgCatalog((ctx) => updateCatalogTypeUseCase(ctx, input));
}

export async function archiveCatalogType(input: CatalogTypeArchiveInput): Promise<CatalogType | CatalogActionFailure> {
  return withOrgCatalog((ctx) => archiveCatalogTypeUseCase(ctx, input));
}

export async function requestExport(analysisId: string, kind: ExportKind): Promise<{ url: string; fileName: string }> {
  return withOrg((ctx) => requestExportUseCase(ctx, analysisId, kind));
}

export async function exportExternalComparison(
  kind: 'xlsx' | 'boq-pdf',
  report: ComparisonReport,
): Promise<{ base64: string; fileName: string; mimeType: string }> {
  return withOrg(async () => {
    if (kind === 'xlsx') {
      const { exportComparisonXlsx } = await import('./application/export-xlsx');
      const bytes = await exportComparisonXlsx(report);
      return {
        base64: bytes.toString('base64'),
        fileName: 'boq-comparison.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    const { renderComparisonPdf } = await import('./application/export-download');
    const pdf = await renderComparisonPdf(report, 'בדיקת כתב כמויות חיצוני');
    return { base64: pdf.bytes.toString('base64'), fileName: pdf.fileName, mimeType: pdf.mimeType };
  });
}

export async function exportRevisionReport(
  kind: 'xlsx' | 'boq-pdf',
  input: { result: RevisionCompareResult; previousName: string; nextName: string },
): Promise<{ base64: string; fileName: string; mimeType: string }> {
  return withOrg(async () => {
    if (kind === 'xlsx') {
      const { exportRevisionXlsx } = await import('./application/export-xlsx');
      const bytes = await exportRevisionXlsx(input);
      return {
        base64: bytes.toString('base64'),
        fileName: 'revision-comparison.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      };
    }
    const { renderRevisionPdf } = await import('./application/export-download');
    const pdf = await renderRevisionPdf(input);
    return { base64: pdf.bytes.toString('base64'), fileName: pdf.fileName, mimeType: pdf.mimeType };
  });
}

export async function getTakeoffInputCapabilities(projectId: string) {
  return withOrg((ctx) => getTakeoffInputCapabilitiesUseCase(ctx, projectId));
}

export async function linkTakeoffCloudFileAction(
  analysisId: string,
  input: { providerFileId: string; fileName: string; mimeType: string; parentFolderId: string },
) {
  return withOrg((ctx) => linkTakeoffCloudFile(ctx, analysisId, input));
}

export async function purgeEphemeralTakeoffAction(analysisId: string): Promise<void> {
  return withOrg((ctx) => purgeEphemeralTakeoff(ctx, analysisId));
}

export async function importOfficeLibrary(plannerKey: string, fileIds: string[]): Promise<{ proposedCount: number }> {
  return withOrg((ctx) => importOfficeLibraryUseCase(ctx, plannerKey, fileIds));
}

export async function bulkVerifyLibrary(entryIds: string[]): Promise<{ verifiedCount: number }> {
  return withOrg((ctx) => bulkVerifyLibraryUseCase(ctx, entryIds));
}

export async function assignLibraryTypes(
  entryIds: string[],
  typeKey: string,
): Promise<{ assignedCount: number }> {
  return withOrg((ctx) => assignLibraryTypesUseCase(ctx, entryIds, typeKey));
}

export async function listLibraryHistory(entryId: string): Promise<LibraryHistoryRow[]> {
  return withOrg((ctx) => listLibraryHistoryUseCase(ctx, entryId));
}

export async function listBoqTemplates() {
  return withOrg((ctx) => listBoqTemplatesUseCase(ctx));
}

export async function saveBoqTemplate(input: TakeoffBoqTemplateDraft) {
  return withOrg((ctx) => saveBoqTemplateUseCase(ctx, input));
}

export async function listAnalysisApprovals(analysisId: string): Promise<TakeoffApprovalSummary[]> {
  return withOrg((ctx) => listAnalysisApprovalsUseCase(ctx, analysisId));
}

export async function compareApprovalBoq(
  analysisId: string,
  previousApprovalId: string,
  nextApprovalId: string,
): Promise<RevisionBoqDiffRow[]> {
  return withOrg((ctx) => compareApprovalBoqUseCase(ctx, analysisId, previousApprovalId, nextApprovalId));
}