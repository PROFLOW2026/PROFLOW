import { describe, expect, it } from 'vitest';

import { computeBoq } from '@/modules/electrical-takeoff/domain/boq-engine';
import { BOQ_WARNING_SHEET_UNASSIGNED } from '@/modules/electrical-takeoff/domain/boq-warnings';
import { loadDefaultCatalog } from '@/modules/electrical-takeoff/domain/catalog';
import { isDetectionCountable } from '@/modules/electrical-takeoff/domain/counting-policy';
import { applyEdits, deriveNeedsReview } from '@/modules/electrical-takeoff/domain/edits';
import { buildExceptionQueue } from '@/modules/electrical-takeoff/domain/exception-queue';
import { DEFAULT_RULE_SET } from '@/modules/electrical-takeoff/domain/measurement';
import { canApproveManuallyAfterReview } from '@/modules/electrical-takeoff/domain/produce-fail-closed';
import { reviewPlainKey } from '@/modules/electrical-takeoff/domain/review-copy';
import { sheetDto, workerDet } from './fixtures';

const catalog = loadDefaultCatalog();

function boqOf(detections: ReturnType<typeof applyEdits>, linear: Parameters<typeof computeBoq>[0]['linear'] = []) {
  return computeBoq({
    detections,
    sheets: [
      sheetDto({
        sheetKey: 'layout:F0',
        name: 'F0',
        kind: 'dwg_layout',
        floorLabel: 'F0',
        floorHint: 'F0',
      }),
    ],
    areas: [],
    catalog,
    ruleSet: DEFAULT_RULE_SET,
    linear,
    state: 'draft',
  });
}

describe('sheet assignment vs quantity vs floor', () => {
  it('does not hold review after the type is classified', () => {
    expect(
      deriveNeedsReview({
        reasons: ['sheet_unassigned'],
        confidence: 'high',
        typeKey: 'power.socket.single',
        status: 'suggested',
        userChangedType: false,
        classifiedBy: 'legend_text',
      }),
    ).toBe(false);
  });

  it('still holds unclassified shared copies until the existing type review', () => {
    expect(
      deriveNeedsReview({
        reasons: ['sheet_unassigned', 'unclassified'],
        confidence: 'none',
        typeKey: null,
        status: 'suggested',
        userChangedType: false,
        classifiedBy: 'none',
      }),
    ).toBe(true);
  });

  it('counts a classified shared copy once in the total BOQ without inventing F0', () => {
    const detections = applyEdits(
      [
        workerDet({
          id: 'shared-1',
          sheetKey: 'layout:F0',
          source: 'dwg',
          typeKey: 'power.socket.single',
          classifiedBy: 'legend_text',
          confidence: 'high',
          reasons: ['sheet_unassigned'],
          candidateSheetKeys: ['layout:M1', 'layout:M2'],
        }),
      ],
      [],
    );
    expect(detections[0]?.needsReview).toBe(false);
    expect(isDetectionCountable(detections[0]!)).toBe(true);
    expect(reviewPlainKey(detections[0]!)).toBe('sheetUnassigned');

    const boq = boqOf(detections);
    expect(boq.counting?.countedTotal).toBe(1);
    expect(boq.needsReviewCount).toBe(0);
    expect(boq.unclassifiedCount).toBe(0);
    expect(boq.lines).toHaveLength(1);
    expect(boq.lines[0]?.quantity).toBe(1);
    expect(boq.lines[0]?.floor).toBeNull();
    expect(boq.warnings).toContain(BOQ_WARNING_SHEET_UNASSIGNED(1));
    expect(canApproveManuallyAfterReview({
      unclassifiedCount: boq.unclassifiedCount,
      needsReviewCount: boq.needsReviewCount,
      planReviewConfirmed: true,
      hasQuantityLine: boq.lines.length > 0,
    })).toBe(true);

    const queue = buildExceptionQueue({ detections, conversionIntegrity: 'ok' });
    expect(queue.some((item) => item.reason === 'sheet_unassigned' && item.detectionId === 'shared-1')).toBe(true);
  });

  it('lets group type-confirm clear the quantity hold without assigning a sheet', () => {
    const after = applyEdits(
      [
        workerDet({
          id: 'g-1',
          sheetKey: 'layout:F0',
          source: 'dwg',
          typeKey: null,
          classifiedBy: 'none',
          confidence: 'none',
          reasons: ['sheet_unassigned', 'unclassified'],
        }),
      ],
      [
        { op: 'reclassify', detectionId: 'g-1', typeKey: 'power.socket.single', saveToLibrary: false },
        { op: 'confirm', detectionIds: ['g-1'] },
      ],
    );
    expect(after[0]?.typeKey).toBe('power.socket.single');
    expect(after[0]?.reasons).toEqual(['sheet_unassigned']);
    expect(after[0]?.status).toBe('confirmed');
    expect(after[0]?.needsReview).toBe(false);
    const boq = boqOf(after);
    expect(boq.lines[0]?.floor).toBeNull();
    expect(canApproveManuallyAfterReview({
      unclassifiedCount: boq.unclassifiedCount,
      needsReviewCount: boq.needsReviewCount,
      planReviewConfirmed: true,
      hasQuantityLine: boq.lines.length > 0,
    })).toBe(true);
  });

  it('keeps scaled shared linears as a floor exception without a quantity hold', () => {
    const linear = [
      {
        id: 'lin-shared',
        sheetKey: 'layout:F0',
        fileId: 'f1',
        typeKey: 'conduit.tray',
        points: [
          [0, 0],
          [10, 0],
        ] as [number, number][],
        lengthMeters: 4,
        lengthPreviewPx: 10,
        scaleVerified: true,
        reasons: ['sheet_unassigned' as const],
        candidateSheetKeys: ['layout:M1', 'layout:M2'],
      },
    ];
    const queue = buildExceptionQueue({ detections: [], conversionIntegrity: 'ok', linear });
    expect(queue.some((item) => item.kind === 'linear_unscaled')).toBe(false);
    expect(queue.some((item) => item.linearId === 'lin-shared' && item.reason === 'sheet_unassigned')).toBe(true);

    const boq = boqOf([], linear);
    expect(boq.lines).toHaveLength(1);
    expect(boq.lines[0]?.quantity).toBe(4);
    expect(boq.lines[0]?.floor).toBeNull();
  });
});
