import { describe, expect, it } from 'vitest';

import { isDetectionCountable } from '@/modules/electrical-takeoff/domain/counting-policy';
import { buildExceptionQueue } from '@/modules/electrical-takeoff/domain/exception-queue';
import type { EffectiveDetection } from '@/modules/electrical-takeoff/domain/contracts';
import { effFromWorker, workerDet } from './fixtures';

function mark(id: string, extra?: Partial<EffectiveDetection>): EffectiveDetection {
  return effFromWorker(workerDet({ id, sheetKey: 'p1', source: 'dwg', typeKey: 'power.socket.single' }), {
    typeKey: 'power.socket.single',
    classifiedBy: 'library',
    confidence: 'none',
    status: 'suggested',
    geometryHash: 'block:*geom:aaaaaaaaaaaaaaaa',
    installStatus: 'new',
    reasons: ['type_ambiguous'],
    ...extra,
  });
}

describe('exception queue', () => {
  it('keeps an eligible library match out and an unclassified mark in', () => {
    const eligible = mark('lib-1');
    const unclassified = mark('u-1', {
      typeKey: null,
      classifiedBy: 'none',
      reasons: ['unclassified'],
      geometryHash: undefined,
    });
    const queue = buildExceptionQueue({
      detections: [eligible, unclassified],
      eligibleIds: new Set([eligible.id]),
      conversionIntegrity: 'ok',
      linear: [],
    });
    expect(queue.some((item) => item.detectionId === eligible.id)).toBe(false);
    expect(queue.some((item) => item.kind === 'orphan_edit')).toBe(false);
    const row = queue.find((item) => item.detectionId === unclassified.id);
    expect(row?.kind).toBe('unclassified');
  });

  it('keeps a same-floor mark in the queue without dropping it from quantities', () => {
    const detection = mark('floor-1', { reasons: ['same_floor_multi_sheet'] });
    expect(isDetectionCountable(detection)).toBe(true);
    const queue = buildExceptionQueue({
      detections: [detection],
      eligibleIds: new Set([detection.id]),
      conversionIntegrity: 'ok',
    });
    expect(queue.some((item) => item.reason === 'same_floor_multi_sheet')).toBe(true);
  });

  it('reports conversion that is not ok and linear runs without a scale', () => {
    const queue = buildExceptionQueue({
      detections: [],
      conversionIntegrity: 'unknown',
      linear: [
        {
          id: 'lin-1',
          sheetKey: 'p1',
          fileId: 'f1',
          typeKey: 'conduit.tray',
          points: [
            [0, 0],
            [10, 0],
          ],
          lengthMeters: null,
          lengthPreviewPx: 10,
          scaleVerified: false,
        },
        {
          id: 'lin-2',
          sheetKey: 'p1',
          fileId: 'f1',
          typeKey: 'conduit.tray',
          points: [
            [0, 0],
            [10, 0],
          ],
          lengthMeters: 4,
          lengthPreviewPx: 10,
          scaleVerified: true,
        },
      ],
    });
    expect(queue.some((item) => item.kind === 'conversion')).toBe(true);
    expect(queue.filter((item) => item.kind === 'linear_unscaled').map((item) => item.linearId)).toEqual(['lin-1']);
  });
});
