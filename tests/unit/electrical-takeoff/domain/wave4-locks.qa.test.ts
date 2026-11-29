/**
 * Wave 4 — Agent 10 independent QA (auto-confirm + completeness locks).
 * Fails when locked product contracts break. Does not edit migrations or SQL.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  applyAutoConfirmPlan,
  planAutoConfirmEdits,
} from '@/modules/electrical-takeoff/application/auto-confirm';
import { persistAutoConfirmsAfterIngest } from '@/modules/electrical-takeoff/application/auto-confirm-after-ingest';
import { TAKEOFF_CONTRACT_VERSION, type WorkerResult } from '@/modules/electrical-takeoff/domain/contracts';
import { evaluateCompletenessLayers } from '@/modules/electrical-takeoff/domain/completeness-layers';
import { isAutoConfirmWriteEnabled } from '@/modules/electrical-takeoff/domain/auto-confirm-gate';
import { applyEdits, linearForBoq } from '@/modules/electrical-takeoff/domain/edits';
import {
  isOccurrenceEligibleForAutoConfirm,
  type EligibilityContext,
} from '@/modules/electrical-takeoff/domain/eligibility';
import { canApproveManuallyAfterReview, canProduceFinalBoq } from '@/modules/electrical-takeoff/domain/produce-fail-closed';

import { effFromWorker, linearRun, workerDet } from './fixtures';

const repoRoot = join(import.meta.dirname, '../../../..');
const HASH = 'block:*geom:wave4aaaaaaaaaaaa';
const ENTRY = '33333333-3333-4333-8333-333333333333';
const VERSION = 'contract:wave4-qa';
const workerResultStub = {
  contractVersion: TAKEOFF_CONTRACT_VERSION,
  jobId: 'job-wave4',
  status: 'succeeded',
  startedAtIso: '2026-11-28T12:00:00.000Z',
  finishedAtIso: '2026-11-28T12:01:00.000Z',
  engineVersions: { workerBuild: 'wave4' },
  sheets: [],
  detections: [],
  legend: [],
  linear: [],
  warnings: [],
  errors: [],
  stats: {},
} satisfies WorkerResult;

function readRepo(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), 'utf8');
}

function ready(extra?: Parameters<typeof effFromWorker>[1]) {
  const base = workerDet({
    id: 'w4-d1',
    sheetKey: 'p1',
    source: 'dwg',
    typeKey: 'power.socket.single',
    classifiedBy: 'library',
    confidence: 'none',
    geometryHash: HASH,
  });
  return effFromWorker(base, {
    classifiedBy: 'library',
    typeKey: 'power.socket.single',
    confidence: 'none',
    geometryHash: HASH,
    attrPresence: 'not_applicable',
    dynamicPresence: 'not_applicable',
    innerLeafCount: 1,
    installStatus: 'new',
    paperSpace: false,
    status: 'suggested',
    reasons: [],
    ...extra,
  });
}

function ctx(extra?: Partial<EligibilityContext>): EligibilityContext {
  return {
    libraryVerified: true,
    libraryGeometryHash: HASH,
    officeKnown: true,
    officeSplitRuleVerified: false,
    conversionIntegrity: 'ok',
    sheetAnalyzedFull: true,
    ...extra,
  };
}

function planInput(
  detections: ReturnType<typeof ready>[],
  context: EligibilityContext = ctx(),
  knowledgeVersion = VERSION,
  libraryEntryIdByDetectionId: Record<string, string> = { 'w4-d1': ENTRY },
) {
  return {
    detections,
    eligibilityResults: detections.map((detection) => ({
      detectionId: detection.id,
      context,
    })),
    knowledgeVersion,
    libraryEntryIdByDetectionId,
  };
}

describe('QA wave 4 locks — auto-confirm & completeness', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('A. Production auto-confirm blocked (gate פרודקשן)', () => {
    it('isAutoConfirmWriteEnabled is false when NODE_ENV is production even with TAKEOFF_AUTO_CONFIRM=1', () => {
      expect(
        isAutoConfirmWriteEnabled({
          env: { NODE_ENV: 'production', TAKEOFF_AUTO_CONFIRM: '1' },
        }),
      ).toBe(false);
    });

    it('isAutoConfirmWriteEnabled is false when VERCEL_ENV is production even with TAKEOFF_AUTO_CONFIRM=true', () => {
      expect(
        isAutoConfirmWriteEnabled({
          env: { NODE_ENV: 'development', VERCEL_ENV: 'production', TAKEOFF_AUTO_CONFIRM: 'true' },
        }),
      ).toBe(false);
      expect(
        isAutoConfirmWriteEnabled({
          env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: '1' },
          vercelEnv: 'production',
        }),
      ).toBe(false);
    });

    it('persistAutoConfirmsAfterIngest returns written:0 and never touches the db when the gate is off', async () => {
      vi.stubEnv('NODE_ENV', 'production');
      vi.stubEnv('TAKEOFF_AUTO_CONFIRM', '1');
      const db = {
        select() {
          throw new Error('persistAutoConfirmsAfterIngest must not query when production gate is off');
        },
      };
      await expect(
        persistAutoConfirmsAfterIngest(db as never, {
          organizationId: 'org-w4',
          projectId: 'proj-w4',
          analysisId: 'analysis-w4',
          jobId: 'job-w4',
          result: workerResultStub,
        }),
      ).resolves.toEqual({ written: 0 });

      vi.stubEnv('NODE_ENV', 'test');
      vi.stubEnv('VERCEL_ENV', 'production');
      await expect(
        persistAutoConfirmsAfterIngest(db as never, {
          organizationId: 'org-w4',
          projectId: 'proj-w4',
          analysisId: 'analysis-w4',
          jobId: 'job-w4',
          result: workerResultStub,
        }),
      ).resolves.toEqual({ written: 0 });
    });
  });

  describe('B. Sticky unconfirm (user_unconfirmed)', () => {
    const base = [workerDet({ id: 'sticky-w4', sheetKey: 'p1' })];

    it('blocks system confirm after user unconfirm and keeps user_unconfirmed', () => {
      const planned = planAutoConfirmEdits(planInput([ready({ id: 'sticky-w4', reasons: ['user_unconfirmed'] })]));
      expect(planned).toEqual([]);

      const blocked = applyEdits(base, [
        { op: 'unconfirm', detectionIds: ['sticky-w4'] },
        { op: 'confirm', detectionIds: ['sticky-w4'], actorType: 'system', knowledgeVersion: VERSION, libraryEntryId: ENTRY },
      ]);
      const row = blocked.find((item) => item.id === 'sticky-w4');
      expect(row?.status).toBe('suggested');
      expect(row?.reasons).toContain('user_unconfirmed');
    });

    it('allows user confirm without overrideUnconfirm and system confirm only with overrideUnconfirm', () => {
      const byUser = applyEdits(base, [
        { op: 'unconfirm', detectionIds: ['sticky-w4'] },
        { op: 'confirm', detectionIds: ['sticky-w4'], actorType: 'user' },
      ]);
      expect(byUser.find((row) => row.id === 'sticky-w4')?.status).toBe('confirmed');
      expect(byUser.find((row) => row.id === 'sticky-w4')?.reasons).not.toContain('user_unconfirmed');

      const bySystemOverride = applyEdits(base, [
        { op: 'unconfirm', detectionIds: ['sticky-w4'] },
        {
          op: 'confirm',
          detectionIds: ['sticky-w4'],
          actorType: 'system',
          overrideUnconfirm: true,
          knowledgeVersion: VERSION,
          libraryEntryId: ENTRY,
        },
      ]);
      expect(bySystemOverride.find((row) => row.id === 'sticky-w4')?.status).toBe('confirmed');
      expect(bySystemOverride.find((row) => row.id === 'sticky-w4')?.reasons).not.toContain('user_unconfirmed');
    });
  });

  describe('C. No duplicate confirm writes', () => {
    it('planAutoConfirmEdits returns no confirm when detection status is already confirmed', () => {
      expect(planAutoConfirmEdits(planInput([ready({ status: 'confirmed' })]))).toEqual([]);
      expect(
        planAutoConfirmEdits({
          ...planInput([ready({ status: 'confirmed' }), ready({ id: 'w4-d2', status: 'suggested' })]),
          libraryEntryIdByDetectionId: { 'w4-d1': ENTRY, 'w4-d2': ENTRY },
          eligibilityResults: [
            { detectionId: 'w4-d1', context: ctx() },
            { detectionId: 'w4-d2', context: ctx() },
          ],
        }),
      ).toEqual([
        {
          op: 'confirm',
          detectionIds: ['w4-d2'],
          actorType: 'system',
          knowledgeVersion: VERSION,
          libraryEntryId: ENTRY,
        },
      ]);
    });

    it('applyEdits is idempotent when the same system confirm is applied twice', () => {
      const confirm = {
        op: 'confirm' as const,
        detectionIds: ['sticky-w4'],
        actorType: 'system' as const,
        knowledgeVersion: VERSION,
        libraryEntryId: ENTRY,
      };
      const baseRows = [workerDet({ id: 'sticky-w4', sheetKey: 'p1' })];
      const once = applyEdits(baseRows, [confirm]);
      const twice = applyEdits(baseRows, [confirm, confirm]);
      expect(once.find((row) => row.id === 'sticky-w4')?.status).toBe('confirmed');
      expect(twice.find((row) => row.id === 'sticky-w4')?.status).toBe('confirmed');
      expect(twice.find((row) => row.id === 'sticky-w4')?.reasons).toEqual(once.find((row) => row.id === 'sticky-w4')?.reasons);
    });
  });

  describe('D. knowledgeVersion + libraryEntryId on system confirms', () => {
    it('returns no edits when knowledgeVersion is blank or whitespace', () => {
      expect(planAutoConfirmEdits({ ...planInput([ready()]), knowledgeVersion: '' })).toEqual([]);
      expect(planAutoConfirmEdits({ ...planInput([ready()]), knowledgeVersion: '   ' })).toEqual([]);
    });

    it('persists knowledgeVersion and libraryEntryId on every planned system confirm', () => {
      const edits = planAutoConfirmEdits(planInput([ready()]));
      expect(edits).toHaveLength(1);
      const first = edits[0];
      expect(first?.op).toBe('confirm');
      if (!first || first.op !== 'confirm') throw new Error('expected confirm edit');
      expect(first.actorType).toBe('system');
      expect(first.knowledgeVersion).toBe(VERSION);
      expect(first.libraryEntryId).toBe(ENTRY);
      expect(first.overrideUnconfirm).toBeUndefined();
    });
  });

  describe('E. Professional / eligibility conflicts block auto-confirm', () => {
    it('blocks legend vs library and internal legend conflict', () => {
      expect(
        planAutoConfirmEdits(
          planInput([ready({ reasons: ['library_legend_direct_conflict'] })], ctx({ libraryGeometryHash: HASH })),
        ),
      ).toEqual([]);
      expect(
        planAutoConfirmEdits(planInput([ready({ legendHoldReason: 'conflict' })], ctx({ internalLegendConflict: true }))),
      ).toEqual([]);
      expect(isOccurrenceEligibleForAutoConfirm(ready({ legendHoldReason: 'conflict' }), ctx()).eligible).toBe(false);
    });

    it.each([
      'possible_duplicate',
      'install_unknown',
      'conversion_integrity_unknown',
    ] as const)('blocks auto-confirm for hard hold %s', (reason) => {
      const detection =
        reason === 'install_unknown'
          ? ready({ installStatus: 'unknown', reasons: ['install_unknown'] })
          : ready({ reasons: [reason] });
      expect(planAutoConfirmEdits(planInput([detection]))).toEqual([]);
      expect(isOccurrenceEligibleForAutoConfirm(detection, ctx()).eligible).toBe(false);
    });
  });

  describe('F. Final produce fail-closed when completeness unproven', () => {
    it('blocks canProduceFinalBoq when conversionIntegrity is unknown', () => {
      const snapshot = evaluateCompletenessLayers({
        detections: [ready()],
        linearIngestEnabled: true,
        templateRequiresLengths: false,
        conversionIntegrity: 'unknown',
        sourcesScanned: ['dwg'],
        sheets: [{ analyzed: 'full', xrefsMissing: [], included: true }],
      });
      expect(snapshot.conversionIntegrity).toBe('unknown');
      expect(snapshot.finalProduce).not.toBe('green');
      expect(canProduceFinalBoq(snapshot)).toBe(false);
      expect(
        canApproveManuallyAfterReview({
          unclassifiedCount: 0,
          needsReviewCount: 0,
          planReviewConfirmed: true,
          hasQuantityLine: true,
        }),
      ).toBe(true);
    });

    it('blocks finalProduce when template requires lengths but linear ingest is off', () => {
      const snapshot = evaluateCompletenessLayers({
        detections: [ready({ status: 'confirmed' })],
        linearIngestEnabled: false,
        templateRequiresLengths: true,
        conversionIntegrity: 'ok',
        sourcesScanned: ['dwg'],
        sheets: [{ analyzed: 'full', xrefsMissing: [], included: true }],
        verifiedLibraryPresent: true,
        eligibility: new Map([['w4-d1', true]]),
      });
      expect(snapshot.finalProduce).toBe('blocked');
      expect(canProduceFinalBoq(snapshot)).toBe(false);
    });

    it('keeps metres at zero when scale is unverified even if a length was typed', () => {
      const unscaled = linearRun(false);
      const withUserLength = linearForBoq([unscaled], [
        { op: 'set_linear_length', linearId: unscaled.id, lengthMeters: 15 },
      ]);
      expect(withUserLength[0]?.scaleVerified).toBe(false);
      expect(withUserLength[0]?.lengthMeters).toBeNull();
      expect(withUserLength.some((row) => (row.lengthMeters ?? 0) > 0)).toBe(false);
    });
  });

  describe('G. Lengths in completeness gates', () => {
    it('canProduceFinalBoq rejects templateRequiresLengths when linearIngestEnabled is false', () => {
      expect(
        canProduceFinalBoq({
          technical: 'green',
          identification: 'green',
          classification: 'green',
          quantities: 'green',
          autoConfirmEligible: 'green',
          finalProduce: 'green',
          conversionIntegrity: 'ok',
          linearIngestEnabled: false,
          templateRequiresLengths: true,
          autoConfirmEnabled: true,
        }),
      ).toBe(false);
    });

    it('evaluateCompletenessLayers marks finalProduce blocked for lengths template without linear ingest', () => {
      const snapshot = evaluateCompletenessLayers({
        detections: [],
        linearIngestEnabled: false,
        templateRequiresLengths: true,
        conversionIntegrity: 'ok',
        sourcesScanned: ['dwg'],
        sheets: [{ analyzed: 'full' }],
      });
      expect(snapshot.templateRequiresLengths).toBe(true);
      expect(snapshot.linearIngestEnabled).toBe(false);
      expect(snapshot.finalProduce).toBe('blocked');
    });
  });

  describe('H. Positive auto-confirm path (eligible library hit)', () => {
    const positivePlanInput = planInput([ready()]);

    it('planAutoConfirmEdits confirms eligible verified-library geometry with knowledgeVersion and libraryEntryId', () => {
      expect(isOccurrenceEligibleForAutoConfirm(ready(), ctx()).eligible).toBe(true);
      const edits = planAutoConfirmEdits(positivePlanInput);
      expect(edits).toEqual([
        {
          op: 'confirm',
          detectionIds: ['w4-d1'],
          actorType: 'system',
          knowledgeVersion: VERSION,
          libraryEntryId: ENTRY,
        },
      ]);
    });

    it('applyAutoConfirmPlan emits edits only with TAKEOFF_AUTO_CONFIRM=1 outside production', () => {
      expect(
        applyAutoConfirmPlan({
          ...positivePlanInput,
          env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: '1' },
          vercelEnv: 'preview',
          fullCheckMode: false,
        }),
      ).toEqual([
        {
          op: 'confirm',
          detectionIds: ['w4-d1'],
          actorType: 'system',
          knowledgeVersion: VERSION,
          libraryEntryId: ENTRY,
        },
      ]);

      const applied = applyEdits(
        [
          workerDet({
            id: 'w4-d1',
            sheetKey: 'p1',
            source: 'dwg',
            typeKey: 'power.socket.single',
            classifiedBy: 'library',
            geometryHash: HASH,
          }),
        ],
        applyAutoConfirmPlan({
          ...positivePlanInput,
          env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: '1' },
          vercelEnv: 'development',
        }),
      );
      expect(applied.find((row) => row.id === 'w4-d1')?.status).toBe('confirmed');
    });
  });

  describe('I. Three-surface — auto-confirm stays server-side only', () => {
    it('only worker-callback ingest path calls persistAutoConfirmsAfterIngest', () => {
      const callbacks = readRepo('src/modules/electrical-takeoff/application/worker-callbacks.ts');
      expect(callbacks).toMatch(/\bpersistAutoConfirmsAfterIngest\s*\(/);
      expect(callbacks).toContain("import 'server-only'");

      const surfaces = [
        'src/app/[locale]/employee/(shell)/projects/[projectId]/takeoff/takeoff-employee-client.tsx',
        'src/app/[locale]/(app)/projects/[projectId]/takeoff/takeoff-owner-client.tsx',
        'src/app/[locale]/contractor/(portal)/projects/[projectId]/takeoff/[analysisId]/page.tsx',
      ];
      for (const relativePath of surfaces) {
        const src = readRepo(relativePath);
        expect(src).not.toMatch(/\bapplyAutoConfirmPlan\b/);
        expect(src).not.toMatch(/\bpersistAutoConfirmsAfterIngest\b/);
        expect(src).not.toMatch(/TAKEOFF_AUTO_CONFIRM/);
      }
    });
  });
});