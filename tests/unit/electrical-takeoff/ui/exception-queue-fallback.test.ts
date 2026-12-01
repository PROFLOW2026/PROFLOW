import { describe, expect, it } from 'vitest';
import { buildDemoAnalysisView, buildDemoDetections } from '@/modules/electrical-takeoff/ui/fixtures/demo-fixture';
import {
  buildExceptionAwareReviewGroups,
  deriveExceptionQueueFallback,
  filterExceptionQueue,
  isEligibleLibrarySuggested,
  resolveExceptionQueue,
} from '@/modules/electrical-takeoff/ui/exception-queue-fallback';
import type { EffectiveDetection } from '@/modules/electrical-takeoff/domain/contracts';

function libraryEligible(overrides: Partial<EffectiveDetection> = {}): EffectiveDetection {
  return {
    id: 'lib-1',
    sheetKey: 's1',
    x: 10,
    y: 20,
    w: 8,
    h: 8,
    typeKey: 'downlight',
    origin: 'auto',
    status: 'suggested',
    confidence: 'high',
    reasons: [],
    rawClass: 'BLK',
    tagText: null,
    source: 'dwg',
    areaId: null,
    needsReview: false,
    classifiedBy: 'library',
    geometryHash: 'abcdefgh1234',
    ...overrides,
  };
}

describe('exception-queue-fallback', () => {
  it('excludes eligible library suggested marks from derived queue', () => {
    const view = buildDemoAnalysisView([
      libraryEligible(),
      { ...libraryEligible(), id: 'lib-2', needsReview: true },
      { ...libraryEligible(), id: 'lib-hold', reasons: ['possible_duplicate'] },
    ]);
    const derived = deriveExceptionQueueFallback(view);
    expect(derived.some((item) => item.detectionId === 'lib-1')).toBe(false);
    expect(derived.some((item) => item.detectionId === 'lib-2')).toBe(false);
    expect(derived.some((item) => item.detectionId === 'lib-hold')).toBe(true);
    expect(isEligibleLibrarySuggested(libraryEligible())).toBe(true);
    expect(isEligibleLibrarySuggested({ ...libraryEligible(), needsReview: true })).toBe(true);
  });

  it('prefers server exceptionQueue when present', () => {
    const view = buildDemoAnalysisView(buildDemoDetections(2));
    const server = [{ id: 'x1', kind: 'hard_hold' as const, message: 'test' }];
    const merged = { ...view, exceptionQueue: server };
    expect(resolveExceptionQueue(merged)).toEqual(server);
  });

  it('filters queue by kind and builds review groups only for queued detections', () => {
    const view = buildDemoAnalysisView(buildDemoDetections(4));
    const queue = deriveExceptionQueueFallback(view);
    const filtered = filterExceptionQueue(queue, view.detections, {
      typeKey: '',
      status: '',
      sheetKey: '',
      kind: 'unclassified',
      boqQuery: '',
    });
    expect(filtered.every((item) => item.kind === 'unclassified')).toBe(true);
    const groups = buildExceptionAwareReviewGroups(view);
    const allowed = new Set(queue.map((item) => item.detectionId).filter(Boolean));
    for (const group of groups) {
      expect(group.detectionIds.every((id) => allowed.has(id))).toBe(true);
    }
  });
});