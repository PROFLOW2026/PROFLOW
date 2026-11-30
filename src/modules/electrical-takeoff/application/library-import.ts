import 'server-only';

import type { OrgContext } from '@/shared/auth/context';
import { assertPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { takeoffDeps } from '../server';
import { TakeoffError } from '../domain/errors';
import { isUnknownPlannerKey, normalizePlannerKey } from '../domain/planner-key';
import {
  buildProposedBlockLibraryRow,
  isCatalogAssignedTypeKey,
  shouldSkipReteachOfVerifiedBlock,
  UNCLASSIFIED_LIBRARY_TYPE_KEY,
  type LibraryPersistProposal,
} from '../domain/library';
import {
  assignLibraryEntryType,
  attachPlannerLibraryOfficeId,
  findDesignOffice,
  findFile,
  findOfficeIdByPlannerKey,
  insertLibraryHistory,
  listLibrary,
  listLibraryEntriesByIds,
  listLibraryHistory,
  upsertLibraryEntry,
  verifyLibraryEntries,
} from '../data/takeoff.repository';
import { asServiceRoleWrite } from '@/shared/db/service-role-write';
import { type LibraryScanFileInput } from './library-import-scan';
import { scanLibraryProposalsFromTakeoffFiles, startLibraryImportFromBuffers } from './library-import-job';
import { loadCatalogForOrg } from './org-catalog';
import type { LibraryHistoryRow } from '../domain/contracts';

type LibraryWriteCtx = Pick<OrgContext, 'db' | 'organizationId'> & { userId?: string };

function proposedRowsWithImportSource(
  planner: string,
  proposals: readonly {
    fileId: string;
    signature: string;
    geometryHash: string;
    label: string;
    blockName: string;
    attrTags: readonly string[];
  }[],
  files: readonly Pick<LibraryScanFileInput, 'fileId' | 'name'>[],
): LibraryPersistProposal[] {
  const nameById = new Map(files.map((file) => [file.fileId, file.name]));
  return proposals.map((proposal) => {
    const row = buildProposedBlockLibraryRow({ plannerKey: planner, proposal });
    return {
      ...row,
      template: {
        ...(row.template ?? {}),
        importSource: {
          kind: 'library_import',
          fileId: proposal.fileId,
          fileName: nameById.get(proposal.fileId) ?? proposal.fileId,
        },
      },
    };
  });
}

function importSourceFromTemplate(template: unknown): Record<string, unknown> | null {
  if (!template || typeof template !== 'object' || Array.isArray(template)) return null;
  const source = (template as Record<string, unknown>).importSource;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  return source as Record<string, unknown>;
}

async function persistProposedRows(
  context: LibraryWriteCtx,
  planner: string,
  rows: readonly LibraryPersistProposal[],
): Promise<number> {
  const existing = await listLibrary(context.db, context.organizationId, planner);
  let proposedCount = 0;
  await asServiceRoleWrite(context.db, async () => {
    const officeId = await findOfficeIdByPlannerKey(context.db, context.organizationId, planner);
    if (officeId) {
      await attachPlannerLibraryOfficeId(context.db, context.organizationId, planner, officeId);
    }
    for (const row of rows) {
      if (shouldSkipReteachOfVerifiedBlock(existing, row.signature)) continue;
      await upsertLibraryEntry(context.db, {
        id: takeoffDeps.ids.uuid(),
        organizationId: context.organizationId,
        plannerKey: planner,
        officeId: officeId ?? undefined,
        signatureKind: 'dwg-block',
        signature: row.signature,
        template: row.template,
        typeKey: row.typeKey,
        label: row.label,
        geometryHash: row.geometryHash,
        attrFingerprint: row.attrFingerprint,
        dynamicState: row.dynamicState,
        attrPresence: row.attrFingerprint ? 'present' : 'not_applicable',
        dynamicPresence: 'not_applicable',
        verificationStatus: 'proposed',
        learnedFromKind: 'library_import',
        createdByUserId: context.userId,
      });
      proposedCount += 1;
    }
  });
  return proposedCount;
}

export async function importOfficeLibraryUseCase(
  context: OrgContext,
  plannerKey: string,
  fileIds: string[],
): Promise<{ proposedCount: number }> {
  let resolved = plannerKey;
  try {
    const office = await findDesignOffice(context.db, context.organizationId, plannerKey);
    if (office) resolved = office.slug;
  } catch {
    resolved = plannerKey;
  }
  const planner = normalizePlannerKey(resolved);
  if (isUnknownPlannerKey(planner)) {
    throw new TakeoffError('planner_key_required');
  }
  assertPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE);
  if (fileIds.length === 0) return { proposedCount: 0 };

  const scanInputs: { fileId: string; name: string; kind: 'dwg' | 'dxf'; analysisId: string; sizeBytes: number; sha256?: string | null }[] = [];

  for (const fileId of fileIds) {
    const file = await findFile(context.db, context.organizationId, fileId);
    if (!file || file.uploadState !== 'complete') continue;
    if (file.kind !== 'dwg' && file.kind !== 'dxf') continue;
    scanInputs.push({
      fileId: file.id,
      name: file.name,
      kind: file.kind,
      analysisId: file.analysisId,
      sizeBytes: file.sizeBytes,
      sha256: file.sha256,
    });
  }

  const proposals = await scanLibraryProposalsFromTakeoffFiles(context.organizationId, scanInputs);
  return {
    proposedCount: await persistProposedRows(
      context,
      planner,
      proposedRowsWithImportSource(planner, proposals, scanInputs),
    ),
  };
}

export async function persistLibraryImportProposals(
  context: { organizationId: string; userId?: string },
  plannerKey: string,
  proposals: readonly {
    fileId: string;
    signature: string;
    geometryHash: string;
    label: string;
    blockName: string;
    attrTags: readonly string[];
  }[],
  files: readonly Pick<LibraryScanFileInput, 'fileId' | 'name'>[],
): Promise<number> {
  const planner = normalizePlannerKey(plannerKey);
  if (isUnknownPlannerKey(planner)) throw new TakeoffError('planner_key_required');
  const { getAdminDb, withTransaction } = await import('@/shared/db/client');
  return withTransaction(getAdminDb(), async (tx) =>
    persistProposedRows(
      { db: tx, organizationId: context.organizationId, userId: context.userId },
      planner,
      proposedRowsWithImportSource(planner, proposals, files),
    ),
  );
}

/** Scan uploaded DWG/DXF bytes into proposed library rows — no analysis or project required. */
export async function importOfficeLibraryBytesUseCase(
  context: OrgContext,
  plannerKey: string,
  files: readonly LibraryScanFileInput[],
): Promise<{ jobId: string; proposedCount: number }> {
  const planner = normalizePlannerKey(plannerKey);
  if (isUnknownPlannerKey(planner)) {
    throw new TakeoffError('planner_key_required');
  }
  assertPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE);
  if (files.length === 0) return { jobId: '', proposedCount: 0 };
  const job = await startLibraryImportFromBuffers(context.organizationId, planner, files, {
    userId: context.userId,
  });
  return { jobId: job.jobId, proposedCount: 0 };
}

/** Permission already checked by the caller (internal action or contractor grant). */
export async function importOfficeLibraryBytesAuthorized(
  context: LibraryWriteCtx,
  plannerKey: string,
  files: readonly LibraryScanFileInput[],
): Promise<{ jobId: string; proposedCount: number }> {
  const planner = normalizePlannerKey(plannerKey);
  if (isUnknownPlannerKey(planner)) {
    throw new TakeoffError('planner_key_required');
  }
  if (files.length === 0) return { jobId: '', proposedCount: 0 };
  const job = await startLibraryImportFromBuffers(context.organizationId, planner, files, {
    officeId: undefined,
    userId: context.userId,
  });
  return { jobId: job.jobId, proposedCount: 0 };
}

export async function assignLibraryTypesUseCase(
  context: OrgContext,
  entryIds: string[],
  typeKey: string,
): Promise<{ assignedCount: number }> {
  assertPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE);
  const assignedKey = typeKey.trim();
  if (!isCatalogAssignedTypeKey(assignedKey)) {
    throw new TakeoffError('library_type_required');
  }
  const catalog = await loadCatalogForOrg(context.db, context.organizationId);
  const catalogType = catalog.find((row) => row.key === assignedKey && !row.archived);
  if (!catalogType) {
    throw new TakeoffError(catalog.some((row) => row.key === assignedKey) ? 'catalog_type_archived' : 'catalog_invalid');
  }
  if (entryIds.length === 0) return { assignedCount: 0 };

  let rows = await listLibraryEntriesByIds(context.db, context.organizationId, entryIds);
  const planner = normalizePlannerKey(rows[0]?.plannerKey);
  if (!isUnknownPlannerKey(planner)) {
    await asServiceRoleWrite(context.db, async () => {
      const officeId = await findOfficeIdByPlannerKey(context.db, context.organizationId, planner);
      if (officeId) {
        await attachPlannerLibraryOfficeId(context.db, context.organizationId, planner, officeId);
      }
    });
    rows = await listLibraryEntriesByIds(context.db, context.organizationId, entryIds);
  }

  let assignedCount = 0;
  await asServiceRoleWrite(context.db, async () => {
    for (const row of rows) {
      if (row.retiredAt) continue;
      const stripVerify = row.verificationStatus === 'verified' && assignedKey === UNCLASSIFIED_LIBRARY_TYPE_KEY;
      const ok = await assignLibraryEntryType(context.db, {
        organizationId: context.organizationId,
        entryId: row.id,
        typeKey: assignedKey,
        label: catalogType.nameHe,
        stripVerify,
      });
      if (!ok) continue;
      assignedCount += 1;
      if (!row.officeId) continue;
      await insertLibraryHistory(context.db, {
        id: takeoffDeps.ids.uuid(),
        organizationId: context.organizationId,
        officeId: row.officeId,
        libraryEntryId: row.id,
        action: 'updated',
        fromStatus: row.verificationStatus,
        toStatus: stripVerify ? 'proposed' : row.verificationStatus,
        payload: { fromTypeKey: row.typeKey, toTypeKey: assignedKey },
        createdByUserId: context.userId,
      });
    }
  });
  return { assignedCount };
}

export async function listLibraryHistoryUseCase(
  context: OrgContext,
  entryId: string,
): Promise<LibraryHistoryRow[]> {
  assertPermission(context, PERMISSIONS.TAKEOFF_VIEW);
  const rows = await listLibraryHistory(context.db, context.organizationId, entryId);
  return rows.map((row) => ({
    id: row.id,
    libraryEntryId: row.libraryEntryId,
    action: row.action,
    fromStatus: row.fromStatus,
    toStatus: row.toStatus,
    payload: row.payload ?? {},
    createdAtIso: row.createdAt.toISOString(),
  }));
}

export type BulkVerifyLibraryMode = 'verify' | 'reject';

export async function bulkVerifyLibraryUseCase(
  context: OrgContext,
  entryIds: string[],
  mode: BulkVerifyLibraryMode = 'verify',
): Promise<{ verifiedCount: number }> {
  if (entryIds.length === 0) return { verifiedCount: 0 };
  assertPermission(context, PERMISSIONS.TAKEOFF_LIBRARY_MANAGE);

  let rows = await listLibraryEntriesByIds(context.db, context.organizationId, entryIds);
  const planner = normalizePlannerKey(rows[0]?.plannerKey);
  if (!isUnknownPlannerKey(planner)) {
    await asServiceRoleWrite(context.db, async () => {
      const officeId = await findOfficeIdByPlannerKey(context.db, context.organizationId, planner);
      if (officeId) {
        await attachPlannerLibraryOfficeId(context.db, context.organizationId, planner, officeId);
      }
    });
    rows = await listLibraryEntriesByIds(context.db, context.organizationId, entryIds);
  }
  const eligible = rows.filter(
    (row: (typeof rows)[number]) => row.verificationStatus === 'proposed' || row.verificationStatus === 'unverified',
  );

  if (mode === 'reject') {
    await asServiceRoleWrite(context.db, async () => {
      for (const row of eligible) {
        await verifyLibraryEntries(context.db, {
          organizationId: context.organizationId,
          entryId: row.id,
          mode: 'reject',
          userId: context.userId,
        });
        if (!row.officeId) continue;
        await insertLibraryHistory(context.db, {
          id: takeoffDeps.ids.uuid(),
          organizationId: context.organizationId,
          officeId: row.officeId,
          libraryEntryId: row.id,
          action: 'retired',
          fromStatus: row.verificationStatus,
          toStatus: 'retired',
          payload: { reason: 'bulk_reject' },
          createdByUserId: context.userId,
        });
      }
    });
    return { verifiedCount: 0 };
  }

  let verifiedCount = 0;
  await asServiceRoleWrite(context.db, async () => {
    for (const row of eligible) {
      if (!isCatalogAssignedTypeKey(row.typeKey)) continue;
      const ok = await verifyLibraryEntries(context.db, {
        organizationId: context.organizationId,
        entryId: row.id,
        mode: 'verify',
        userId: context.userId,
      });
      if (!ok) continue;
      verifiedCount += 1;
      if (!row.officeId) continue;
      await insertLibraryHistory(context.db, {
        id: takeoffDeps.ids.uuid(),
        organizationId: context.organizationId,
        officeId: row.officeId,
        libraryEntryId: row.id,
        action: 'verified',
        fromStatus: row.verificationStatus,
        toStatus: 'verified',
        payload: {
          typeKey: row.typeKey,
          learnedFromKind: row.learnedFromKind,
          geometryHash: row.geometryHash,
          signature: row.signature,
          importSource: importSourceFromTemplate(row.template),
        },
        createdByUserId: context.userId,
      });
    }
  });

  return { verifiedCount };
}
