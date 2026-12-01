import { describe, expect, it } from 'vitest';

import { computeBoq } from '@/modules/electrical-takeoff/domain/boq-engine';
import { loadDefaultCatalog } from '@/modules/electrical-takeoff/domain/catalog';
import { canApproveManuallyAfterReview, canProduceFinalBoq } from '@/modules/electrical-takeoff/domain/produce-fail-closed';
import { evaluateCompletenessLayers } from '@/modules/electrical-takeoff/domain/completeness-layers';
import type { AnalysisView, EffectiveDetection } from '@/modules/electrical-takeoff/domain/contracts';
import { applyEdits, deriveNeedsReview, detectionsBlockingApproveWithoutQueue } from '@/modules/electrical-takeoff/domain/edits';
import { buildExceptionQueue } from '@/modules/electrical-takeoff/domain/exception-queue';
import { isEligibleLibrarySuggested } from '@/modules/electrical-takeoff/domain/library-queue-eligibility';
import { DEFAULT_RULE_SET } from '@/modules/electrical-takeoff/domain/measurement';
import { deriveExceptionQueueFallback } from '@/modules/electrical-takeoff/ui/exception-queue-fallback';
import { effFromWorker, workerDet } from './fixtures';

const catalog = loadDefaultCatalog();

const GEOM = 'block:*geom:aaaaaaaaaaaaaaaa';

function libraryWorker(id: string, reasons: EffectiveDetection['reasons'] = []) {
  return workerDet({
    id,
    sheetKey: 'p1',
    source: 'dwg',
    typeKey: 'power.socket.single',
    classifiedBy: 'library',
    geometryHash: GEOM,
    confidence: 'high',
    reasons,
  });
}

function boqInput(detections: EffectiveDetection[], workerDetections: ReturnType<typeof workerDet>[] = []) {
  return computeBoq({
    detections,
    workerDetections,
    sheets: [],
    areas: [],
    catalog,
    ruleSet: DEFAULT_RULE_SET,
    linear: [],
    state: 'draft',
  });
}

function minimalView(detections: EffectiveDetection[], conversionIntegrity: 'ok' | 'lossy' | 'unknown' = 'ok'): AnalysisView {
  return {
    detections,
    sheets: [],
    boq: boqInput(detections),
    completeness: { conversionIntegrity },
  } as unknown as AnalysisView;
}

describe('approve vs exception queue alignment', () => {
  it('clean library+hash+type_ambiguous does not block Approve after plan review', () => {
    const worker = libraryWorker('clean-1', ['type_ambiguous']);
    const [row] = applyEdits([worker], []);
    expect(row?.needsReview).toBe(false);
    expect(isEligibleLibrarySuggested(row!)).toBe(true);

    const boq = boqInput([row!], [worker]);

    const queue = buildExceptionQueue({ detections: [row!], conversionIntegrity: 'ok' });
    expect(queue.some((item) => item.detectionId === row!.id)).toBe(false);
    expect(detectionsBlockingApproveWithoutQueue([row!], queue)).toEqual([]);

    expect(
      canApproveManuallyAfterReview({
        unclassifiedCount: boq.unclassifiedCount,
        needsReviewCount: boq.needsReviewCount,
        planReviewConfirmed: true,
        hasQuantityLine: boq.lines.some((l) => l.quantity > 0),
      }),
    ).toBe(true);
  });

  it('duplicate library row stays in queue and blocks Approve', () => {
    const worker = workerDet({
      id: 'dup-1',
      sheetKey: 'p1',
      typeKey: 'power.socket.single',
      classifiedBy: 'library',
      geometryHash: GEOM,
      reasons: ['possible_duplicate'],
    });
    const [row] = applyEdits([worker], []);
    expect(row?.needsReview).toBe(true);
    expect(isEligibleLibrarySuggested(row!)).toBe(false);

    const queue = buildExceptionQueue({ detections: [row!], conversionIntegrity: 'ok' });
    const fallback = deriveExceptionQueueFallback(minimalView([row!]));
    expect(queue.some((item) => item.detectionId === 'dup-1' && item.kind === 'hard_hold')).toBe(true);
    expect(fallback.some((item) => item.detectionId === 'dup-1')).toBe(true);

    const boq = boqInput([row!], [worker]);
    expect(boq.needsReviewCount).toBe(1);
    expect(
      canApproveManuallyAfterReview({
        unclassifiedCount: boq.unclassifiedCount,
        needsReviewCount: boq.needsReviewCount,
        planReviewConfirmed: true,
        hasQuantityLine: true,
      }),
    ).toBe(false);
    expect(detectionsBlockingApproveWithoutQueue([row!], queue)).toEqual([]);
  });

  it('unclassified stays in queue and blocks Approve', () => {
    const worker = workerDet({
      id: 'u-1',
      sheetKey: 'p1',
      typeKey: null,
      confidence: 'none',
      reasons: ['unclassified'],
    });
    const [row] = applyEdits([worker], []);
    const queue = buildExceptionQueue({ detections: [row!], conversionIntegrity: 'ok' });
    expect(queue.some((item) => item.detectionId === 'u-1' && item.kind === 'unclassified')).toBe(true);
    expect(row?.needsReview).toBe(true);

    const boq = boqInput([row!], [worker]);
    expect(boq.unclassifiedCount).toBe(1);
    expect(
      canApproveManuallyAfterReview({
        unclassifiedCount: boq.unclassifiedCount,
        needsReviewCount: boq.needsReviewCount,
        planReviewConfirmed: true,
        hasQuantityLine: true,
      }),
    ).toBe(false);
  });

  it('conversion lossy does not by itself block Approve', () => {
    const completeness = evaluateCompletenessLayers({
      conversionIntegrity: 'lossy',
      conversionDropCount: null,
      sourcesScanned: ['model'],
      sheets: [{ analyzed: 'full', xrefsMissing: [], included: true }],
      detections: [],
      linearIngestEnabled: true,
      templateRequiresLengths: false,
      autoConfirmEnabled: false,
      verifiedLibraryPresent: true,
    });
    expect(canProduceFinalBoq(completeness)).toBe(false);
    expect(
      canApproveManuallyAfterReview({
        unclassifiedCount: 0,
        needsReviewCount: 0,
        planReviewConfirmed: true,
        hasQuantityLine: true,
      }),
    ).toBe(true);

    const worker = libraryWorker('lossy-lib');
    const [row] = applyEdits([worker], []);
    const queue = buildExceptionQueue({ detections: [row!], conversionIntegrity: 'lossy' });
    expect(queue.filter((item) => item.kind === 'conversion')).toHaveLength(1);
    expect(queue.filter((item) => item.detectionId === row!.id)).toHaveLength(0);
    expect(row?.needsReview).toBe(false);
  });

  it('deriveNeedsReview silences type_ambiguous only with library geometry hash', () => {
    expect(
      deriveNeedsReview({
        reasons: ['type_ambiguous'],
        confidence: 'high',
        typeKey: 'power.socket.single',
        status: 'suggested',
        userChangedType: false,
        classifiedBy: 'library',
        geometryHash: GEOM,
      }),
    ).toBe(false);
    expect(
      deriveNeedsReview({
        reasons: ['type_ambiguous'],
        confidence: 'high',
        typeKey: 'power.socket.single',
        status: 'suggested',
        userChangedType: false,
        classifiedBy: 'library',
      }),
    ).toBe(true);
  });

  it('flags silent approve blocks when needsReview rows are missing from fallback queue', () => {
    const dup = effFromWorker(
      workerDet({
        id: 'silent-gap',
        sheetKey: 'p1',
        typeKey: null,
        reasons: ['possible_duplicate', 'unclassified'],
        classifiedBy: 'none',
      }),
      { needsReview: true, status: 'suggested' },
    );
    const fallback = deriveExceptionQueueFallback(minimalView([dup]));
    const silent = detectionsBlockingApproveWithoutQueue([dup], fallback);
    expect(silent).toHaveLength(0);
    expect(fallback.some((item) => item.detectionId === 'silent-gap')).toBe(true);
  });
});