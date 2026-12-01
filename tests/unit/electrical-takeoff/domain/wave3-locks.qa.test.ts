/**
 * Wave 3 Agent 10 — independent QA locks.
 * These tests fail when a locked contract is broken. They do not change product code.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { applyEditsWithOrphans } from '@/modules/electrical-takeoff/application/domain-runtime';
import { conversionIntegrityFromStats } from '@/modules/electrical-takeoff/application/completeness-view';
import { computeBoq } from '@/modules/electrical-takeoff/domain/boq-engine';
import { loadDefaultCatalog } from '@/modules/electrical-takeoff/domain/catalog';
import { evaluateCompletenessLayers } from '@/modules/electrical-takeoff/domain/completeness-layers';
import type {
  AnalysisView,
  CompletenessSnapshotDto,
  EffectiveDetection,
  TakeoffEdit,
  WorkerDetection,
  WorkerLinear,
} from '@/modules/electrical-takeoff/domain/contracts';
import {
  isApprovedQuantityAllowed,
  isBoqLineCountable,
  isDetectionCountable,
} from '@/modules/electrical-takeoff/domain/counting-policy';
import { applyEdits, isLegendLinearHold, linearForBoq } from '@/modules/electrical-takeoff/domain/edits';
import { DEFAULT_RULE_SET } from '@/modules/electrical-takeoff/domain/measurement';
import { approvedQuantityForMultiAccessory } from '@/modules/electrical-takeoff/domain/multi-accessory-policy';
import { canApproveManuallyAfterReview, canProduceFinalBoq } from '@/modules/electrical-takeoff/domain/produce-fail-closed';
import { deriveExceptionQueueFallback } from '@/modules/electrical-takeoff/ui/exception-queue-fallback';
import { externalReviewApi } from '@/modules/external-tools/ui/review-api';

import { effFromWorker, sheetDto, workerDet } from './fixtures';

const repoRoot = join(import.meta.dirname, '../../../..');
const catalog = loadDefaultCatalog();

const greenProduce: CompletenessSnapshotDto = {
  technical: 'green',
  identification: 'green',
  classification: 'green',
  quantities: 'green',
  autoConfirmEligible: 'green',
  finalProduce: 'green',
  conversionIntegrity: 'ok',
  linearIngestEnabled: true,
  templateRequiresLengths: false,
  autoConfirmEnabled: true,
};

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

function readRepo(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), 'utf8');
}

function approvedQuantity(detection: EffectiveDetection): number {
  const boq = computeBoq({
    detections: [detection],
    sheets: [sheetDto({ sheetKey: detection.sheetKey, kind: 'dwg_model' })],
    areas: [],
    catalog,
    ruleSet: DEFAULT_RULE_SET,
    linear: [],
    state: 'approved',
  });
  return boq.lines
    .filter((line) => line.detectionIds.includes(detection.id))
    .reduce((sum, line) => sum + line.quantity, 0);
}

function countableMark(id: string, extra?: Partial<EffectiveDetection>): EffectiveDetection {
  return effFromWorker(workerDet({ id, sheetKey: 'p1', source: 'dwg', typeKey: 'power.socket.single' }), {
    source: 'dwg',
    status: 'suggested',
    reasons: [],
    needsReview: false,
    ...extra,
  });
}

function det(id: string, extra: Partial<WorkerDetection> = {}): WorkerDetection {
  return {
    id,
    sheetKey: 'p1',
    fileId: 'f1',
    source: 'dwg',
    x: 100,
    y: 200,
    w: 10,
    h: 10,
    signature: 'block:socket',
    signatureKind: 'dwg-block',
    rawClass: 'SOCKET',
    typeKey: 'power.socket.single',
    classifiedBy: 'library',
    confidence: 'high',
    reasons: [],
    geometryHash: 'geomhash-socket-wave3',
    native: { x: 10, y: 20 },
    ...extra,
  };
}

describe('QA wave 3 locks', () => {
  describe('1. missing conversionIntegrity is unknown and cannot produce a final BOQ', () => {
    it('treats missing, empty, and undefined stats as unknown', () => {
      expect(conversionIntegrityFromStats(undefined)).toBe('unknown');
      expect(conversionIntegrityFromStats({})).toBe('unknown');
      expect(conversionIntegrityFromStats({ conversionIntegrity: undefined })).toBe('unknown');
      expect(conversionIntegrityFromStats({ conversionIntegrity: null })).toBe('unknown');
    });

    it('blocks final produce when the only defect is that unknown integrity', () => {
      for (const stats of [undefined, {}, { conversionIntegrity: undefined }] as const) {
        const integrity = conversionIntegrityFromStats(stats);
        expect(canProduceFinalBoq({ ...greenProduce, conversionIntegrity: integrity })).toBe(false);
      }
      expect(canProduceFinalBoq({ ...greenProduce, conversionIntegrity: 'unknown' })).toBe(false);
      expect(
        canApproveManuallyAfterReview({
          unclassifiedCount: 0,
          needsReviewCount: 0,
          planReviewConfirmed: true,
          hasQuantityLine: true,
        }),
      ).toBe(true);
    });

    it('evaluateCompletenessLayers also refuses a missing integrity value', () => {
      const snapshot = evaluateCompletenessLayers({
        detections: [],
        linearIngestEnabled: true,
        templateRequiresLengths: false,
      });
      expect(snapshot.conversionIntegrity).toBe('unknown');
      expect(canProduceFinalBoq(snapshot)).toBe(false);
      expect(canProduceFinalBoq({ ...greenProduce, conversionIntegrity: snapshot.conversionIntegrity })).toBe(false);
    });
  });

  describe('2. legacy unique is not dropped in 0218 / 0219 / 0220', () => {
    const migrations = [
      'drizzle/migrations/0218_takeoff_design_offices.sql',
      'drizzle/migrations/0219_takeoff_library_relations.sql',
      'drizzle/migrations/0220_takeoff_boq_templates.sql',
    ];

    it.each(migrations)('%s does not drop takeoff_planner_symbol_library_uq', (relativePath) => {
      const sql = readRepo(relativePath);
      expect(sql.length).toBeGreaterThan(0);
      expect(sql.toLowerCase()).not.toMatch(
        /drop\s+(index|constraint)\b[^;]*takeoff_planner_symbol_library_uq/,
      );
    });

    it('0218 still records that the legacy unique is kept', () => {
      const sql = readRepo('drizzle/migrations/0218_takeoff_design_offices.sql');
      expect(sql).toMatch(/takeoff_planner_symbol_library_uq/);
      expect(sql).toMatch(/LEGACY unique/i);
    });
  });

  describe('3. unresolved multi-accessory is not approved quantity 1', () => {
    const unresolved = countableMark('multi-reason', {
      reasons: ['multi_accessory_unresolved'],
      innerLeafCount: 2,
    });
    const leavesOnly = countableMark('multi-leaves', { reasons: [], innerLeafCount: 3 });

    it('refuses approved quantity when the reason is present', () => {
      expect(isApprovedQuantityAllowed(unresolved)).toBe(false);
      expect(isApprovedQuantityAllowed(unresolved, { officeSplitRuleVerified: true })).toBe(false);
      expect(isBoqLineCountable(unresolved, 'approved')).toBe(false);
      expect(approvedQuantity(unresolved)).toBe(0);
    });

    it('refuses approved quantity 1 when innerLeafCount > 1 and no office rule exists', () => {
      expect(approvedQuantityForMultiAccessory({ innerLeafCount: 2, officeSplitRuleVerified: false })).toEqual({
        allowed: false,
        quantity: null,
      });
      expect(approvedQuantityForMultiAccessory({ innerLeafCount: 3, officeSplitRuleVerified: false }).quantity).not.toBe(
        1,
      );
      expect(isApprovedQuantityAllowed(leavesOnly, { officeSplitRuleVerified: false })).toBe(false);
      expect(isBoqLineCountable(leavesOnly, 'approved')).toBe(false);
      expect(approvedQuantity(leavesOnly)).toBe(0);
    });

    it('still counts one clean accessory as approved quantity 1', () => {
      expect(approvedQuantity(countableMark('clean-socket'))).toBe(1);
    });
  });

  describe('4. detail duplicates and overview viewports are not countable', () => {
    it.each(['possible_detail_duplicate', 'overview_viewport'] as const)('%s is excluded from draft and approved quantities', (reason) => {
      const detection = countableMark(reason, { reasons: [reason] });
      expect(isDetectionCountable(detection)).toBe(false);
      expect(isBoqLineCountable(detection, 'draft')).toBe(false);
      expect(isBoqLineCountable(detection, 'approved')).toBe(false);
      expect(approvedQuantity(detection)).toBe(0);
    });
  });

  describe('5. paper_space_insert is not an approved quantity', () => {
    const paper = countableMark('paper-insert', { reasons: ['paper_space_insert'], paperSpace: true });

    it('does not approve quantity 1', () => {
      expect(isApprovedQuantityAllowed(paper)).toBe(false);
      expect(isBoqLineCountable(paper, 'approved')).toBe(false);
      expect(approvedQuantity(paper)).toBe(0);
    });
  });

  describe('6. user unconfirm stays sticky against system confirm without overrideUnconfirm', () => {
    const base = [workerDet({ id: 'sticky-1', sheetKey: 'p1' })];

    it('lets a system confirm land before any user unconfirm', () => {
      const out = applyEdits(base, [{ op: 'confirm', detectionIds: ['sticky-1'], actorType: 'system' }]);
      expect(out.find((row) => row.id === 'sticky-1')?.status).toBe('confirmed');
    });

    it('keeps the row unconfirmed when system confirm omits overrideUnconfirm', () => {
      for (const confirm of [
        { op: 'confirm' as const, detectionIds: ['sticky-1'], actorType: 'system' as const },
        { op: 'confirm' as const, detectionIds: ['sticky-1'], actorType: 'system' as const, overrideUnconfirm: false },
      ]) {
        const out = applyEdits(base, [{ op: 'unconfirm', detectionIds: ['sticky-1'] }, confirm]);
        const row = out.find((item) => item.id === 'sticky-1');
        expect(row?.status).toBe('suggested');
        expect(row?.status).not.toBe('confirmed');
        expect(row?.reasons).toContain('user_unconfirmed');
      }
    });

    it('allows a user confirm, and a system confirm only with overrideUnconfirm', () => {
      const byUser = applyEdits(base, [
        { op: 'unconfirm', detectionIds: ['sticky-1'] },
        { op: 'confirm', detectionIds: ['sticky-1'], actorType: 'user' },
      ]);
      expect(byUser.find((row) => row.id === 'sticky-1')?.status).toBe('confirmed');

      const overridden = applyEdits(base, [
        { op: 'unconfirm', detectionIds: ['sticky-1'] },
        { op: 'confirm', detectionIds: ['sticky-1'], actorType: 'system', overrideUnconfirm: true },
      ]);
      expect(overridden.find((row) => row.id === 'sticky-1')?.status).toBe('confirmed');
      expect(overridden.find((row) => row.id === 'sticky-1')?.reasons).not.toContain('user_unconfirmed');
    });
  });

  describe('7. cross-job remap orphans a missing geometryHash and does not return a silent empty orphan list', () => {
    const confirm: TakeoffEdit = { op: 'confirm', detectionIds: ['prior-1'] };

    it('orphans when the prior detection has no geometryHash, even if the new id matches', () => {
      const prior = [det('prior-1', { geometryHash: undefined })];
      const next = [det('prior-1')];
      const result = applyEditsWithOrphans(next, [confirm], { priorDetections: prior });
      expect(result.orphanEdits).not.toEqual([]);
      expect(result.orphanEdits).toEqual([confirm]);
      expect(result.detections[0]?.status).toBe('suggested');
      expect(result.appliedEdits).toEqual([]);
    });

    it('orphans whitespace-only and new-side missing hashes', () => {
      const missingOnNext = applyEditsWithOrphans(
        [det('next-1', { geometryHash: undefined })],
        [confirm],
        { priorDetections: [det('prior-1')] },
      );
      expect(missingOnNext.orphanEdits).not.toEqual([]);
      expect(missingOnNext.detections[0]?.status).toBe('suggested');

      const blank = applyEditsWithOrphans(
        [det('prior-1', { geometryHash: '   ' })],
        [confirm],
        { priorDetections: [det('prior-1', { geometryHash: '   ' })] },
      );
      expect(blank.orphanEdits).not.toEqual([]);
      expect(blank.detections[0]?.status).toBe('suggested');
    });

    it('still remaps a unique matching hash and leaves no orphan for that edit', () => {
      const result = applyEditsWithOrphans([det('next-9')], [confirm], {
        priorDetections: [det('prior-1')],
      });
      expect(result.orphanEdits).toEqual([]);
      expect(result.detections[0]?.id).toBe('next-9');
      expect(result.detections[0]?.status).toBe('confirmed');
      expect(result.appliedEdits).toEqual([{ op: 'confirm', detectionIds: ['next-9'] }]);
    });
  });

  describe('8. get-analysis-view calls evaluateCompletenessLayers and buildExceptionQueue', () => {
    it('invokes both builders and returns their results', () => {
      const src = stripComments(readRepo('src/modules/electrical-takeoff/application/get-analysis-view.ts'));
      expect(src).toMatch(
        /import\s*\{[^}]*\bevaluateCompletenessLayers\b[^}]*\}\s*from\s*['"]\.\.\/domain\/completeness-layers['"]/,
      );
      expect(src).toMatch(
        /import\s*\{[^}]*\bbuildExceptionQueue\b[^}]*\}\s*from\s*['"]\.\.\/domain\/exception-queue['"]/,
      );
      expect(src).toMatch(/\bevaluateCompletenessLayers\s*\(/);
      expect(src).toMatch(/\bbuildExceptionQueue\s*\(/);
      expect(src).toMatch(/const\s+completeness\s*=\s*evaluateCompletenessLayers\s*\(/);
      expect(src).toMatch(/const\s+exceptionQueue\s*=\s*buildExceptionQueue\s*\(/);
      expect(src).toMatch(/\bcompleteness\b/);
      expect(src).toMatch(/\bexceptionQueue\b/);
    });
  });

  describe('9. exception-queue fallback excludes library matches that have a geometryHash and no hard hold', () => {
    function queueFor(detections: readonly EffectiveDetection[]) {
      return deriveExceptionQueueFallback({ detections } as AnalysisView);
    }

    const libraryReady = countableMark('lib-ready', {
      classifiedBy: 'library',
      geometryHash: 'geomhash-library-ready',
      needsReview: true,
      reasons: [],
    });

    it('leaves a library hit with a geometryHash and no hard hold out of the fallback queue', () => {
      const queue = queueFor([libraryReady]);
      expect(queue.some((item) => item.detectionId === 'lib-ready')).toBe(false);
    });

    it('keeps the same library hit when the geometryHash is missing or a hard hold is present', () => {
      const missingHash = countableMark('lib-no-hash', {
        classifiedBy: 'library',
        geometryHash: undefined,
        needsReview: true,
        reasons: [],
      });
      const held = countableMark('lib-held', {
        classifiedBy: 'library',
        geometryHash: 'geomhash-library-held',
        needsReview: true,
        reasons: ['possible_duplicate'],
      });
      const queue = queueFor([missingHash, held]);
      expect(queue.some((item) => item.detectionId === 'lib-no-hash')).toBe(true);
      expect(queue.some((item) => item.detectionId === 'lib-held')).toBe(true);
    });
  });

  describe('10. linearForBoq emits no metres without a verified scale, including a legend N2XY hold', () => {
    it('clears metres when the scale is unverified, including a stored length and a typed length', () => {
      const raw: WorkerLinear = {
        id: 'lin-unscaled',
        sheetKey: 'p1',
        fileId: 'f1',
        typeKey: 'linear.conduit',
        points: [
          [0, 0],
          [100, 0],
        ],
        lengthMeters: 9.5,
        lengthPreviewPx: 100,
        scaleVerified: false,
      };
      const out = linearForBoq([raw], [{ op: 'set_linear_length', linearId: raw.id, lengthMeters: 8 }]);
      expect(out).toHaveLength(1);
      expect(out[0]?.scaleVerified).toBe(false);
      expect(out[0]?.lengthMeters).toBeNull();
      expect(out.some((row) => (row.lengthMeters ?? 0) > 0)).toBe(false);
    });

    it('does not emit metres for a legend N2XY hold even when a length was typed', () => {
      const hold: WorkerLinear = {
        id: 'legend-n2xy',
        sheetKey: 'p1',
        fileId: 'f1',
        layer: 'N2XY',
        typeKey: null,
        points: [
          [0, 0],
          [40, 0],
        ],
        lengthMeters: null,
        lengthPreviewPx: 40,
        scaleVerified: true,
      };
      expect(isLegendLinearHold(hold)).toBe(true);
      const out = linearForBoq([hold], [{ op: 'set_linear_length', linearId: hold.id, lengthMeters: 12 }]);
      expect(out.find((row) => row.id === hold.id)?.lengthMeters ?? null).toBeNull();
      expect(out.some((row) => (row.lengthMeters ?? 0) > 0)).toBe(false);
      const boq = computeBoq({
        detections: [],
        sheets: [sheetDto({ sheetKey: 'p1' })],
        areas: [],
        catalog,
        ruleSet: DEFAULT_RULE_SET,
        linear: out,
        state: 'approved',
      });
      expect(boq.lines.some((line) => line.lineKind === 'length' && line.quantity > 0)).toBe(false);
    });
  });

  describe('11. external review-api does not expose importOfficeLibrary as available', () => {
    it('rejects importOfficeLibrary and does not wire a real import', async () => {
      const api = externalReviewApi('sess-wave3-qa');
      await expect(api.importOfficeLibrary('planner-1', ['file-1'])).rejects.toThrow('external_tool_library_closed');
      const src = readRepo('src/modules/external-tools/ui/review-api.ts');
      expect(src).toMatch(/importOfficeLibrary:\s*unavailable/);
      expect(src).toMatch(/assignLibraryTypes:\s*unavailable/);
      expect(src).not.toMatch(/importOfficeLibraryUseCase/);
    });
  });

  describe('12. TakeoffWorkspace is shared and the exception queue is not gated on employeeApp', () => {
    const surfaces = [
      'src/app/[locale]/employee/(shell)/projects/[projectId]/takeoff/takeoff-employee-client.tsx',
      'src/app/[locale]/(app)/projects/[projectId]/takeoff/takeoff-owner-client.tsx',
      'src/app/[locale]/contractor/(portal)/projects/[projectId]/takeoff/[analysisId]/page.tsx',
    ];

    it('routes employee, owner, and contractor takeoff through the shared shell', () => {
      for (const relativePath of surfaces) {
        const src = readRepo(relativePath);
        expect(src).toContain('TakeoffShell');
        expect(src).not.toMatch(/employeeApp/);
      }
      const shell = readRepo('src/modules/electrical-takeoff/ui/takeoff-shell.tsx');
      expect(shell).toContain("from './takeoff-workspace'");
      expect(shell).toMatch(/<TakeoffWorkspace/);
      expect(shell).not.toMatch(/employeeApp/);
    });

    it('renders the exception queue inside TakeoffWorkspace with no employeeApp gate', () => {
      const workspace = readRepo('src/modules/electrical-takeoff/ui/takeoff-workspace.tsx');
      const queue = readRepo('src/modules/electrical-takeoff/ui/takeoff-exception-queue.tsx');
      const external = readRepo('src/modules/external-tools/ui/external-review.tsx');
      expect(workspace).toContain('resolveExceptionQueue');
      expect(workspace).toContain('<TakeoffExceptionQueuePanel');
      expect(workspace).not.toMatch(/employeeApp/);
      expect(queue).not.toMatch(/employeeApp/);
      expect(external).toContain("from '@/modules/electrical-takeoff/ui/takeoff-workspace'");
      expect(external).not.toMatch(/employeeApp/);
    });
  });
});
