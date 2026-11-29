import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { applyAutoConfirmPlan, planAutoConfirmEdits } from '@/modules/electrical-takeoff/application/auto-confirm';
import { isAutoConfirmWriteEnabled } from '@/modules/electrical-takeoff/domain/auto-confirm-gate';
import {
  evaluateCompletenessLayers,
  type CompletenessEvaluationInput,
} from '@/modules/electrical-takeoff/domain/completeness-layers';
import { planConfirmReuse } from '@/modules/electrical-takeoff/domain/confirm-reuse';
import type { CompletenessSnapshotDto, EffectiveDetection } from '@/modules/electrical-takeoff/domain/contracts';
import {
  conversionDropCountFromStats,
  conversionLayerStatus,
  conversionRequiresLibraryReteach,
  conversionReviewScope,
} from '@/modules/electrical-takeoff/domain/conversion-layer';
import { applyEdits } from '@/modules/electrical-takeoff/domain/edits';
import { isOccurrenceEligibleForAutoConfirm, rowEligibleApartFromConversion, type EligibilityContext } from '@/modules/electrical-takeoff/domain/eligibility';
import { buildExceptionQueue } from '@/modules/electrical-takeoff/domain/exception-queue';
import { canApproveManuallyAfterReview, canProduceFinalBoq } from '@/modules/electrical-takeoff/domain/produce-fail-closed';

import { effFromWorker, workerDet } from './fixtures';

const repoRoot = join(import.meta.dirname, '../../../..');
const HASH = 'block:*geom:aaaaaaaaaaaaaaaa';
const sources = ['model', 'viewports', 'paper', 'exploded', 'xref'] as const;
const sheets = [{ analyzed: 'full' as const, xrefsMissing: [] as unknown[], included: true }];

const SIX = [
  'technical',
  'identification',
  'classification',
  'quantities',
  'autoConfirmEligible',
  'finalProduce',
] as const satisfies readonly (keyof CompletenessSnapshotDto)[];

function ready(extra?: Partial<EffectiveDetection>): EffectiveDetection {
  return effFromWorker(
    workerDet({
      id: 'd1',
      sheetKey: 'p1',
      source: 'dwg',
      typeKey: 'power.socket.single',
      classifiedBy: 'library',
      confidence: 'none',
      geometryHash: HASH,
    }),
    {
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
    },
  );
}

function ctx(extra?: Partial<EligibilityContext>): EligibilityContext {
  return {
    libraryVerified: true,
    libraryGeometryHash: HASH,
    officeKnown: true,
    officeSplitRuleVerified: false,
    conversionIntegrity: 'ok',
    conversionDropCount: 0,
    sheetAnalyzedFull: true,
    ...extra,
  };
}

function layers(extra?: Partial<CompletenessEvaluationInput>) {
  return evaluateCompletenessLayers({
    conversionIntegrity: 'ok',
    conversionDropCount: 0,
    sourcesScanned: sources,
    sheets,
    detections: [ready()],
    eligibility: new Map([['d1', true]]),
    verifiedLibraryPresent: true,
    nEligible: 1,
    linearIngestEnabled: true,
    templateRequiresLengths: false,
    autoConfirmEnabled: false,
    ...extra,
  });
}

describe('conversion layer inside the six completeness layers', () => {
  it('keeps unknown conversion off every produce and auto-confirm gate, even with drop count 0', () => {
    expect(conversionLayerStatus('unknown', 0)).toBe('unknown');
    expect(conversionLayerStatus('unknown', null)).toBe('unknown');
    expect(conversionLayerStatus(undefined, 0)).toBe('unknown');
    expect(conversionDropCountFromStats(undefined)).toBeNull();
    expect(conversionDropCountFromStats({})).toBeNull();
    expect(conversionDropCountFromStats({ conversionDropCount: 0 })).toBe(0);

    const snapshot = layers({
      conversionIntegrity: 'unknown',
      conversionDropCount: 0,
      eligibility: new Map([['d1', true]]),
      nEligible: 1,
    });
    expect(SIX.map((key) => snapshot[key])).toEqual([
      'unknown',
      'unknown',
      'green',
      'green',
      'unknown',
      'unknown',
    ]);
    expect(snapshot.conversionIntegrity).toBe('unknown');
    expect(snapshot.conversionDropCount).toBe(0);
    expect(snapshot.autoConfirmEligible).not.toBe('green');
    expect(snapshot.finalProduce).not.toBe('green');
    expect(canProduceFinalBoq(snapshot)).toBe(false);
    expect(
      canProduceFinalBoq({
        ...snapshot,
        technical: 'green',
        identification: 'green',
        classification: 'green',
        quantities: 'green',
        autoConfirmEligible: 'green',
        finalProduce: 'green',
      }),
    ).toBe(false);
  });

  it('greens the conversion contribution only for ok with a measured zero, and blocks loss or a positive count', () => {
    expect(conversionLayerStatus('ok', 0)).toBe('green');
    expect(conversionLayerStatus('ok', null)).toBe('green');
    expect(conversionLayerStatus('lossy', 0)).toBe('blocked');
    expect(conversionLayerStatus('ok', 3)).toBe('blocked');
    expect(conversionLayerStatus('ok', 1.5)).toBe('unknown');

    const measured = layers({ conversionIntegrity: 'ok', conversionDropCount: 0 });
    expect(SIX.map((key) => measured[key])).toEqual(['green', 'green', 'green', 'green', 'green', 'green']);
    expect(canProduceFinalBoq(measured)).toBe(true);

    const dropped = layers({ conversionIntegrity: 'ok', conversionDropCount: 2 });
    expect(dropped.technical).toBe('blocked');
    expect(dropped.identification).toBe('blocked');
    expect(dropped.autoConfirmEligible).toBe('blocked');
    expect(dropped.finalProduce).toBe('blocked');
    expect(canProduceFinalBoq(dropped)).toBe(false);
    expect(
      canProduceFinalBoq({
        technical: 'green',
        identification: 'green',
        classification: 'green',
        quantities: 'green',
        autoConfirmEligible: 'green',
        finalProduce: 'green',
        conversionIntegrity: 'ok',
        conversionDropCount: 2,
        linearIngestEnabled: true,
        templateRequiresLengths: false,
        autoConfirmEnabled: false,
      }),
    ).toBe(false);

    const lossy = layers({ conversionIntegrity: 'lossy', conversionDropCount: 0 });
    expect(lossy.finalProduce).toBe('blocked');
    expect(lossy.autoConfirmEligible).toBe('blocked');
    expect(canProduceFinalBoq(lossy)).toBe(false);
  });

  it('keeps manual approve after review open when conversion is unknown or lossy', () => {
    const reviewed = {
      unclassifiedCount: 0,
      needsReviewCount: 0,
      planReviewConfirmed: true,
      hasQuantityLine: true,
    };
    const unknown = layers({ conversionIntegrity: 'unknown', conversionDropCount: 0 });
    const lossy = layers({ conversionIntegrity: 'lossy', conversionDropCount: 0 });
    expect(unknown.conversionIntegrity).toBe('unknown');
    expect(lossy.conversionIntegrity).toBe('lossy');
    expect(canProduceFinalBoq(unknown)).toBe(false);
    expect(canProduceFinalBoq(lossy)).toBe(false);
    expect(canApproveManuallyAfterReview(reviewed)).toBe(true);
    expect(canApproveManuallyAfterReview({ ...reviewed, planReviewConfirmed: false })).toBe(false);
    expect(canApproveManuallyAfterReview({ ...reviewed, unclassifiedCount: 1 })).toBe(false);
    expect(canApproveManuallyAfterReview({ ...reviewed, needsReviewCount: 1 })).toBe(false);
    expect(canApproveManuallyAfterReview({ ...reviewed, hasQuantityLine: false })).toBe(false);
  });

  it('shows conversion blocked on the completeness summary without owning the approve button', () => {
    const summary = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/ui/takeoff-completeness-summary.tsx'),
      'utf8',
    );
    const workspace = readFileSync(
      join(repoRoot, 'src/modules/electrical-takeoff/ui/takeoff-workspace.tsx'),
      'utf8',
    );
    expect(summary).toMatch(/canProduceFinalBoq/);
    expect(summary).toMatch(/takeoff-produce-blocked/);
    expect(summary).toMatch(/produceBlockedConversion/);
    expect(summary).not.toMatch(/takeoff-approve/);
    expect(summary).not.toMatch(/canApproveManuallyAfterReview/);
    expect(workspace).toMatch(/canApproveManuallyAfterReview/);
    expect(workspace).toMatch(/data-testid="takeoff-approve"/);
    expect(workspace).toMatch(/disabled=\{!canClickApprove/);
    expect(workspace).not.toMatch(/canProduceFinalBoq/);
  });
});

describe('unknown conversion does not re-teach the library', () => {
  it('blocks system confirm of the plan and leaves one conversion exception, not one row per symbol', () => {
    const rows = [ready({ id: 'a' }), ready({ id: 'b' }), ready({ id: 'c' })];
    for (const row of rows) {
      const result = isOccurrenceEligibleForAutoConfirm(row, ctx({ conversionIntegrity: 'unknown', conversionDropCount: 0 }));
      expect(result.eligible).toBe(false);
      expect(result.blockers).toEqual(['conversion_integrity']);
      expect(rowEligibleApartFromConversion(row, ctx({ conversionIntegrity: 'unknown' }))).toBe(true);
    }
    expect(conversionRequiresLibraryReteach()).toBe(false);
    expect(conversionReviewScope('unknown', 0)).toBe('plan_produce_blocked');
    expect(conversionReviewScope('ok', 0)).toBe('none');

    const queue = buildExceptionQueue({
      detections: rows,
      conversionIntegrity: 'unknown',
      conversionDropCount: 0,
      eligibleIds: new Set<string>(),
    });
    expect(queue.filter((item) => item.kind === 'conversion')).toHaveLength(1);
    expect(queue.filter((item) => item.detectionId)).toEqual([]);

    const held = ready({ id: 'held', reasons: ['conversion_integrity_unknown'] });
    const mixed = buildExceptionQueue({
      detections: [ready({ id: 'clean' }), held],
      conversionIntegrity: 'unknown',
      eligibleIds: new Set<string>(),
    });
    expect(mixed.filter((item) => item.detectionId).map((item) => item.detectionId)).toEqual(['held']);

    expect(
      planAutoConfirmEdits({
        detections: rows,
        eligibilityResults: rows.map((row) => ({
          detectionId: row.id,
          context: ctx({ conversionIntegrity: 'unknown', conversionDropCount: 0 }),
        })),
        knowledgeVersion: 'contract:conversion-layer',
      }),
    ).toEqual([]);
  });

  it('still reuses a prior confirm; conversion is not an input to that match', () => {
    const source = workerDet({
      id: 'd1',
      sheetKey: 'p1',
      source: 'dwg',
      signature: 'block:socket',
      geometryHash: HASH,
      native: { x: 10, y: 20 },
    });
    const plan = planConfirmReuse({
      sourceDetections: [source],
      sourceEdits: [{ op: 'confirm', detectionIds: ['d1'] }],
      targetDetections: [source],
      targetEdits: [],
    });
    expect(plan.transferIds).toEqual(['d1']);
    expect(plan.skipped).toEqual([]);
  });
});

describe('auto-confirm gate, sticky unconfirm, full-check mode', () => {
  it('stays off in production and in full-check mode', () => {
    expect(
      isAutoConfirmWriteEnabled({
        env: { NODE_ENV: 'production', TAKEOFF_AUTO_CONFIRM: '1' },
        fullCheckMode: false,
      }),
    ).toBe(false);
    expect(
      isAutoConfirmWriteEnabled({
        env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: '1' },
        fullCheckMode: true,
      }),
    ).toBe(false);
    const input = {
      detections: [ready()],
      eligibilityResults: [{ detectionId: 'd1', context: ctx() }],
      knowledgeVersion: 'contract:conversion-layer',
    };
    expect(applyAutoConfirmPlan({ ...input, env: { NODE_ENV: 'test', TAKEOFF_AUTO_CONFIRM: '1' }, fullCheckMode: true })).toEqual(
      [],
    );
    expect(
      applyAutoConfirmPlan({
        ...input,
        env: { NODE_ENV: 'production', TAKEOFF_AUTO_CONFIRM: '1' },
        fullCheckMode: false,
      }),
    ).toEqual([]);
  });

  it('does not let a system confirm erase a user unconfirm', () => {
    expect(planAutoConfirmEdits({
      detections: [ready({ reasons: ['user_unconfirmed'] })],
      eligibilityResults: [{ detectionId: 'd1', context: ctx() }],
      knowledgeVersion: 'contract:conversion-layer',
    })).toEqual([]);

    const row = applyEdits([workerDet({ id: 'd1', sheetKey: 'p1' })], [
      { op: 'unconfirm', detectionIds: ['d1'] },
      { op: 'confirm', detectionIds: ['d1'], actorType: 'system', knowledgeVersion: 'contract:conversion-layer' },
    ]).find((item) => item.id === 'd1');
    expect(row?.status).toBe('suggested');
    expect(row?.reasons).toContain('user_unconfirmed');
  });
});
