import { describe, expect, it } from 'vitest';

import {
  isApprovedQuantityAllowed,
  isBoqLineCountable,
  isDetectionCountable,
  summarizeExclusions,
} from '@/modules/electrical-takeoff/domain/counting-policy';
import { effFromWorker, workerDet } from './fixtures';

describe('counting-policy', () => {
  it('excludes pdf_only until confirmed', () => {
    const d = effFromWorker(workerDet({ id: 'p', sheetKey: 'p1', source: 'pdf' }), {
      reasons: ['pdf_only'],
      status: 'suggested',
    });
    expect(isDetectionCountable(d)).toBe(false);
    const confirmed = { ...d, status: 'confirmed' as const };
    expect(isDetectionCountable(confirmed)).toBe(true);
  });

  it('counts dwg_only and excludes legend_zone', () => {
    const dwgOnly = effFromWorker(workerDet({ id: 'd', sheetKey: 'p1', source: 'dwg' }), { reasons: ['dwg_only'] });
    expect(isDetectionCountable(dwgOnly)).toBe(true);
    const leg = effFromWorker(workerDet({ id: 'z', sheetKey: 'p1' }), { reasons: ['legend_zone'] });
    expect(isDetectionCountable(leg)).toBe(false);
  });

  it('does not count an enlarged detail or an overview viewport', () => {
    const detail = effFromWorker(workerDet({ id: 'detail', sheetKey: 'p1' }), {
      reasons: ['possible_detail_duplicate'],
      status: 'confirmed',
    });
    expect(isDetectionCountable(detail)).toBe(false);
    const overview = effFromWorker(workerDet({ id: 'overview', sheetKey: 'p1' }), {
      reasons: ['overview_viewport'],
    });
    expect(isDetectionCountable(overview)).toBe(false);
    const sameFloor = effFromWorker(workerDet({ id: 'floor', sheetKey: 'p1' }), {
      reasons: ['same_floor_multi_sheet'],
    });
    expect(isDetectionCountable(sameFloor)).toBe(true);
  });

  it('keeps unknown installation status out of an approved BOQ', () => {
    const byReason = effFromWorker(workerDet({ id: 'inst', sheetKey: 'p1' }), {
      reasons: ['install_unknown'],
      installStatus: 'new',
    });
    expect(isApprovedQuantityAllowed(byReason)).toBe(false);
    expect(isBoqLineCountable(byReason, 'approved')).toBe(false);
    expect(isBoqLineCountable(byReason, 'draft')).toBe(true);

    const byStatus = effFromWorker(workerDet({ id: 'inst-2', sheetKey: 'p1' }), {
      installStatus: 'unknown',
    });
    expect(isApprovedQuantityAllowed(byStatus)).toBe(false);
    expect(isBoqLineCountable(byStatus, 'approved')).toBe(false);

    const known = effFromWorker(workerDet({ id: 'inst-3', sheetKey: 'p1' }), { installStatus: 'existing' });
    expect(isApprovedQuantityAllowed(known)).toBe(true);
  });

  it('keeps possible_duplicate and exploded marks countable; 64 vs 61 is legend_zone only', () => {
    const legend = [
      effFromWorker(workerDet({ id: 'lz-1', sheetKey: 'layout:BEZEQ', source: 'dwg' }), { reasons: ['legend_zone'] }),
      effFromWorker(workerDet({ id: 'lz-2', sheetKey: 'layout:BEZEQ', source: 'dwg' }), { reasons: ['legend_zone', 'unclassified'] }),
      effFromWorker(workerDet({ id: 'lz-3', sheetKey: 'layout:BEZEQ', source: 'dwg' }), { reasons: ['legend_zone', 'unclassified'] }),
    ];
    const dups = [
      effFromWorker(workerDet({ id: 'dup-1', sheetKey: 'layout:BEZEQ', source: 'dwg', typeKey: null }), {
        reasons: ['possible_duplicate', 'unclassified'],
      }),
      effFromWorker(workerDet({ id: 'dup-2', sheetKey: 'layout:BEZEQ', source: 'dwg', typeKey: null }), {
        reasons: ['possible_duplicate', 'unclassified'],
      }),
    ];
    const exploded = [
      effFromWorker(workerDet({ id: 'ex-1', sheetKey: 'layout:BEZEQ', source: 'dwg', typeKey: null }), {
        reasons: ['possible_exploded_symbol', 'unclassified'],
      }),
    ];
    const unassigned = [
      effFromWorker(workerDet({ id: 'ua-1', sheetKey: 'layout:BEZEQ', source: 'dwg', typeKey: null }), {
        reasons: ['sheet_unassigned', 'unclassified'],
      }),
    ];
    const ordinary = Array.from({ length: 57 }, (_, i) =>
      effFromWorker(workerDet({ id: `ok-${i}`, sheetKey: 'layout:BEZEQ', source: 'dwg' }), { reasons: ['low_confidence'] }),
    );
    const detections = [...legend, ...dups, ...exploded, ...unassigned, ...ordinary];
    expect(detections).toHaveLength(64);

    const counted = detections.filter((d) => isDetectionCountable(d));
    const exclusions = summarizeExclusions(detections);
    expect(exclusions.legendZone).toBe(3);
    expect(counted).toHaveLength(61);
    expect(dups.every(isDetectionCountable)).toBe(true);
    expect(exploded.every(isDetectionCountable)).toBe(true);
    expect(unassigned.every(isDetectionCountable)).toBe(true);
    expect(counted.length + exclusions.legendZone + exclusions.pdfOnly + exclusions.notCountableOther).toBe(64);
  });
});