import { describe, expect, it } from 'vitest';
import { composeUnifiedBoq, type UnifiedPlanInput } from '@/modules/electrical-takeoff/domain/unified-boq';
import { compareRevisionMarks, type RevisionMark } from '@/modules/electrical-takeoff/domain/revision-instances';
import { symbolLibraryForWorker } from '@/modules/electrical-takeoff/application/symbol-library-request';
import {
  DISCIPLINE_PROFILES,
  libraryTypeForDiscipline,
  resolveDiscipline,
  workerAllowsDiscipline,
} from '@/modules/electrical-takeoff/domain/discipline-profile';

function plan(patch: Partial<UnifiedPlanInput> & Pick<UnifiedPlanInput, 'analysisId' | 'fileName'>): UnifiedPlanInput {
  return {
    fileSha: null,
    fileKind: 'dwg',
    plannerKey: 'office',
    officeName: null,
    status: 'approved',
    approved: true,
    counted: 1,
    needsReview: 0,
    updatedAtIso: '2026-12-15T00:00:00.000Z',
    nested: false,
    included: true,
    building: '',
    floor: '1',
    area: '',
    repeat: 1,
    repeatFloors: [],
    lines: [{
      typeKey: 'power.socket.single',
      label: 'שקע',
      unit: 'יח׳',
      category: 'power',
      lineKind: 'device_count',
      quantity: 2,
      excluded: false,
      verified: true,
      detectionIds: ['d1'],
    }],
    ...patch,
  };
}

const mark = (id: string): RevisionMark => ({
  id,
  x: 10,
  y: 10,
  w: 8,
  h: 8,
  typeKey: 'power.socket.single',
  blockName: 'SOCKET',
  geometryHash: 'geom',
  sourceHandle: 'H',
  layer: 'ELEC',
  angleDeg: 0,
  legendKey: '',
  signature: 'block:SOCKET',
  sheetKey: 'model',
  label: 'שקע',
});

describe('discipline profiles', () => {
  it('treats a missing discipline as electrical and refuses every other value', () => {
    const missing = resolveDiscipline(undefined);
    expect(missing.ok && missing.discipline).toBe('electrical');
    expect(resolveDiscipline(null)).toMatchObject({ ok: true, discipline: 'electrical' });
    expect(resolveDiscipline('communications')).toMatchObject({ ok: true, discipline: 'communications' });
    expect(resolveDiscipline('security_elv')).toMatchObject({ ok: true, discipline: 'security_elv' });
    expect(resolveDiscipline('fire_detection')).toMatchObject({ ok: true, discipline: 'fire_detection' });
    expect(resolveDiscipline('plumbing')).toMatchObject({ ok: true, discipline: 'plumbing' });
    expect(resolveDiscipline('fire_suppression')).toMatchObject({ ok: true, discipline: 'fire_suppression' });
    expect(resolveDiscipline('hvac')).toMatchObject({ ok: true, discipline: 'hvac' });
    expect(resolveDiscipline('architecture')).toMatchObject({ ok: false, code: 'discipline_unknown' });
    expect(DISCIPLINE_PROFILES.electrical.identityAttrs).toEqual([]);
    expect(DISCIPLINE_PROFILES.electrical.assembliesEnabled).toBe(false);
    expect(DISCIPLINE_PROFILES.communications.layerPolicy).toBe('open');
    expect(DISCIPLINE_PROFILES.communications.availability).toBe('enabled');
    expect(DISCIPLINE_PROFILES.plumbing.availability).toBe('enabled');
    expect(DISCIPLINE_PROFILES.plumbing.identityAttrs).toEqual(['diameter']);
    expect(DISCIPLINE_PROFILES.electrical.identityAttrs).toEqual([]);
  });

  it('does not post a non-electrical job to a worker that would run electrical rules', () => {
    expect(workerAllowsDiscipline({ requested: undefined, capabilities: null })).toMatchObject({ ok: true, discipline: 'electrical' });
    expect(workerAllowsDiscipline({ requested: 'communications', capabilities: [] })).toMatchObject({ ok: false, code: 'worker_discipline_unsupported' });
    expect(workerAllowsDiscipline({ requested: 'communications', capabilities: ['discipline:communications'] })).toMatchObject({ ok: true, discipline: 'communications' });
    expect(workerAllowsDiscipline({ requested: 'plumbing', capabilities: [] })).toMatchObject({ ok: false, code: 'worker_discipline_unsupported' });
    expect(workerAllowsDiscipline({ requested: 'plumbing', capabilities: ['discipline:plumbing'] })).toMatchObject({ ok: true, discipline: 'plumbing' });
  });

  it('does not send an electrical library type to a communications job', () => {
    const row = {
      id: 'lib-1',
      plannerKey: 'office',
      signatureKind: 'dwg-block',
      signature: 'block:DATA1',
      template: null,
      typeKey: 'power.socket.single',
      createdAt: new Date('2026-12-15T00:00:00.000Z'),
      verificationStatus: 'verified',
      geometryHash: 'abcdef12',
    };
    expect(symbolLibraryForWorker([row]).map((entry) => entry.typeKey)).toEqual(['power.socket.single']);
    expect(symbolLibraryForWorker([row], new Set(), 'communications')).toEqual([]);
    expect(symbolLibraryForWorker([row], new Set(), 'communications', new Map([
      ['lib-1', [{ discipline: 'communications', typeKey: 'comm.data' }]],
    ])).map((entry) => entry.typeKey)).toEqual(['comm.data']);
  });

  it('keeps an electrical library meaning and does not lend it to communications', () => {
    const entry = { typeKey: 'power.socket.single', meanings: [{ discipline: 'communications', typeKey: 'comm.data' }] };
    expect(libraryTypeForDiscipline(entry, 'electrical')).toBe('power.socket.single');
    expect(libraryTypeForDiscipline({ typeKey: 'power.socket.single' }, 'communications')).toBeNull();
    expect(libraryTypeForDiscipline(entry, 'communications')).toBe('comm.data');
  });

  it('does not merge the same type key across two disciplines in a unified takeoff', () => {
    const result = composeUnifiedBoq([
      plan({ analysisId: 'a', fileName: 'elec.dwg', discipline: 'electrical' }),
      plan({ analysisId: 'b', fileName: 'comm.dwg', discipline: 'communications', lines: [{
        typeKey: 'power.socket.single',
        label: 'נקודת תקשורת',
        unit: 'יח׳',
        category: 'power',
        lineKind: 'device_count',
        quantity: 3,
        excluded: false,
        verified: true,
        detectionIds: ['c1'],
      }] }),
    ]);
    const rows = result.boq.lines.filter((line) => line.typeKey === 'power.socket.single');
    expect(rows).toHaveLength(2);
    expect(rows.map((line) => line.quantity).sort()).toEqual([2, 3]);
    expect(result.plans.map((row) => row.trade)).toEqual(['חשמל', 'תקשורת ומתח נמוך']);
  });

  it('does not treat devices from two disciplines as the same revision pair', () => {
    const result = compareRevisionMarks({
      previous: [mark('a')],
      next: [mark('b')],
      previousDiscipline: 'electrical',
      nextDiscipline: 'communications',
    });
    expect(result.alignment.verified).toBe(false);
    expect(result.pairs.every((pair) => pair.certainty === 'suggested')).toBe(true);
    expect(result.quantities.every((row) => row.added === 0 && row.removed === 0)).toBe(true);
  });
});
