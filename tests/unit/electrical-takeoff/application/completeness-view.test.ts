import { describe, expect, it } from 'vitest';
import {
  boqTemplateRequiresLengths,
  conversionIntegrityFromStats,
  eligibilityContextForDetection,
  libraryHashFromRow,
  sourcesScannedFromStats,
} from '@/modules/electrical-takeoff/application/completeness-view';
import type { EffectiveDetection } from '@/modules/electrical-takeoff/domain/contracts';

describe('completeness-view stats', () => {
  it('treats missing conversionIntegrity as unknown, never ok', () => {
    expect(conversionIntegrityFromStats(undefined)).toBe('unknown');
    expect(conversionIntegrityFromStats({})).toBe('unknown');
    expect(conversionIntegrityFromStats({ conversionIntegrity: 'ok' })).toBe('ok');
    expect(conversionIntegrityFromStats({ conversionIntegrity: 'lossy' })).toBe('lossy');
  });

  it('splits sourcesScanned from persisted csv', () => {
    expect(sourcesScannedFromStats({})).toEqual([]);
    expect(sourcesScannedFromStats({ sourcesScanned: 'model,viewports,paper' })).toEqual([
      'model',
      'viewports',
      'paper',
    ]);
  });

  it('requires an explicit metre unit on the office template', () => {
    expect(boqTemplateRequiresLengths(null)).toBe(false);
    expect(
      boqTemplateRequiresLengths({
        chapters: [{ items: [{ unit: "יח'" }] }],
      }),
    ).toBe(false);
    expect(
      boqTemplateRequiresLengths({
        chapters: [{ items: [{ unit: 'מ"א' }] }],
      }),
    ).toBe(true);
  });
});

describe('eligibilityContextForDetection', () => {
  const detection = {
    id: 'd1',
    sheetKey: 'p1',
    x: 0,
    y: 0,
    w: 1,
    h: 1,
    typeKey: 'power.socket.single',
    origin: 'auto',
    status: 'suggested',
    confidence: 'high',
    reasons: [],
    rawClass: 'SOCKET',
    tagText: null,
    source: 'dwg',
    areaId: null,
    needsReview: false,
    signature: 'block:socket',
    classifiedBy: 'library',
    geometryHash: 'abcdefgh1234',
  } as EffectiveDetection;

  it('does not treat unverified or missing library rows as verified', () => {
    const ctx = eligibilityContextForDetection(detection, {
      verifiedRows: [{ verificationStatus: 'proposed', geometryHash: 'abcdefgh1234', signature: 'block:socket' }],
      officeKnown: true,
      conversionIntegrity: 'ok',
    });
    expect(ctx.libraryVerified).toBe(false);
  });

  it('uses a verified geometry hash when present', () => {
    const ctx = eligibilityContextForDetection(detection, {
      verifiedRows: [
        { verificationStatus: 'verified', geometryHash: 'abcdefgh1234', signature: 'block:socket', typeKey: 'power.socket.single' },
      ],
      officeKnown: true,
      conversionIntegrity: 'unknown',
    });
    expect(ctx.libraryVerified).toBe(true);
    expect(ctx.libraryGeometryHash).toBe('abcdefgh1234');
    expect(ctx.conversionIntegrity).toBe('unknown');
  });

  it('reads geometryHash nested in the stored template', () => {
    expect(libraryHashFromRow({ template: { geometryHash: 'nestedhash12' } })).toBe('nestedhash12');
  });
});
