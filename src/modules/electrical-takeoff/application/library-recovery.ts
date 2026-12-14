import type { OrgContext } from '@/shared/auth/context';
import { isOrganizationOwner } from '@/shared/business-change/org-owner';
import { asServiceRoleWrite } from '@/shared/db/service-role-write';
import { isCatalogAssignedTypeKey } from '../domain/library';
import { applyEdits } from '../domain/edits';
import { TakeoffError } from '../domain/errors';
import { isUnknownPlannerKey } from '../domain/planner-key';
import {
  buildLibraryRecovery,
  type LibraryCandidateSaveResult,
  type LibraryRecoveryInstance,
  type LibraryRecoveryView,
} from '../domain/library-candidates';
import { symbolLibraryForWorker } from './symbol-library-request';
import { getAnalysisViewUseCase } from './use-cases';
import { loadCatalogForOrg } from './org-catalog';
import { assertAnalysisAccess, internalActorFrom } from './access';
import {
  appendEdits,
  assignAnalysisConsultantRow,
  editsFromRows,
  findApproval,
  findDesignOffice,
  findLibraryEntryBySignature,
  latestSuccessfulJob,
  listDetectionsForJob,
  listEdits,
  listFilesForAnalysis,
  listLibrary,
  nextEditSeq,
  insertLibraryEntryIfAbsent,
  verifyLibraryEntries,
} from '../data/takeoff.repository';

function assertOwner(context: OrgContext): void {
  if (!isOrganizationOwner(context)) throw new TakeoffError('forbidden');
}

async function recoveryInstances(context: OrgContext, analysisId: string): Promise<{
  instances: LibraryRecoveryInstance[];
  jobId: string | null;
}> {
  const job = await latestSuccessfulJob(context.db, context.organizationId, analysisId);
  if (!job) return { instances: [], jobId: null };
  const [base, editRows] = await Promise.all([
    listDetectionsForJob(context.db, context.organizationId, job.id),
    listEdits(context.db, context.organizationId, analysisId),
  ]);
  const effective = applyEdits(base, editsFromRows(editRows));
  const workerById = new Map(base.map((row) => [row.id, row]));
  const instances = effective.map((row) => {
    const worker = workerById.get(row.id);
    return {
      id: row.id,
      signature: row.signature,
      signatureKind: worker?.signatureKind ?? null,
      blockName: worker?.blockName?.trim() || row.rawClass,
      geometryHash: row.geometryHash,
      legendKey: row.legendKey,
      typeKey: row.typeKey,
      origin: row.origin,
      status: row.status,
      reasons: row.reasons,
      ...(row.maskB64 ? { maskB64: row.maskB64 } : {}),
      ...(row.colorHex ? { colorHex: row.colorHex } : {}),
    } satisfies LibraryRecoveryInstance;
  });
  return { instances, jobId: job.id };
}

export async function getLibraryRecoveryUseCase(context: OrgContext, analysisId: string): Promise<LibraryRecoveryView> {
  assertOwner(context);
  const analysis = await assertAnalysisAccess(internalActorFrom(context), analysisId, 'view');
  const [files, catalog, built, libraryRows, office] = await Promise.all([
    listFilesForAnalysis(context.db, context.organizationId, analysisId),
    loadCatalogForOrg(context.db, context.organizationId),
    recoveryInstances(context, analysisId),
    listLibrary(context.db, context.organizationId, analysis.plannerKey),
    analysis.officeId ? findDesignOffice(context.db, context.organizationId, analysis.officeId) : Promise.resolve(null),
  ]);
  const recovery = buildLibraryRecovery(built.instances);
  const names = new Map(catalog.map((type) => [type.key, { name: type.nameHe, unit: type.unit }]));
  const known = !isUnknownPlannerKey(analysis.plannerKey);
  return {
    consultantName: known ? (office?.name ?? analysis.plannerKey) : null,
    plannerKey: analysis.plannerKey,
    consultantKnown: known,
    useLibrary: analysis.useLibrary === true,
    sourceFileName: files[0]?.name ?? null,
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
    verifiedForNext: symbolLibraryForWorker(libraryRows).length,
    skippedUnclassified: recovery.skippedUnclassified,
    skippedNoHash: recovery.skippedNoHash,
    legendLinkedCount: recovery.ready.filter((group) => group.legendLinked).length,
  };
}

export async function assignAnalysisConsultantUseCase(
  context: OrgContext,
  analysisId: string,
  input: { officeId: string; useLibrary: boolean },
  expectedRevision: number,
) {
  assertOwner(context);
  const analysis = await assertAnalysisAccess(internalActorFrom(context), analysisId, 'view');
  const office = await findDesignOffice(context.db, context.organizationId, input.officeId);
  if (!office || isUnknownPlannerKey(office.slug)) throw new TakeoffError('office_required');
  const approvalBefore = analysis.currentApprovalId
    ? await findApproval(context.db, context.organizationId, analysis.currentApprovalId)
    : null;
  const revision = await assignAnalysisConsultantRow(context.db, context.organizationId, analysisId, expectedRevision, {
    officeId: office.id,
    plannerKey: office.slug,
    useLibrary: input.useLibrary === true,
  });
  if (revision === null) throw new TakeoffError('revision_conflict');
  const seq = await nextEditSeq(context.db, analysisId);
  await appendEdits(context.db, [
    {
      organizationId: context.organizationId,
      projectId: analysis.projectId,
      analysisId,
      seq,
      actorUserId: context.userId,
      actorType: 'internal',
      op: {
        op: 'assign_consultant',
        officeId: office.id,
        plannerKey: office.slug,
        previousPlannerKey: analysis.plannerKey,
        useLibrary: input.useLibrary === true,
      },
    },
  ]);
  if (approvalBefore && analysis.currentApprovalId) {
    const approvalAfter = await findApproval(context.db, context.organizationId, analysis.currentApprovalId);
    if (!approvalAfter || approvalAfter.detectionsHash !== approvalBefore.detectionsHash) {
      throw new TakeoffError('forbidden');
    }
  }
  return getAnalysisViewUseCase(context, analysisId);
}

export async function saveLibraryCandidatesUseCase(
  context: OrgContext,
  analysisId: string,
  input: {
    groups: readonly { signature: string; geometryHash: string; typeKey: string }[];
    verifyForFuture: boolean;
  },
): Promise<LibraryCandidateSaveResult> {
  assertOwner(context);
  const analysis = await assertAnalysisAccess(internalActorFrom(context), analysisId, 'view');
  if (isUnknownPlannerKey(analysis.plannerKey) || !analysis.officeId) throw new TakeoffError('planner_key_required');
  const office = await findDesignOffice(context.db, context.organizationId, analysis.officeId);
  if (!office || isUnknownPlannerKey(office.slug)) throw new TakeoffError('office_required');
  const built = await recoveryInstances(context, analysisId);
  const recovery = buildLibraryRecovery(built.instances);
  const ready = new Map(recovery.ready.map((group) => [`${group.signature}\n${group.geometryHash}`, group]));
  const conflictSignatures = new Set(recovery.conflicts.map((group) => group.signature));
  const saved: { signature: string; entryId: string; verified: boolean }[] = [];
  const rejected: { signature: string; blockName: string; reason: string }[] = [];

  await asServiceRoleWrite(context.db, async () => {
    for (const request of input.groups) {
      const key = `${request.signature}\n${request.geometryHash}`;
      const group = ready.get(key);
      if (!group || conflictSignatures.has(request.signature)) {
        rejected.push({
          signature: request.signature,
          blockName: group?.blockName ?? request.signature,
          reason: conflictSignatures.has(request.signature) ? 'conflict_group' : 'not_ready',
        });
        continue;
      }
      if (!isCatalogAssignedTypeKey(request.typeKey)) {
        rejected.push({ signature: request.signature, blockName: group.blockName, reason: 'unclassified' });
        continue;
      }
      const existing = await findLibraryEntryBySignature(
        context.db,
        context.organizationId,
        analysis.plannerKey,
        group.signatureKind,
        group.signature,
      );
      if (existing) {
        const sameType = existing.typeKey === request.typeKey;
        const sameHash = !existing.geometryHash || existing.geometryHash === group.geometryHash;
        if (!sameType || !sameHash) {
          rejected.push({ signature: group.signature, blockName: group.blockName, reason: 'meaning_conflict' });
          continue;
        }
        saved.push({ signature: group.signature, entryId: existing.id, verified: false });
        continue;
      }
      const row = await insertLibraryEntryIfAbsent(context.db, {
        organizationId: context.organizationId,
        plannerKey: analysis.plannerKey,
        officeId: office.id,
        signatureKind: group.signatureKind,
        signature: group.signature,
        typeKey: request.typeKey,
        label: group.blockName,
        geometryHash: group.geometryHash,
        learnedFromKind: 'analysis',
        learnedFromAnalysisId: analysisId,
        learnedFromJobId: built.jobId,
        createdByUserId: context.userId,
      });
      if (!row) {
        rejected.push({ signature: group.signature, blockName: group.blockName, reason: 'meaning_conflict' });
        continue;
      }
      saved.push({ signature: group.signature, entryId: row.id, verified: false });
    }
    if (input.verifyForFuture) {
      for (const row of saved) {
        const verified = await verifyLibraryEntries(context.db, {
          organizationId: context.organizationId,
          entryId: row.entryId,
          mode: 'verify',
          userId: context.userId,
        });
        row.verified = verified;
        if (!verified) rejected.push({ signature: row.signature, blockName: row.signature, reason: 'verify_refused' });
      }
    }
  });
  return { saved, rejected };
}
