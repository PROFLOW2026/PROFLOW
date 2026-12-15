import type {
  AnalysisSummary,
  AnalysisView,
  Boq,
  CatalogType,
  ExportKind,
  MeasurementRuleSet,
  SymbolLibraryEntry,
  TakeoffClientApi,
  TakeoffDesignOffice,
  TakeoffEdit,
  TakeoffJobDto,
  TakeoffSourceKind,
  WorkerDetection,
} from '../domain/contracts';
import { diffApprovedBoq } from '../domain/revision-boq-diff';
import { resolveDiscipline } from '../domain/discipline-profile';
import {
  DEMO_ANALYSIS_ID,
  DEMO_PROJECT_ID,
  buildDemoAnalysisView,
  buildDemoDetections,
  buildEmptyAnalysisSummary,
} from './fixtures/demo-fixture';
import { REAL7155_ANALYSIS_ID, getReal7155Fixture } from './fixtures/real7155-fixture';
import { PINS_ANALYSIS_ID, getPinsFixture } from './fixtures/pins-fixture';
import { effectiveToWorker, rebuildViewFromEdits } from './domain-preview';
import { buildLegendLibraryEntry } from '../domain/library';
import { buildLibraryRecovery } from '../domain/library-candidates';
import { TakeoffError } from '../domain/errors';
import { takeoffBoqApprovalBlocked } from '../domain/legend-identity';
import { TakeoffRevisionConflictError } from './takeoff-errors';
import {
  applyOrgDisplayName,
  buildCustomCatalogType,
  findActiveNameDuplicate,
  isDefaultCatalogKey,
} from '../domain/catalog';
import type { CatalogTypeArchiveInput, CatalogTypeCreateInput, CatalogTypeUpdateInput } from '../domain/contracts';

export { TakeoffRevisionConflictError };

type MockApprovalSnapshot = {
  id: string;
  approvedAtIso: string;
  reopenedAtIso: string | null;
  ruleSetVersion: number;
  boq: Boq;
};

type AnalysisRecord = {
  view: AnalysisView;
  workerBase: WorkerDetection[];
  edits: TakeoffEdit[];
  approvals: MockApprovalSnapshot[];
};

type Store = {
  analyses: Map<string, AnalysisRecord>;
  projectIndex: Map<string, string[]>;
  jobs: Map<string, TakeoffJobDto>;
  libraries: Map<string, SymbolLibraryEntry[]>;
  ruleSets: MeasurementRuleSet[];
  offices: TakeoffDesignOffice[];
};

function toWorkerBase(detections: ReturnType<typeof buildDemoDetections>, fileId = 'file-demo-pdf') {
  return detections.map((d) => effectiveToWorker(d, fileId));
}

function patchStoreCatalog(store: Store, type: CatalogType): void {
  for (const record of store.analyses.values()) {
    const map = new Map(record.view.catalog.map((row) => [row.key, row]));
    map.set(type.key, type);
    record.view = { ...record.view, catalog: [...map.values()] };
  }
}

function bumpRecord(record: AnalysisRecord, edits: TakeoffEdit[]): AnalysisRecord {
  const mergedEdits = [...record.edits, ...edits];
  const view = rebuildViewFromEdits({
    view: record.view,
    workerBase: record.workerBase,
    edits: mergedEdits,
  });
  view.summary.revision += edits.length;
  return { view, workerBase: record.workerBase, edits: mergedEdits, approvals: record.approvals };
}

function toApprovalSummaries(approvals: MockApprovalSnapshot[]) {
  const chronological = [...approvals].sort((a, b) => a.approvedAtIso.localeCompare(b.approvedAtIso));
  const indexById = new Map(chronological.map((row, index) => [row.id, index + 1]));
  return [...approvals]
    .sort((a, b) => b.approvedAtIso.localeCompare(a.approvedAtIso))
    .map((row) => ({
      id: row.id,
      approvedAtIso: row.approvedAtIso,
      reopenedAtIso: row.reopenedAtIso,
      ruleSetVersion: row.ruleSetVersion,
      sequence: indexById.get(row.id) ?? 1,
    }));
}

export type TakeoffMockFixture = 'default' | 'real7155' | 'pins';

function freshStore(fixture: TakeoffMockFixture = 'default'): Store {
  const detections = buildDemoDetections();
  const demoView = rebuildViewFromEdits({
    view: buildDemoAnalysisView(detections),
    workerBase: toWorkerBase(detections),
    edits: [],
  });
  const record: AnalysisRecord = { view: demoView, workerBase: toWorkerBase(detections), edits: [], approvals: [] };

  const analyses = new Map([[demoView.summary.id, record]]);
  const projectList = [demoView.summary.id];

  if (fixture === 'real7155') {
    const { view, workerBase } = getReal7155Fixture();
    const realView = rebuildViewFromEdits({ view, workerBase, edits: [] });
    analyses.set(REAL7155_ANALYSIS_ID, { view: realView, workerBase, edits: [], approvals: [] });
    projectList.unshift(REAL7155_ANALYSIS_ID);
  }

  if (fixture === 'pins') {
    const { view, workerBase } = getPinsFixture();
    const pinsView = rebuildViewFromEdits({ view, workerBase, edits: [] });
    analyses.set(PINS_ANALYSIS_ID, { view: pinsView, workerBase, edits: [], approvals: [] });
    projectList.unshift(PINS_ANALYSIS_ID);
  }

  return {
    analyses,
    projectIndex: new Map([[DEMO_PROJECT_ID, projectList]]),
    jobs: new Map(),
    libraries: new Map([['planner-demo', []], ['7155_light_g', []]]),
    ruleSets: [demoView.ruleSet],
    offices: [{ id: 'office-demo', name: 'משרד הדגמה', isDefault: true }],
  };
}

let activeFixture: TakeoffMockFixture = 'default';
let store = freshStore(activeFixture);

function storeLegendLibrarySaves(plannerKey: string, edits: readonly TakeoffEdit[]): void {
  const existing = store.libraries.get(plannerKey) ?? [];
  let next = existing;
  for (const edit of edits) {
    if (edit.op !== 'save_legend') continue;
    const entry = buildLegendLibraryEntry({
      id: `legend-lib-${edit.legendKey}`,
      plannerKey,
      legendKey: edit.legendKey,
      typeKey: edit.typeKey,
    });
    next = [
      ...next.filter((row) => !(row.signatureKind === entry.signatureKind && row.signature === entry.signature)),
      entry,
    ];
  }
  if (next !== existing) store.libraries.set(plannerKey, next);
}

export function resetTakeoffMockStore(fixture: TakeoffMockFixture = activeFixture): void {
  activeFixture = fixture;
  store = freshStore(fixture);
}

export function createMockTakeoffApi(fixture: TakeoffMockFixture = 'default'): TakeoffClientApi {
  if (fixture !== activeFixture) resetTakeoffMockStore(fixture);
  return {
    async listAnalyses(projectId: string, options?: { includeArchived?: boolean }) {
      const ids = store.projectIndex.get(projectId) ?? [];
      return ids
        .map((id) => store.analyses.get(id)?.view.summary)
        .filter((s): s is AnalysisSummary => Boolean(s))
        .filter((s) => options?.includeArchived || !s.archivedAtIso);
    },

    async renameAnalysis(analysisId: string, name: string) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      record.view = { ...record.view, summary: { ...record.view.summary, name } };
    },

    async archiveAnalysis(analysisId: string) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      record.view = {
        ...record.view,
        summary: { ...record.view.summary, archivedAtIso: new Date().toISOString() },
      };
    },

    async restoreAnalysis(analysisId: string) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      record.view = {
        ...record.view,
        summary: { ...record.view.summary, archivedAtIso: null },
      };
    },

    async deleteAnalysis(analysisId: string) {
      store.analyses.delete(analysisId);
    },

    async createAnalysis(
      projectId: string,
      input: { name: string; plannerKey?: string; officeId?: string | null; useLibrary?: boolean; discipline?: string },
    ) {
      const discipline = resolveDiscipline(input.discipline);
      if (!discipline.ok) throw new Error(discipline.code);
      const office = input.officeId ? store.offices.find((row) => row.id === input.officeId) : null;
      const planner = office ? office.name : (input.plannerKey ?? '').trim() || 'unknown';
      const summary = buildEmptyAnalysisSummary(input.name);
      summary.plannerKey = planner;
      summary.useLibrary = Boolean(office) && input.useLibrary === true;
      summary.officeName = office?.name ?? null;
      const emptyBase = buildDemoAnalysisView(buildDemoDetections(0));
      const record: AnalysisRecord = {
        view: { ...emptyBase, summary, detections: [], files: [], sheets: [] },
        workerBase: [],
        edits: [],
        approvals: [],
      };
      store.analyses.set(summary.id, record);
      const list = store.projectIndex.get(projectId) ?? [];
      store.projectIndex.set(projectId, [summary.id, ...list]);
      return summary;
    },

    async openUnifiedTakeoff(projectId: string) {
      const existing = [...(store.projectIndex.get(projectId) ?? [])]
        .map((id) => store.analyses.get(id))
        .find((record) => record?.view.unified?.active && record.view.summary.status !== 'approved');
      if (existing) return { analysisId: existing.view.summary.id };
      const summary = buildEmptyAnalysisSummary('כתב כמויות מאוחד');
      const emptyBase = buildDemoAnalysisView(buildDemoDetections(0));
      const record: AnalysisRecord = {
        view: {
          ...emptyBase,
          summary,
          detections: [],
          files: [],
          sheets: [],
          unified: { active: true, locked: false, plans: [], warnings: [] },
          appliedEdits: [{ op: 'set_unified_members', members: [] }],
        },
        workerBase: [],
        edits: [{ op: 'set_unified_members', members: [] }],
        approvals: [],
      };
      store.analyses.set(summary.id, record);
      const list = store.projectIndex.get(projectId) ?? [];
      store.projectIndex.set(projectId, [summary.id, ...list]);
      return { analysisId: summary.id };
    },

    async assignAnalysisConsultant(analysisId: string, input: { officeId: string; useLibrary: boolean }) {
      const record = store.analyses.get(analysisId);
      const office = store.offices.find((row) => row.id === input.officeId);
      if (!record || !office) throw new Error('not_found');
      record.view = {
        ...record.view,
        summary: {
          ...record.view.summary,
          plannerKey: office.name,
          officeName: office.name,
          useLibrary: input.useLibrary,
          revision: record.view.summary.revision + 1,
        },
      };
      return record.view;
    },

    async getLibraryRecovery(analysisId: string) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      const hashA = `block:*geom:${'a'.repeat(16)}`;
      const hashB = `block:*geom:${'b'.repeat(16)}`;
      const hashC = `block:*geom:${'c'.repeat(16)}`;
      const recovery = buildLibraryRecovery([
        { id: 'g1', signature: 'GND-44', blockName: 'GND-44', geometryHash: hashA, legendKey: null, typeKey: 'control.switch.single', origin: 'user_changed', status: 'confirmed', reasons: [], signatureKind: 'dwg-block' },
        { id: 'e1', signature: '23e', blockName: '23e', geometryHash: hashB, legendKey: null, typeKey: 'light.point', origin: 'user_changed', status: 'confirmed', reasons: [], signatureKind: 'dwg-block' },
        { id: 'n1', signature: 'network', blockName: 'network', geometryHash: hashC, legendKey: null, typeKey: 'comm.wifi_ap', origin: 'user_changed', status: 'confirmed', reasons: [], signatureKind: 'dwg-block' },
        { id: 'm1', signature: 'galay', blockName: 'galay teura', geometryHash: hashC, legendKey: null, typeKey: 'fire.detector', origin: 'user_changed', status: 'confirmed', reasons: [], signatureKind: 'dwg-block' },
        { id: 'w1', signature: 'WP', blockName: 'WP', geometryHash: hashA, legendKey: null, typeKey: 'other.grounding', origin: 'user_changed', status: 'confirmed', reasons: [], signatureKind: 'dwg-block' },
        { id: 'w2', signature: 'WP', blockName: 'WP', geometryHash: hashA, legendKey: null, typeKey: 'unknown.unclassified', origin: 'user_changed', status: 'confirmed', reasons: [], signatureKind: 'dwg-block' },
      ]);
      const names = new Map(record.view.catalog.map((type) => [type.key, { name: type.nameHe, unit: type.unit }]));
      const known = record.view.summary.plannerKey !== 'unknown';
      return {
        consultantName: known ? (record.view.summary.officeName ?? record.view.summary.plannerKey) : null,
        plannerKey: record.view.summary.plannerKey,
        consultantKnown: known,
        useLibrary: record.view.summary.useLibrary === true,
        sourceFileName: record.view.files[0]?.name ?? null,
        ready: recovery.ready.map((group) => ({
          ...group,
          typeName: names.get(group.typeKey)?.name ?? group.typeKey,
          unit: names.get(group.typeKey)?.unit ?? 'יח\'',
        })),
        conflicts: recovery.conflicts.map((group) => ({
          ...group,
          typeNames: group.types.map((type) => names.get(type.typeKey)?.name ?? type.typeKey),
        })),
        readyCount: recovery.ready.length,
        conflictCount: recovery.conflicts.length,
        verifiedForNext: 0,
        skippedUnclassified: recovery.skippedUnclassified,
        skippedNoHash: recovery.skippedNoHash,
        legendLinkedCount: recovery.ready.filter((group) => group.legendLinked).length,
      };
    },

    async saveLibraryCandidates(
      analysisId: string,
      input: { groups: readonly { signature: string; geometryHash: string; typeKey: string }[]; verifyForFuture: boolean },
    ) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      if (record.view.summary.plannerKey === 'unknown') throw new Error('planner_key_required');
      const saved = input.groups
        .filter((group) => group.signature !== 'WP' && group.typeKey !== 'unknown.unclassified')
        .map((group) => ({ signature: group.signature, entryId: `lib-${group.signature}`, verified: input.verifyForFuture }));
      const rejected = input.groups
        .filter((group) => group.signature === 'WP' || group.typeKey === 'unknown.unclassified')
        .map((group) => ({ signature: group.signature, blockName: group.signature, reason: 'conflict_group' }));
      return { saved, rejected };
    },

    async listDesignOffices() {
      return [...store.offices];
    },

    async createDesignOffice(input: { name: string }) {
      const office: TakeoffDesignOffice = {
        id: `office-${Date.now()}`,
        name: input.name.trim() || 'משרד',
        isDefault: store.offices.length === 0,
      };
      store.offices.push(office);
      return office;
    },

    async renameDesignOffice(officeId: string, name: string) {
      const index = store.offices.findIndex((row) => row.id === officeId);
      if (index < 0) throw new Error('not_found');
      const current = store.offices[index]!;
      const next = { ...current, name: name.trim() || current.name };
      store.offices[index] = next;
      return next;
    },

    async setDefaultDesignOffice(officeId: string) {
      const office = store.offices.find((row) => row.id === officeId);
      if (!office) throw new Error('not_found');
      store.offices = store.offices.map((row) => ({ ...row, isDefault: row.id === officeId }));
      return { ...office, isDefault: true };
    },

    async getAnalysisView(analysisId: string) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      const view = rebuildViewFromEdits({
        view: record.view,
        workerBase: record.workerBase,
        edits: record.edits,
      });
      store.analyses.set(analysisId, { ...record, view });
      return structuredClone({ ...view, appliedEdits: [...record.edits] });
    },

    async getTakeoffInputCapabilities() {
      return {
        persistenceDefault: 'persistent' as const,
        canPickFromProjectCloud: false,
        canManageLibrary: true,
      };
    },
    async linkCloudFile(_analysisId: string, input: { fileName: string }) {
      return { fileId: `cloud-${input.fileName}`, kind: 'pdf' as const };
    },
    async purgeEphemeralTakeoff() {},
    async beginFileUpload(_analysisId: string, input: { name: string; sizeBytes: number; kind: TakeoffSourceKind }) {
      return { fileId: `file-${input.name}-${Date.now()}`, chunkBytes: 256 * 1024 };
    },

    async startAnalysis(analysisId: string, input: { fileIds: string[] }) {
      const jobId = `job-${Date.now()}`;
      const job: TakeoffJobDto = {
        id: jobId,
        status: 'running',
        stage: 'queued',
        percent: 0,
        message: null,
        startedAtIso: new Date().toISOString(),
        finishedAtIso: null,
        error: null,
      };
      store.jobs.set(jobId, job);
      const record = store.analyses.get(analysisId);
      if (record) {
        record.view.summary.status = 'processing';
        record.view.lastJob = job;
        record.view.files = input.fileIds.map((id, i) => ({
          id,
          name: `upload-${i + 1}.pdf`,
          kind: 'pdf' as const,
          sizeBytes: 1_000_000,
          uploadedAtIso: new Date().toISOString(),
          sha256: null,
        }));
      }
      void simulateJob(jobId, analysisId);
      return { jobId };
    },

    async getJobProgress(jobId: string) {
      const job = store.jobs.get(jobId);
      if (!job) throw new Error('not_found');
      return { ...job };
    },

    async cancelJob(jobId: string) {
      const job = store.jobs.get(jobId);
      if (job) {
        job.status = 'cancelled';
        job.stage = 'done';
        job.finishedAtIso = new Date().toISOString();
      }
    },

    async applyEdits(analysisId: string, edits: TakeoffEdit[], expectedRevision: number) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      if (record.view.summary.revision !== expectedRevision) {
        throw new TakeoffRevisionConflictError();
      }
      if (record.view.summary.status === 'approved') throw new Error('analysis_locked_approved');
      storeLegendLibrarySaves(record.view.summary.plannerKey, edits);
      const next = bumpRecord(record, edits);
      store.analyses.set(analysisId, next);
      return structuredClone({ ...next.view, appliedEdits: [...next.edits] });
    },

    async approveAnalysis(analysisId: string, expectedRevision: number) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      if (record.view.summary.revision !== expectedRevision) throw new TakeoffRevisionConflictError();
      if (takeoffBoqApprovalBlocked(record.view.boq)) {
        throw new TakeoffError('approval_blocked_review');
      }
      if (!record.view.planReviewConfirmed) throw new TakeoffError('approval_blocked_plan_review');
      record.view.summary.status = 'approved';
      record.view.summary.approvedAtIso = new Date().toISOString();
      const approvedBoq = rebuildViewFromEdits({
        view: { ...record.view, summary: { ...record.view.summary, status: 'approved' } },
        workerBase: record.workerBase,
        edits: record.edits,
      }).boq;
      record.view.boq = { ...approvedBoq, state: 'approved' };
      record.approvals.push({
        id: `approval-${record.approvals.length + 1}-${Date.now()}`,
        approvedAtIso: record.view.summary.approvedAtIso ?? new Date().toISOString(),
        reopenedAtIso: null,
        ruleSetVersion: record.view.ruleSet.version,
        boq: structuredClone(record.view.boq),
      });
      record.view.permissions.canEdit = false;
      record.view.summary.revision += 1;
      return structuredClone(record.view);
    },

    async reopenAnalysis(analysisId: string, expectedRevision: number) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      if (record.view.summary.revision !== expectedRevision) throw new TakeoffRevisionConflictError();
      const latest = record.approvals.find((row) => row.reopenedAtIso == null);
      if (latest) latest.reopenedAtIso = new Date().toISOString();
      record.view.summary.status = 'in_review';
      record.view.summary.approvedAtIso = null;
      record.view.boq.state = 'draft';
      record.view.boq.lines = record.view.boq.lines.map((l) => ({ ...l, verified: false }));
      record.view.permissions.canEdit = true;
      record.view.summary.revision += 1;
      return structuredClone(record.view);
    },

    async listLibrary(plannerKey: string) {
      return [...(store.libraries.get(plannerKey) ?? [])];
    },

    async deleteLibraryEntry(entryId: string) {
      for (const [key, entries] of store.libraries) {
        store.libraries.set(
          key,
          entries.filter((e) => e.id !== entryId),
        );
      }
    },

    async importOfficeLibrary(plannerKey: string, _fileIds: string[]) {
      const list = store.libraries.get(plannerKey) ?? [];
      const id = `proposed-${Date.now()}`;
      list.push({
        id,
        plannerKey,
        signatureKind: 'dwg-block',
        signature: `block:mock-${id}`,
        geometryHash: 'block:*geom:dddddddddddddddd',
        typeKey: 'unknown.unclassified',
        label: 'בלוק ייבוא לדוגמה',
        verificationStatus: 'proposed',
      });
      store.libraries.set(plannerKey, list);
      return { proposedCount: 1 };
    },

    async assignLibraryTypes(entryIds: string[], typeKey: string) {
      let assignedCount = 0;
      for (const [key, list] of store.libraries) {
        store.libraries.set(
          key,
          list.map((e) => {
            if (!entryIds.includes(e.id)) return e;
            assignedCount += 1;
            return {
              ...e,
              typeKey,
              verificationStatus:
                e.verificationStatus === 'verified' && typeKey === 'unknown.unclassified'
                  ? ('proposed' as const)
                  : e.verificationStatus,
            };
          }),
        );
      }
      return { assignedCount };
    },

    async bulkVerifyLibrary(entryIds: string[]) {
      let verifiedCount = 0;
      for (const [key, list] of store.libraries) {
        store.libraries.set(
          key,
          list.map((e) => {
            if (!entryIds.includes(e.id)) return e;
            if (e.verificationStatus !== 'proposed' && e.verificationStatus !== 'unverified') return e;
            if (!e.typeKey || e.typeKey === 'unknown.unclassified') return e;
            verifiedCount += 1;
            return { ...e, verificationStatus: 'verified' as const };
          }),
        );
      }
      return { verifiedCount };
    },

    async listLibraryHistory(_entryId: string) {
      return [];
    },

    async listRuleSets(_projectId: string) {
      return structuredClone(store.ruleSets);
    },

    async saveRuleSet(_projectId: string, ruleSet: MeasurementRuleSet) {
      const idx = store.ruleSets.findIndex((r) => r.id === ruleSet.id);
      if (idx >= 0) store.ruleSets[idx] = ruleSet;
      else store.ruleSets.push(ruleSet);
      return ruleSet;
    },

    async setAnalysisRuleSet(analysisId: string, ruleSetId: string, expectedRevision: number) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      if (record.view.summary.revision !== expectedRevision) throw new TakeoffRevisionConflictError();
      const rs = store.ruleSets.find((r) => r.id === ruleSetId);
      if (!rs) throw new Error('not_found');
      record.view.ruleSet = rs;
      record.view.summary.revision += 1;
      record.view = rebuildViewFromEdits({
        view: record.view,
        workerBase: record.workerBase,
        edits: record.edits,
      });
      return structuredClone(record.view);
    },

    async listCatalog() {
      const first = store.analyses.values().next().value as AnalysisRecord | undefined;
      return structuredClone(first?.view.catalog ?? buildDemoAnalysisView().catalog);
    },

    async saveCatalogType(type: CatalogType) {
      const existing = [...store.analyses.values()][0]?.view.catalog.find((row) => row.key === type.key);
      if (!existing) return this.createCatalogType({ category: type.category, nameHe: type.nameHe });
      if (type.archived !== existing.archived) {
        return this.archiveCatalogType({ key: type.key, archived: type.archived });
      }
      return this.updateCatalogType({ key: type.key, nameHe: type.nameHe });
    },

    async createCatalogType(input: CatalogTypeCreateInput) {
      const catalog = [...store.analyses.values()][0]?.view.catalog ?? [];
      if (findActiveNameDuplicate(catalog, input.nameHe)) throw new TakeoffError('catalog_duplicate');
      const type = buildCustomCatalogType({ category: input.category, nameHe: input.nameHe, catalog });
      patchStoreCatalog(store, type);
      return type;
    },

    async updateCatalogType(input: CatalogTypeUpdateInput) {
      const catalog = [...store.analyses.values()][0]?.view.catalog ?? [];
      const existing = catalog.find((row) => row.key === input.key);
      if (!existing) throw new TakeoffError('not_found');
      if (findActiveNameDuplicate(catalog, input.nameHe, existing.key)) throw new TakeoffError('catalog_duplicate');
      const type = applyOrgDisplayName(existing, input.nameHe);
      patchStoreCatalog(store, type);
      return type;
    },

    async archiveCatalogType(input: CatalogTypeArchiveInput) {
      const catalog = [...store.analyses.values()][0]?.view.catalog ?? [];
      const existing = catalog.find((row) => row.key === input.key);
      if (!existing) throw new TakeoffError('not_found');
      if (isDefaultCatalogKey(existing.key)) throw new TakeoffError('catalog_invalid');
      const type = { ...existing, archived: input.archived };
      patchStoreCatalog(store, type);
      return type;
    },

    async listBoqTemplates() {
      return [];
    },

    async saveBoqTemplate(input) {
      return {
        id: input.id ?? 'tmpl-mock',
        name: input.name,
        version: 1,
        officeId: input.officeId ?? null,
        updatedAtIso: new Date().toISOString(),
      };
    },

    async exportRevisionReport(kind: 'xlsx' | 'boq-pdf') {
      return {
        base64: '',
        fileName: kind === 'xlsx' ? 'revision-comparison.xlsx' : 'revision-comparison.pdf',
        mimeType: kind === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf',
      };
    },

    async exportExternalComparison(kind: 'xlsx' | 'boq-pdf') {
      return {
        base64: '',
        fileName: kind === 'xlsx' ? 'boq-comparison.xlsx' : 'boq-comparison.pdf',
        mimeType: kind === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'application/pdf',
      };
    },

    async requestExport(_analysisId: string, kind: ExportKind) {
      const fileName =
        kind === 'xlsx' ? 'takeoff-boq.xlsx' : kind === 'boq-pdf' ? 'takeoff-boq.pdf' : 'takeoff-annotated.pdf';
      return { url: `/takeoff-fixtures/preview-light-g.png`, fileName };
    },

    async listAnalysisApprovals(analysisId: string) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      return toApprovalSummaries(record.approvals);
    },

    async compareApprovalBoq(analysisId: string, previousApprovalId: string, nextApprovalId: string) {
      const record = store.analyses.get(analysisId);
      if (!record) throw new Error('not_found');
      if (previousApprovalId === nextApprovalId) return [];
      const previous = record.approvals.find((row) => row.id === previousApprovalId);
      const next = record.approvals.find((row) => row.id === nextApprovalId);
      if (!previous || !next) throw new Error('not_found');
      return diffApprovedBoq(previous.boq, next.boq);
    },
  };
}

const STAGES: TakeoffJobDto['stage'][] = [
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
];

async function simulateJob(jobId: string, analysisId: string) {
  const job = store.jobs.get(jobId);
  if (!job) return;
  for (let i = 0; i < STAGES.length; i += 1) {
    await delay(450);
    const stage = STAGES[i]!;
    job.stage = stage;
    job.percent = Math.round((i / (STAGES.length - 1)) * 100);
    if (stage === 'done') {
      job.status = 'succeeded';
      job.finishedAtIso = new Date().toISOString();
      job.percent = 100;
      const detections = buildDemoDetections();
      const demoView = rebuildViewFromEdits({
        view: buildDemoAnalysisView(detections),
        workerBase: toWorkerBase(detections),
        edits: [],
      });
      const record = store.analyses.get(analysisId);
      if (record) {
        record.view = { ...demoView, summary: { ...record.view.summary, status: 'in_review' }, lastJob: { ...job } };
        record.workerBase = toWorkerBase(detections);
        record.edits = [];
      }
      return;
    }
  }
}

function delay(ms: number) {
  return new Promise<void>((r) => setTimeout(r, ms));
}

export { DEMO_ANALYSIS_ID, DEMO_PROJECT_ID, PINS_ANALYSIS_ID, REAL7155_ANALYSIS_ID };