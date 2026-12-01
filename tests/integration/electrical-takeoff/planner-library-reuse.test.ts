import { describe, expect, it } from 'vitest';
import { takeoffDesignOffices } from '@drizzle/schema';

import {
  assignLibraryTypesUseCase,
  bulkVerifyLibraryUseCase,
} from '@/modules/electrical-takeoff/application/library-import';
import { eligibilityContextForDetection } from '@/modules/electrical-takeoff/application/completeness-view';
import { isOccurrenceEligibleForAutoConfirm } from '@/modules/electrical-takeoff/domain/eligibility';
import { shouldSkipReteachOfVerifiedBlock } from '@/modules/electrical-takeoff/domain/library';
import { createDesignOfficeUseCase } from '@/modules/electrical-takeoff/application/design-offices';
import {
  applyEditsUseCase,
  createAnalysisUseCase,
  getAnalysisViewUseCase,
  listLibraryUseCase,
} from '@/modules/electrical-takeoff/application/use-cases';
import { symbolLibraryForWorker } from '@/modules/electrical-takeoff/application/symbol-library-request';
import { applyWorkerResult } from '@/modules/electrical-takeoff/application/worker-callbacks';
import {
  insertAnalysis,
  insertFile,
  insertJob,
  listLibrary,
  listLibraryHistory,
  upsertLibraryEntry,
} from '@/modules/electrical-takeoff/data/takeoff.repository';
import {
  TAKEOFF_CONTRACT_VERSION,
  type EffectiveDetection,
  type WorkerDetection,
  type WorkerResult,
} from '@/modules/electrical-takeoff/domain/contracts';
import { resolveOrgContext } from '@/modules/tenancy';
import { createProjectAs } from '../../setup/dg-fixtures';
import { createTestOrganization, createTestUser, seedSystem } from '../../setup/fixtures';
import { createTakeoffTestDatabase } from '../../setup/takeoff-integration-pglite';

const PLANNER = 'office-3096';
const OTHER_PLANNER = 'office-3643';
const LIB_GEOM_HASH = 'block:*geom:cccccccccccccccc';

function mark(fileId: string, overrides: Partial<WorkerDetection> = {}): WorkerDetection {
  return {
    id: 'layout:BEZEQ#1',
    sheetKey: 'layout:BEZEQ',
    fileId,
    source: 'dwg',
    x: 10,
    y: 10,
    w: 12,
    h: 12,
    signature: 'block:l39',
    signatureKind: 'dwg-block',
    rawClass: 'l39',
    blockName: 'L39',
    geometryHash: LIB_GEOM_HASH,
    typeKey: null,
    classifiedBy: 'none',
    confidence: 'none',
    reasons: ['unclassified'],
    ...overrides,
  };
}

describe('planner library is reused by the next analysis', () => {
  it('saves a block assignment from the first analysis and loads it for the same office', async () => {
    process.env.TAKEOFF_FORCE_PERSISTENT = '1';
    const database = await createTakeoffTestDatabase();
    await seedSystem(database);
    const owner = await createTestUser(database, 'takeoff-library@example.test');
    const { organization } = await createTestOrganization(database, owner, 'Takeoff Library Org');
    const projectId = await createProjectAs(database, owner.id, organization.id, 'Library');

    const office3096Id = await database.asService(async (db) => {
      const [office] = await db
        .insert(takeoffDesignOffices)
        .values({
          organizationId: organization.id,
          name: 'Office 3096',
          slug: PLANNER,
          isDefault: true,
        })
        .returning();
      return office!.id;
    });

    const analysisA = await database.asService(async (db) => {
      const analysis = await insertAnalysis(db, {
        organizationId: organization.id,
        projectId,
        name: 'ניתוח ראשון',
        plannerKey: PLANNER,
        officeId: office3096Id,
        createdByActorType: 'internal',
      });
      const file = await insertFile(db, {
        organizationId: organization.id,
        projectId,
        analysisId: analysis.id,
        name: '3096-EL.dwg',
        kind: 'dwg',
        sizeBytes: 1,
        uploadState: 'complete',
      });
      const job = await insertJob(db, {
        organizationId: organization.id,
        projectId,
        analysisId: analysis.id,
        status: 'running',
      });
      const result: WorkerResult = {
        contractVersion: TAKEOFF_CONTRACT_VERSION,
        jobId: job.id,
        status: 'succeeded',
        startedAtIso: new Date().toISOString(),
        finishedAtIso: new Date().toISOString(),
        sheets: [
          {
            sheetKey: 'layout:BEZEQ',
            fileId: file.id,
            name: 'BEZEQ',
            kind: 'dwg_layout',
            index: 0,
            widthPx: 800,
            heightPx: 600,
            previewArtifact: null,
            scale: { ratio: null, metersPerPreviewPx: null, verified: false, source: 'none' },
            analyzed: 'full',
            xrefsMissing: [],
            hiddenByLayers: 0,
          },
        ],
        detections: [mark(file.id)],
        legend: [],
        linear: [],
        warnings: [],
        errors: [],
        stats: {},
        engineVersions: {},
      };
      await applyWorkerResult(db, job.id, result);
      return analysis.id;
    });

    await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      const view = await getAnalysisViewUseCase(ctx, analysisA);
      await applyEditsUseCase(
        ctx,
        analysisA,
        [{ op: 'reclassify', detectionId: 'layout:BEZEQ#1', typeKey: 'power.socket.single', saveToLibrary: true }],
        view.summary.revision,
      );
    });

    const loaded = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      const sameOffice = await listLibraryUseCase(ctx, PLANNER);
      const otherOffice = await listLibraryUseCase(ctx, OTHER_PLANNER);
      const forWorker = symbolLibraryForWorker(await listLibrary(tx, organization.id, PLANNER));
      return { sameOffice, otherOffice, forWorker, ctx };
    });

    expect(loaded.sameOffice).toEqual([
      expect.objectContaining({
        plannerKey: PLANNER,
        signatureKind: 'dwg-block',
        signature: 'block:l39',
        typeKey: 'power.socket.single',
        verificationStatus: 'unverified',
      }),
    ]);
    expect(loaded.otherOffice).toEqual([]);
    // Unverified rows stay in the office library but are not auto-matched by the worker.
    expect(loaded.forWorker).toEqual([]);

    const verified = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      const entryIds = (await listLibraryUseCase(ctx, PLANNER)).map((row) => row.id);
      await bulkVerifyLibraryUseCase(ctx, entryIds, 'verify');
      const rows = await listLibrary(tx, organization.id, PLANNER);
      const payload = symbolLibraryForWorker(rows);
      const verifiedRows = rows.filter((row) => row.verificationStatus === 'verified');
      return { rows: verifiedRows, payload, ctx };
    });

    expect(verified.payload).toEqual([
      expect.objectContaining({
        plannerKey: PLANNER,
        signature: 'block:l39',
        typeKey: 'power.socket.single',
        geometryHash: LIB_GEOM_HASH,
      }),
    ]);
    expect(shouldSkipReteachOfVerifiedBlock(verified.rows, 'block:l39')).toBe(true);
    const alreadyVerified = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      return bulkVerifyLibraryUseCase(ctx, verified.rows.map((row) => row.id), 'verify');
    });
    expect(alreadyVerified.verifiedCount).toBe(0);

    const projectB = await createProjectAs(database, owner.id, organization.id, 'Library B');
    const crossProject = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      await createAnalysisUseCase(ctx, projectB, { name: 'ניתוח שני', plannerKey: PLANNER });
      const library = await listLibraryUseCase(ctx, PLANNER);
      return { library, ctx };
    });
    expect(crossProject.library).toHaveLength(1);

    const aliased = mark('any-file', { id: 'layout:OTHER#9', signature: 'block:alias', blockName: 'ALIAS' });
    const aliasedEffective: EffectiveDetection = {
      id: aliased.id,
      sheetKey: aliased.sheetKey,
      x: aliased.x,
      y: aliased.y,
      w: aliased.w,
      h: aliased.h,
      typeKey: aliased.typeKey,
      origin: 'auto',
      status: 'suggested',
      confidence: aliased.confidence,
      reasons: aliased.reasons,
      rawClass: aliased.rawClass,
      tagText: null,
      signature: aliased.signature,
      source: aliased.source,
      areaId: null,
      needsReview: true,
      geometryHash: aliased.geometryHash,
      classifiedBy: aliased.classifiedBy,
    };
    const hashEligibility = eligibilityContextForDetection(
      aliasedEffective,
      {
        verifiedRows: verified.rows,
        officeKnown: true,
        conversionIntegrity: 'ok',
        sheetAnalyzedFull: true,
      },
    );
    expect(hashEligibility.libraryVerified).toBe(true);
    expect(hashEligibility.libraryGeometryHash).toBe(LIB_GEOM_HASH);
    const nameOnly = eligibilityContextForDetection(
      { ...aliasedEffective, geometryHash: undefined },
      {
        verifiedRows: verified.rows,
        officeKnown: true,
        conversionIntegrity: 'ok',
        sheetAnalyzedFull: true,
      },
    );
    const nameOnlyConfirm = isOccurrenceEligibleForAutoConfirm(
      {
        ...aliasedEffective,
        geometryHash: undefined,
        classifiedBy: 'library',
        typeKey: 'power.socket.single',
        status: 'suggested',
        reasons: [],
        attrPresence: 'not_applicable',
        dynamicPresence: 'not_applicable',
        innerLeafCount: 1,
        installStatus: 'new',
        paperSpace: false,
      },
      nameOnly,
    );
    expect(nameOnlyConfirm.eligible).toBe(false);
    expect(nameOnlyConfirm.blockers.some((b) => b.startsWith('geometry_hash'))).toBe(true);

    const ownerB = await createTestUser(database, 'takeoff-library-b@example.test');
    const { organization: orgB } = await createTestOrganization(database, ownerB, 'Takeoff Library Org B');
    await database.asUser(ownerB.id, async (tx) => {
      const ctxB = await resolveOrgContext(tx, { userId: ownerB.id, organizationId: orgB.id, locale: 'he' });
      expect(await listLibraryUseCase(ctxB, PLANNER)).toEqual([]);
    });
  });

  it('createAnalysis binds an existing office by planner key and does not invent one', async () => {
    process.env.TAKEOFF_FORCE_PERSISTENT = '1';
    const database = await createTakeoffTestDatabase();
    await seedSystem(database);
    const owner = await createTestUser(database, 'takeoff-office-ensure@example.test');
    const { organization } = await createTestOrganization(database, owner, 'Office Ensure Org');
    const projectId = await createProjectAs(database, owner.id, organization.id, 'OfficeEnsure');
    const unbound = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      return createAnalysisUseCase(ctx, projectId, { name: 'חדש', plannerKey: PLANNER });
    });
    expect(unbound.officeId).toBeNull();
    expect(unbound.plannerKey).toBe(PLANNER);

    const office = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      return createDesignOfficeUseCase(ctx, { name: PLANNER });
    });
    const bound = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      return createAnalysisUseCase(ctx, projectId, { name: 'עם משרד', plannerKey: PLANNER });
    });
    expect(bound.officeId).toBe(office.id);
    expect(bound.plannerKey).toBe(PLANNER);
  });

  it('refuses to verify unknown.unclassified and persists verify only after catalog assign', async () => {
    process.env.TAKEOFF_FORCE_PERSISTENT = '1';
    const database = await createTakeoffTestDatabase();
    await seedSystem(database);
    const owner = await createTestUser(database, 'takeoff-library-assign@example.test');
    const { organization } = await createTestOrganization(database, owner, 'Assign Library Org');
    const entryId = '11111111-1111-4111-8111-111111111111';

    await database.asService(async (db) => {
      const [office] = await db
        .insert(takeoffDesignOffices)
        .values({
          organizationId: organization.id,
          name: 'Office 3096',
          slug: PLANNER,
          isDefault: true,
        })
        .returning();
      await upsertLibraryEntry(db, {
        id: entryId,
        organizationId: organization.id,
        plannerKey: PLANNER,
        officeId: office!.id,
        signatureKind: 'dwg-block',
        signature: 'block:l39',
        template: {
          geometryHash: LIB_GEOM_HASH,
          importSource: { kind: 'library_import', fileId: 'file-office', fileName: 'office-3096.dwg' },
        },
        typeKey: 'unknown.unclassified',
        label: 'L39',
        geometryHash: LIB_GEOM_HASH,
        verificationStatus: 'proposed',
        learnedFromKind: 'library_import',
        createdByUserId: owner.id,
      });
    });

    const before = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      const verify = await bulkVerifyLibraryUseCase(ctx, [entryId], 'verify');
      const rows = await listLibrary(tx, organization.id, PLANNER);
      return { verify, rows };
    });
    expect(before.verify.verifiedCount).toBe(0);
    expect(before.rows[0]?.verificationStatus).toBe('proposed');
    expect(symbolLibraryForWorker(before.rows)).toEqual([]);

    const after = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      const assigned = await assignLibraryTypesUseCase(ctx, [entryId], 'power.socket.single');
      const verify = await bulkVerifyLibraryUseCase(ctx, [entryId], 'verify');
      const rows = await listLibrary(tx, organization.id, PLANNER);
      return { assigned, verify, rows, forWorker: symbolLibraryForWorker(rows) };
    });
    expect(after.assigned.assignedCount).toBe(1);
    expect(after.verify.verifiedCount).toBe(1);
    expect(after.rows[0]).toEqual(
      expect.objectContaining({
        typeKey: 'power.socket.single',
        verificationStatus: 'verified',
        geometryHash: LIB_GEOM_HASH,
      }),
    );
    expect(after.forWorker).toEqual([
      expect.objectContaining({
        signature: 'block:l39',
        typeKey: 'power.socket.single',
        geometryHash: LIB_GEOM_HASH,
      }),
    ]);
    expect(after.rows[0]?.learnedFromKind).toBe('manual');
    expect(after.rows[0]?.template).toEqual(
      expect.objectContaining({
        geometryHash: LIB_GEOM_HASH,
        learnedFromKindOriginal: 'library_import',
        importSource: expect.objectContaining({ fileName: 'office-3096.dwg' }),
      }),
    );
    const history = await database.asUser(owner.id, async (tx) =>
      listLibraryHistory(tx, organization.id, entryId),
    );
    expect(history.some((row) => row.action === 'verified')).toBe(true);
    expect(history.find((row) => row.action === 'verified')?.payload).toEqual(
      expect.objectContaining({
        typeKey: 'power.socket.single',
        learnedFromKind: 'library_import',
        geometryHash: LIB_GEOM_HASH,
        importSource: expect.objectContaining({ fileName: 'office-3096.dwg' }),
      }),
    );
  });
});
