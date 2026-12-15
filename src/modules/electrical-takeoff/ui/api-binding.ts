import * as actions from '../actions';
import type { TakeoffClientApi } from '../domain/contracts';
import { wrapTakeoffAction } from './takeoff-action-wrap';

/** Production UI binding: server actions (Agent 5) satisfy `TakeoffClientApi`. */
export function createProductionTakeoffApi(): TakeoffClientApi {
  return {
    listAnalyses: (projectId, options) => wrapTakeoffAction(() => actions.listAnalyses(projectId, options)),
    renameAnalysis: (analysisId, name) => wrapTakeoffAction(() => actions.renameAnalysis(analysisId, name)),
    archiveAnalysis: (analysisId) => wrapTakeoffAction(() => actions.archiveAnalysis(analysisId)),
    restoreAnalysis: (analysisId) => wrapTakeoffAction(() => actions.restoreAnalysis(analysisId)),
    deleteAnalysis: (analysisId) => wrapTakeoffAction(() => actions.deleteAnalysisAction(analysisId)),
    createAnalysis: (projectId, input) => wrapTakeoffAction(() => actions.createAnalysis(projectId, input)),
    openUnifiedTakeoff: (projectId) => wrapTakeoffAction(() => actions.openUnifiedTakeoff(projectId)),
    assignAnalysisConsultant: (analysisId, input, expectedRevision) =>
      wrapTakeoffAction(() => actions.assignAnalysisConsultant(analysisId, input, expectedRevision)),
    getLibraryRecovery: (analysisId) => wrapTakeoffAction(() => actions.getLibraryRecovery(analysisId)),
    saveLibraryCandidates: (analysisId, input) =>
      wrapTakeoffAction(() => actions.saveLibraryCandidates(analysisId, input)),
    listDesignOffices: () => wrapTakeoffAction(() => actions.listDesignOffices()),
    createDesignOffice: (input) => wrapTakeoffAction(() => actions.createDesignOffice(input)),
    renameDesignOffice: (officeId, name) => wrapTakeoffAction(() => actions.renameDesignOffice(officeId, name)),
    setDefaultDesignOffice: (officeId) => wrapTakeoffAction(() => actions.setDefaultDesignOffice(officeId)),
    getAnalysisView: (analysisId) => wrapTakeoffAction(() => actions.getAnalysisView(analysisId)),
    beginFileUpload: (analysisId, input) => wrapTakeoffAction(() => actions.beginFileUpload(analysisId, input)),
    startAnalysis: (analysisId, input) => wrapTakeoffAction(() => actions.startAnalysis(analysisId, input)),
    getJobProgress: (jobId) => wrapTakeoffAction(() => actions.getJobProgress(jobId)),
    cancelJob: (jobId) => wrapTakeoffAction(() => actions.cancelJob(jobId)),
    applyEdits: (analysisId, edits, expectedRevision) =>
      wrapTakeoffAction(() => actions.applyEdits(analysisId, edits, expectedRevision)),
    approveAnalysis: (analysisId, expectedRevision) =>
      wrapTakeoffAction(() => actions.approveAnalysis(analysisId, expectedRevision)),
    reopenAnalysis: (analysisId, expectedRevision) =>
      wrapTakeoffAction(() => actions.reopenAnalysis(analysisId, expectedRevision)),
    listLibrary: (plannerKey) => wrapTakeoffAction(() => actions.listLibrary(plannerKey)),
    deleteLibraryEntry: (entryId) => wrapTakeoffAction(() => actions.deleteLibraryEntry(entryId)),
    importOfficeLibrary: (plannerKey, fileIds) =>
      wrapTakeoffAction(() => actions.importOfficeLibrary(plannerKey, fileIds)),
    assignLibraryTypes: (entryIds, typeKey) =>
      wrapTakeoffAction(() => actions.assignLibraryTypes(entryIds, typeKey)),
    bulkVerifyLibrary: (entryIds) => wrapTakeoffAction(() => actions.bulkVerifyLibrary(entryIds)),
    listLibraryHistory: (entryId) => wrapTakeoffAction(() => actions.listLibraryHistory(entryId)),
    listRuleSets: (projectId) => wrapTakeoffAction(() => actions.listRuleSets(projectId)),
    saveRuleSet: (projectId, ruleSet) => wrapTakeoffAction(() => actions.saveRuleSet(projectId, ruleSet)),
    setAnalysisRuleSet: (analysisId, ruleSetId, expectedRevision) =>
      wrapTakeoffAction(() => actions.setAnalysisRuleSet(analysisId, ruleSetId, expectedRevision)),
    listCatalog: () => wrapTakeoffAction(() => actions.listCatalog()),
    saveCatalogType: (type) => wrapTakeoffAction(() => actions.saveCatalogType(type)),
    createCatalogType: (input) => wrapTakeoffAction(() => actions.createCatalogType(input)),
    updateCatalogType: (input) => wrapTakeoffAction(() => actions.updateCatalogType(input)),
    archiveCatalogType: (input) => wrapTakeoffAction(() => actions.archiveCatalogType(input)),
    listBoqTemplates: () => wrapTakeoffAction(() => actions.listBoqTemplates()),
    saveBoqTemplate: (input) => wrapTakeoffAction(() => actions.saveBoqTemplate(input)),
    requestExport: (analysisId, kind) => wrapTakeoffAction(() => actions.requestExport(analysisId, kind)),
    exportExternalComparison: (kind, report) => wrapTakeoffAction(() => actions.exportExternalComparison(kind, report)),
    exportRevisionReport: (kind, input) => wrapTakeoffAction(() => actions.exportRevisionReport(kind, input)),
    listAnalysisApprovals: (analysisId) =>
      wrapTakeoffAction(() => actions.listAnalysisApprovals(analysisId)),
    compareApprovalBoq: (analysisId, previousApprovalId, nextApprovalId) =>
      wrapTakeoffAction(() => actions.compareApprovalBoq(analysisId, previousApprovalId, nextApprovalId)),
    getTakeoffInputCapabilities: (projectId) =>
      wrapTakeoffAction(() => actions.getTakeoffInputCapabilities(projectId)),
    linkCloudFile: (analysisId, input) =>
      wrapTakeoffAction(() => actions.linkTakeoffCloudFileAction(analysisId, input)),
    purgeEphemeralTakeoff: (analysisId) => wrapTakeoffAction(() => actions.purgeEphemeralTakeoffAction(analysisId)),
  };
}