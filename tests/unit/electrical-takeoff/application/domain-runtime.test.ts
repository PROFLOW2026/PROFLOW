import { describe, expect, it } from 'vitest';
import { applyEditsWithOrphans } from '@/modules/electrical-takeoff/application/domain-runtime';
import type { TakeoffEdit, WorkerDetection } from '@/modules/electrical-takeoff/domain/contracts';

const HASH = 'geomhash-socket-a';

function det(id: string, extra: Partial<WorkerDetection> = {}): WorkerDetection {
  return {
    id,
    sheetKey: 'p1',
    fileId: 'f1',
    source: 'dwg',
    x: 100,
    y: 200,
    w: 10,
    h: 10,
    signature: 'block:socket',
    signatureKind: 'dwg-block',
    rawClass: 'SOCKET',
    typeKey: 'power.socket.single',
    classifiedBy: 'library',
    confidence: 'high',
    reasons: [],
    geometryHash: HASH,
    native: { x: 10, y: 20 },
    ...extra,
  };
}

describe('applyEditsWithOrphans', () => {
  it('applies same-job edits without strict remap when hashes are missing', () => {
    const base = [det('a#1', { geometryHash: undefined })];
    const edits: TakeoffEdit[] = [{ op: 'confirm', detectionIds: ['a#1'] }];
    const result = applyEditsWithOrphans(base, edits);
    expect(result.orphanEdits).toEqual([]);
    expect(result.detections[0]?.status).toBe('confirmed');
  });

  it('reports dangling same-job ids as visible orphans without dropping other applies', () => {
    const base = [det('a#1')];
    const edits: TakeoffEdit[] = [
      { op: 'confirm', detectionIds: ['a#1'] },
      { op: 'set_note', detectionId: 'gone', tagText: 'x' },
    ];
    const result = applyEditsWithOrphans(base, edits);
    expect(result.detections[0]?.status).toBe('confirmed');
    expect(result.orphanEdits).toEqual([{ op: 'set_note', detectionId: 'gone', tagText: 'x' }]);
  });

  it('strict-remaps onto a new job and never returns a silent empty orphan list', () => {
    const prior = [det('a#1')];
    const next = [det('b#9')];
    const edits: TakeoffEdit[] = [{ op: 'confirm', detectionIds: ['a#1'] }];
    const result = applyEditsWithOrphans(next, edits, { priorDetections: prior });
    expect(result.detections[0]?.status).toBe('confirmed');
    expect(result.detections[0]?.id).toBe('b#9');
    expect(result.orphanEdits).toEqual([]);
    expect(result.appliedEdits).toEqual([{ op: 'confirm', detectionIds: ['b#9'] }]);
  });

  it('orphans an id-only rematch across jobs', () => {
    const prior = [det('a#1', { geometryHash: undefined })];
    const next = [det('a#1', { geometryHash: undefined })];
    const edits: TakeoffEdit[] = [{ op: 'confirm', detectionIds: ['a#1'] }];
    const result = applyEditsWithOrphans(next, edits, { priorDetections: prior });
    expect(result.orphanEdits).toEqual(edits);
    expect(result.detections[0]?.status).toBe('suggested');
  });
});
