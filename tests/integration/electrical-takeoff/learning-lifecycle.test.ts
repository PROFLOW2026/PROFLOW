import { describe, expect, it } from 'vitest';
import { takeoffDesignOffices } from '@drizzle/schema';

import {
  assignAnalysisConsultantUseCase,
  getLibraryRecoveryUseCase,
  saveLibraryCandidatesUseCase,
} from '@/modules/electrical-takeoff/application/library-recovery';
import { createDesignOfficeUseCase } from '@/modules/electrical-takeoff/application/design-offices';
import { applyEditsUseCase, createAnalysisUseCase, getAnalysisViewUseCase } from '@/modules/electrical-takeoff/application/use-cases';
import { symbolLibraryPayloadForAnalysis } from '@/modules/electrical-takeoff/application/symbol-library-request';
import { applyWorkerResult } from '@/modules/electrical-takeoff/application/worker-callbacks';
import {
  attachApprovalToAnalysis,
  findApproval,
  insertAnalysis,
  insertApproval,
  insertFile,
  insertJob,
  listEdits,
  listLibrary,
} from '@/modules/electrical-takeoff/data/takeoff.repository';
import { TAKEOFF_CONTRACT_VERSION, type WorkerDetection, type WorkerResult } from '@/modules/electrical-takeoff/domain/contracts';
import { TakeoffError } from '@/modules/electrical-takeoff/domain/errors';
import { isAutoConfirmWriteEnabled } from '@/modules/electrical-takeoff/domain/auto-confirm-gate';
import { resolveOrgContext } from '@/modules/tenancy';
import { createProjectAs } from '../../setup/dg-fixtures';
import { createTestOrganization, createTestUser, seedSystem } from '../../setup/fixtures';
import { createTakeoffTestDatabase } from '../../setup/takeoff-integration-pglite';

const HASH = 'block:*geom:cccccccccccccccc';
const OTHER_HASH = 'block:*geom:dddddddddddddddd';

function mark(fileId: string, overrides: Partial<WorkerDetection>): WorkerDetection {
  return {
    id: 'layout:A#1',
    sheetKey: 'layout:A',
    fileId,
    source: 'dwg',
    x: 10,
    y: 10,
    w: 12,
    h: 12,
    signature: 'block:23e',
    signatureKind: 'dwg-block',
    rawClass: '23e',
    blockName: '23e',
    geometryHash: HASH,
    typeKey: null,
    classifiedBy: 'none',
    confidence: 'none',
    reasons: ['unclassified'],
    ...overrides,
  };
}

describe('takeoff learning lifecycle', () => {
  it('keeps consultant identity, assignment, and explicit verification apart', async () => {
    process.env.TAKEOFF_FORCE_PERSISTENT = '1';
    const database = await createTakeoffTestDatabase();
    await seedSystem(database);
    const owner = await createTestUser(database, 'takeoff-learn-owner@example.test');
    const { organization } = await createTestOrganization(database, owner, 'Learn Org');
    const projectId = await createProjectAs(database, owner.id, organization.id, 'Learn');
    const otherOwner = await createTestUser(database, 'takeoff-learn-other@example.test');
    const other = await createTestOrganization(database, otherOwner, 'Other Org');

    const created = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      const office = await createDesignOfficeUseCase(ctx, { name: 'משרד כהן' });
      const analysis = await createAnalysisUseCase(ctx, projectId, {
        name: 'ניתוח עם יועץ בלי ספרייה',
        officeId: office.id,
        useLibrary: false,
      });
      return { ctx, office, analysis };
    });

    expect(created.analysis.plannerKey).not.toBe('unknown');
    expect(created.analysis.useLibrary).toBe(false);
    expect(created.analysis.officeId).toBe(created.office.id);

    await expect(
      database.asUser(owner.id, async (tx) => {
        const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
        const [unknownOffice] = await tx
          .insert(takeoffDesignOffices)
          .values({ organizationId: organization.id, name: 'unknown', slug: 'unknown', isDefault: false })
          .returning();
        return createAnalysisUseCase(ctx, projectId, { name: 'חסום', officeId: unknownOffice!.id, useLibrary: true });
      }),
    ).rejects.toBeInstanceOf(TakeoffError);

    const seeded = await database.asService(async (db) => {
      const analysis = await insertAnalysis(db, {
        organizationId: organization.id,
        projectId,
        name: 'ניתוח קיים',
        plannerKey: 'unknown',
        createdByActorType: 'internal',
      });
      const file = await insertFile(db, {
        organizationId: organization.id,
        projectId,
        analysisId: analysis.id,
        name: '3643-EL.dwg',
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
            sheetKey: 'layout:A',
            fileId: file.id,
            name: 'A',
            kind: 'dwg_layout',
            index: 0,
            widthPx: 100,
            heightPx: 100,
            previewArtifact: null,
            scale: { ratio: null, metersPerPreviewPx: null, verified: false, source: 'none' },
            analyzed: 'full',
            xrefsMissing: [],
            hiddenByLayers: 0,
          },
        ],
        detections: [
          mark(file.id, { id: 'layout:A#ready', signature: 'block:23e', blockName: '23e', rawClass: '23e' }),
          mark(file.id, { id: 'layout:A#wp1', signature: 'block:WP', blockName: 'WP', rawClass: 'WP', x: 20 }),
          mark(file.id, { id: 'layout:A#wp2', signature: 'block:WP', blockName: 'WP', rawClass: 'WP', x: 30 }),
          mark(file.id, { id: 'layout:A#nohash', signature: 'block:empty', blockName: 'empty', rawClass: 'empty', geometryHash: undefined, x: 40 }),
        ],
        legend: [],
        linear: [],
        warnings: [],
        errors: [],
        stats: {},
        engineVersions: {},
      };
      await applyWorkerResult(db, job.id, result);
      return { analysisId: analysis.id };
    });

    const classified = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      let view = await getAnalysisViewUseCase(ctx, seeded.analysisId);
      view = await applyEditsUseCase(
        ctx,
        seeded.analysisId,
        [
          { op: 'reclassify', detectionId: 'layout:A#ready', typeKey: 'light.point', saveToLibrary: false },
          { op: 'reclassify', detectionId: 'layout:A#wp1', typeKey: 'other.grounding', saveToLibrary: false },
          { op: 'reclassify', detectionId: 'layout:A#wp2', typeKey: 'unknown.unclassified', saveToLibrary: false },
          { op: 'confirm', detectionIds: ['layout:A#ready'] },
        ],
        view.summary.revision,
      );
      return view;
    });

    const beforeQty = classified.boq.lines.map((line) => `${line.typeKey ?? ''}:${line.quantity}`);
    const beforeTypes = classified.detections.map((row) => `${row.id}:${row.typeKey ?? ''}:${row.status}`).sort();
    const approved = await database.asService(async (db) => {
      const approval = await insertApproval(db, {
        organizationId: organization.id,
        projectId,
        analysisId: seeded.analysisId,
        boqJson: classified.boq as unknown as Record<string, unknown>,
        detectionsHash: 'hash-frozen',
        fileVersionsJson: { file: 1 },
        ruleSetVersion: 1,
        librarySnapshot: [],
        approvedByUserId: owner.id,
      });
      await attachApprovalToAnalysis(db, organization.id, seeded.analysisId, approval.id, owner.id);
      return approval.id;
    });
    const editsBefore = await database.asService((db) => listEdits(db, organization.id, seeded.analysisId));

    const assigned = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      const member = { ...ctx, roleKeys: ['member'] as const };
      await expect(assignAnalysisConsultantUseCase(member, seeded.analysisId, { officeId: created.office.id, useLibrary: false }, classified.summary.revision)).rejects.toBeInstanceOf(TakeoffError);
      return assignAnalysisConsultantUseCase(ctx, seeded.analysisId, { officeId: created.office.id, useLibrary: false }, classified.summary.revision);
    });

    expect(assigned.summary.plannerKey).toBe(created.analysis.plannerKey);
    expect(assigned.summary.useLibrary).toBe(false);
    expect(assigned.summary.status).toBe('approved');
    expect(assigned.detections.map((row) => `${row.id}:${row.typeKey ?? ''}:${row.status}`).sort()).toEqual(beforeTypes);
    expect(assigned.boq.lines.map((line) => `${line.typeKey ?? ''}:${line.quantity}`)).toEqual(beforeQty);

    const after = await database.asService(async (db) => {
      const approval = await findApproval(db, organization.id, approved);
      const edits = await listEdits(db, organization.id, seeded.analysisId);
      return { approval, edits };
    });
    expect(after.approval?.detectionsHash).toBe('hash-frozen');
    expect(JSON.stringify(after.approval?.librarySnapshot)).toBe('[]');
    expect(after.edits).toHaveLength(editsBefore.length + 1);
    expect(after.edits.at(-1)?.op).toMatchObject({ op: 'assign_consultant', useLibrary: false });

    const saved = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      const member = { ...ctx, roleKeys: ['member'] as const };
      await expect(
        saveLibraryCandidatesUseCase(member, seeded.analysisId, {
          groups: [{ signature: 'block:23e', geometryHash: HASH, typeKey: 'light.point' }],
          verifyForFuture: false,
        }),
      ).rejects.toBeInstanceOf(TakeoffError);
      const first = await saveLibraryCandidatesUseCase(ctx, seeded.analysisId, {
        groups: [
          { signature: 'block:23e', geometryHash: HASH, typeKey: 'light.point' },
          { signature: 'block:WP', geometryHash: HASH, typeKey: 'other.grounding' },
          { signature: 'block:empty', geometryHash: '', typeKey: 'light.point' },
          { signature: 'block:23e', geometryHash: HASH, typeKey: 'unknown.unclassified' },
        ],
        verifyForFuture: false,
      });
      const again = await saveLibraryCandidatesUseCase(ctx, seeded.analysisId, {
        groups: [{ signature: 'block:23e', geometryHash: HASH, typeKey: 'light.point' }],
        verifyForFuture: false,
      });
      const conflict = await saveLibraryCandidatesUseCase(ctx, seeded.analysisId, {
        groups: [{ signature: 'block:23e', geometryHash: HASH, typeKey: 'power.socket.single' }],
        verifyForFuture: false,
      });
      const rows = await listLibrary(tx, organization.id, created.analysis.plannerKey);
      const hidden = symbolLibraryPayloadForAnalysis({ useLibrary: true, plannerKey: created.analysis.plannerKey }, rows);
      const off = symbolLibraryPayloadForAnalysis({ useLibrary: false, plannerKey: created.analysis.plannerKey }, rows);
      return { first, again, conflict, rows, hidden, off };
    });

    expect(saved.first.saved.map((row) => row.signature)).toEqual(['block:23e']);
    expect(saved.first.saved[0]?.verified).toBe(false);
    expect(saved.first.rejected.map((row) => row.signature).sort()).toEqual(['block:23e', 'block:WP', 'block:empty'].sort());
    expect(saved.hidden).toEqual([]);
    expect(saved.off).toEqual([]);
    expect(saved.rows).toHaveLength(1);
    expect(saved.again.saved[0]?.entryId).toBe(saved.rows[0]?.id);
    expect(saved.conflict.rejected[0]?.reason).toBe('meaning_conflict');
    expect(saved.rows[0]?.typeKey).toBe('light.point');

    const verified = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      const result = await saveLibraryCandidatesUseCase(ctx, seeded.analysisId, {
        groups: [{ signature: 'block:23e', geometryHash: HASH, typeKey: 'light.point' }],
        verifyForFuture: true,
      });
      const rows = await listLibrary(tx, organization.id, created.analysis.plannerKey);
      const payload = symbolLibraryPayloadForAnalysis({ useLibrary: true, plannerKey: created.analysis.plannerKey }, rows);
      const otherPlanner = symbolLibraryPayloadForAnalysis(
        { useLibrary: true, plannerKey: 'office-other' },
        await listLibrary(tx, organization.id, 'office-other'),
      );
      const recovery = await getLibraryRecoveryUseCase(ctx, seeded.analysisId);
      return { result, rows, payload, otherPlanner, recovery };
    });

    expect(verified.result.saved[0]?.verified).toBe(true);
    expect(verified.payload).toEqual([
      expect.objectContaining({
        signature: 'block:23e',
        geometryHash: HASH,
        typeKey: 'light.point',
        plannerKey: created.analysis.plannerKey,
      }),
    ]);
    expect(verified.otherPlanner).toEqual([]);
    expect(verified.recovery.conflictCount).toBeGreaterThan(0);
    expect(verified.recovery.ready.some((group) => group.blockName === 'WP')).toBe(false);
    expect(verified.recovery.legendLinkedCount).toBe(0);

    const isolated = await database.asUser(otherOwner.id, async (tx) => {
      await resolveOrgContext(tx, { userId: otherOwner.id, organizationId: other.organization.id, locale: 'he' });
      return listLibrary(tx, other.organization.id, created.analysis.plannerKey);
    });
    expect(isolated).toEqual([]);

    const unchanged = await database.asUser(owner.id, async (tx) => {
      const ctx = await resolveOrgContext(tx, { userId: owner.id, organizationId: organization.id, locale: 'he' });
      return getAnalysisViewUseCase(ctx, seeded.analysisId);
    });
    expect(unchanged.detections.find((row) => row.id === 'layout:A#ready')?.typeKey).toBe('light.point');
    expect(unchanged.boq.lines.map((line) => `${line.typeKey ?? ''}:${line.quantity}`)).toEqual(beforeQty);
    expect(isAutoConfirmWriteEnabled({ env: { NODE_ENV: 'production', TAKEOFF_AUTO_CONFIRM: '1' } })).toBe(false);
    expect(symbolLibraryPayloadForAnalysis({ useLibrary: true, plannerKey: created.analysis.plannerKey }, [
      {
        id: 'x',
        plannerKey: created.analysis.plannerKey,
        signatureKind: 'dwg-block',
        signature: 'block:23e',
        template: null,
        typeKey: 'light.point',
        createdAt: new Date(),
        verificationStatus: 'verified',
        geometryHash: OTHER_HASH,
      },
    ])[0]?.geometryHash).toBe(OTHER_HASH);
  });
});
