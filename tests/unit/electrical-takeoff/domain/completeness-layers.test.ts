import { describe, expect, it } from 'vitest';

import { evaluateCompletenessLayers } from '@/modules/electrical-takeoff/domain/completeness-layers';
import type { EffectiveDetection } from '@/modules/electrical-takeoff/domain/contracts';
import { canProduceFinalBoq } from '@/modules/electrical-takeoff/domain/produce-fail-closed';
import { effFromWorker, workerDet } from './fixtures';

const sources = ['model', 'viewports', 'paper', 'exploded', 'xref'] as const;

function typed(extra?: Partial<EffectiveDetection>): EffectiveDetection {
  return effFromWorker(workerDet({ id: 'd1', sheetKey: 'p1', source: 'dwg', typeKey: 'power.socket.single' }), {
    typeKey: 'power.socket.single',
    classifiedBy: 'legend_text',
    installStatus: 'new',
    status: 'suggested',
    reasons: [],
    ...extra,
  });
}

const sheets = [{ analyzed: 'full' as const, xrefsMissing: [] }];

describe('completeness layers', () => {
  it('does not treat unknown conversion as a final document', () => {
    const snapshot = evaluateCompletenessLayers({
      conversionIntegrity: 'unknown',
      sourcesScanned: sources,
      sheets,
      detections: [],
      verifiedLibraryPresent: false,
      linearIngestEnabled: true,
      templateRequiresLengths: false,
      autoConfirmEnabled: false,
    });
    expect(snapshot.conversionIntegrity).toBe('unknown');
    expect(snapshot.finalProduce).not.toBe('green');
    expect(snapshot.technical).not.toBe('green');
    expect(canProduceFinalBoq(snapshot)).toBe(false);
  });

  it('blocks auto-confirm when a verified library is present and nothing is eligible', () => {
    const snapshot = evaluateCompletenessLayers({
      conversionIntegrity: 'ok',
      sourcesScanned: sources,
      sheets,
      detections: [typed({ confidence: 'high' })],
      eligibility: new Map([['d1', false]]),
      verifiedLibraryPresent: true,
      nEligible: 0,
      linearIngestEnabled: false,
      templateRequiresLengths: false,
      autoConfirmEnabled: true,
    });
    expect(snapshot.autoConfirmEligible).toBe('blocked');
    expect(snapshot.autoConfirmEligible).not.toBe('green');
  });

  it('is green on every layer only when conversion, scan, classification and eligibility hold', () => {
    const snapshot = evaluateCompletenessLayers({
      conversionIntegrity: 'ok',
      sourcesScanned: sources,
      sheets,
      detections: [typed({ classifiedBy: 'library', confidence: 'none', geometryHash: 'block:*geom:aaaaaaaaaaaaaaaa' })],
      eligibility: new Map([['d1', true]]),
      verifiedLibraryPresent: true,
      nEligible: 1,
      linearIngestEnabled: false,
      templateRequiresLengths: false,
      autoConfirmEnabled: true,
    });
    expect(snapshot.technical).toBe('green');
    expect(snapshot.identification).toBe('green');
    expect(snapshot.classification).toBe('green');
    expect(snapshot.quantities).toBe('green');
    expect(snapshot.autoConfirmEligible).toBe('green');
    expect(snapshot.finalProduce).toBe('green');
    expect(canProduceFinalBoq(snapshot)).toBe(true);

    const lengthsOff = evaluateCompletenessLayers({
      conversionIntegrity: 'ok',
      sourcesScanned: sources,
      sheets,
      detections: [typed()],
      eligibility: new Map([['d1', true]]),
      verifiedLibraryPresent: true,
      nEligible: 1,
      linearIngestEnabled: false,
      templateRequiresLengths: true,
      autoConfirmEnabled: true,
    });
    expect(lengthsOff.finalProduce).not.toBe('green');
    expect(canProduceFinalBoq(lengthsOff)).toBe(false);
  });
});
