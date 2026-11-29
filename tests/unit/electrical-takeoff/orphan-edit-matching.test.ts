import { describe, expect, it } from 'vitest';
import {
  matchDetectionForEdit,
  remapEditsToNewDetections,
  STRICT_NATIVE_EPSILON,
  strictRemapEditsToNewDetections,
} from '@/modules/electrical-takeoff/application/orphan-edit-matching';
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

describe('strictRemapEditsToNewDetections', () => {
  it('orphans an id-only match', () => {
    const prior = [det('a#1', { geometryHash: undefined })];
    const next = [det('a#1', { geometryHash: undefined })];
    const edits: TakeoffEdit[] = [{ op: 'confirm', detectionIds: ['a#1'] }];
    const { remapped, orphans } = strictRemapEditsToNewDetections(edits, prior, next);
    expect(remapped).toEqual([]);
    expect(orphans).toEqual(edits);
    expect(matchDetectionForEdit({ op: 'reclassify', detectionId: 'a#1', typeKey: null, saveToLibrary: false }, prior, next)).toEqual({
      matchedId: null,
      orphan: true,
    });
  });

  it('orphans when geometryHash is missing on either side, including a nearby preview', () => {
    const prior = [det('a#1')];
    const next = [det('a#9', { geometryHash: undefined, x: 110, y: 205 })];
    const edit: TakeoffEdit = { op: 'reclassify', detectionId: 'a#1', typeKey: 'power.socket', saveToLibrary: false };
    const missingOnNext = strictRemapEditsToNewDetections([edit], prior, next);
    expect(missingOnNext.remapped).toEqual([]);
    expect(missingOnNext.orphans).toEqual([edit]);

    const missingOnPrior = strictRemapEditsToNewDetections(
      [edit],
      [det('a#1', { geometryHash: undefined })],
      [det('a#9')],
    );
    expect(missingOnPrior.orphans).toEqual([edit]);
    expect(missingOnPrior.remapped).toEqual([]);
  });

  it('remaps a unique hash, signature, sheet and native onto the new id', () => {
    const prior = [det('a#1', { x: 100, y: 200 })];
    const next = [det('a#9', { x: 880, y: 640 })];
    const { remapped, orphans } = strictRemapEditsToNewDetections(
      [{ op: 'confirm', detectionIds: ['a#1'] }],
      prior,
      next,
    );
    expect(orphans).toEqual([]);
    expect(remapped).toEqual([{ op: 'confirm', detectionIds: ['a#9'] }]);
  });

  it('orphans when two candidates share the hash', () => {
    const prior = [det('a#1')];
    const next = [det('b#1'), det('b#2', { id: 'b#2' })];
    const edits: TakeoffEdit[] = [{ op: 'confirm', detectionIds: ['a#1'] }];
    const { remapped, orphans } = strictRemapEditsToNewDetections(edits, prior, next);
    expect(remapped).toEqual([]);
    expect(orphans).toEqual(edits);
  });

  it('orphans when typeKey changed', () => {
    const prior = [det('a#1')];
    const next = [det('a#9', { typeKey: 'lighting.spot' })];
    const edit: TakeoffEdit = { op: 'set_boq_excluded', detectionId: 'a#1', excluded: true };
    const { remapped, orphans } = strictRemapEditsToNewDetections([edit], prior, next);
    expect(remapped).toEqual([]);
    expect(orphans).toEqual([edit]);
  });

  it('keeps an unconfirm visible when it cannot match and remaps it when it can', () => {
    const lost: TakeoffEdit = { op: 'unconfirm', detectionIds: ['a#1'] };
    const lostResult = strictRemapEditsToNewDetections([lost], [det('a#1', { geometryHash: undefined })], [det('a#9')]);
    expect(lostResult.remapped).toEqual([]);
    expect(lostResult.orphans).toEqual([lost]);

    const kept = strictRemapEditsToNewDetections([lost], [det('a#1')], [det('a#9')]);
    expect(kept.orphans).toEqual([]);
    expect(kept.remapped).toEqual([{ op: 'unconfirm', detectionIds: ['a#9'] }]);
  });

  it('does not return empty orphans when a prior confirm cannot match', () => {
    const edits: TakeoffEdit[] = [{ op: 'confirm', detectionIds: ['a#1'] }];
    const { remapped, orphans } = strictRemapEditsToNewDetections(edits, [det('a#1')], [det('b#1', { x: 500, y: 500, native: { x: 900, y: 900 } })]);
    expect(orphans.length).toBeGreaterThan(0);
    expect(orphans).toEqual(edits);
    expect(remapped.some((edit) => edit.op === 'confirm')).toBe(false);
    expect(remapEditsToNewDetections(edits, [det('a#1')], [])).toEqual({ remapped: [], orphans: edits });
  });

  it('orphans a UCS shift instead of sliding every point by the same delta', () => {
    const delta = 2500;
    const prior = [det('a#1', { native: { x: 10, y: 20 } }), det('a#2', { native: { x: 80, y: 40 }, x: 400 })];
    const next = [
      det('b#1', { native: { x: 10 + delta, y: 20 + delta }, x: 100 + delta, y: 200 + delta }),
      det('b#2', { native: { x: 80 + delta, y: 40 + delta }, x: 400 + delta, y: 200 + delta }),
    ];
    const edits: TakeoffEdit[] = [{ op: 'confirm', detectionIds: ['a#1', 'a#2'] }];
    const { remapped, orphans } = strictRemapEditsToNewDetections(edits, prior, next);
    expect(remapped).toEqual([]);
    expect(orphans).toEqual(edits);

    const uniqueShift = strictRemapEditsToNewDetections(
      [{ op: 'confirm', detectionIds: ['a#1'] }],
      [det('a#1')],
      [det('b#1', { native: { x: 10 + delta, y: 20 + delta } })],
    );
    expect(uniqueShift.remapped).toEqual([]);
    expect(uniqueShift.orphans).toEqual([{ op: 'confirm', detectionIds: ['a#1'] }]);
  });

  it('keeps add on tempId and splits a confirm so unmatched ids are not hidden', () => {
    const add: TakeoffEdit = { op: 'add', tempId: 'tmp-1', sheetKey: 'p1', x: 1, y: 2, typeKey: null };
    const confirm: TakeoffEdit = { op: 'confirm', detectionIds: ['a#1', 'gone'] };
    const { remapped, orphans } = strictRemapEditsToNewDetections(
      [add, confirm],
      [det('a#1'), det('gone', { geometryHash: undefined, native: { x: 1, y: 1 } })],
      [det('a#9')],
    );
    expect(remapped).toEqual([add, { op: 'confirm', detectionIds: ['a#9'] }]);
    expect(orphans).toEqual([{ op: 'confirm', detectionIds: ['gone'] }]);
    expect(JSON.stringify(remapped)).not.toContain('gone');
  });

  it('uses a tiny native epsilon only when one candidate remains', () => {
    const prior = [det('a#1')];
    const nudged = det('a#9', { native: { x: 10 + STRICT_NATIVE_EPSILON / 2, y: 20 } });
    const unique = strictRemapEditsToNewDetections([{ op: 'move', detectionId: 'a#1', x: 3, y: 4 }], prior, [nudged]);
    expect(unique.orphans).toEqual([]);
    expect(unique.remapped).toEqual([{ op: 'move', detectionId: 'a#9', x: 3, y: 4 }]);

    const ambiguous = strictRemapEditsToNewDetections(
      [{ op: 'confirm', detectionIds: ['a#1'] }],
      prior,
      [nudged, det('a#8', { native: { x: 10 + STRICT_NATIVE_EPSILON / 3, y: 20 } })],
    );
    expect(ambiguous.remapped).toEqual([]);
    expect(ambiguous.orphans).toHaveLength(1);
  });

  it('passes linear edits through unless a linear id set says the run is gone', () => {
    const drop: TakeoffEdit = { op: 'set_linear_excluded', linearId: 'lin-1', excluded: true };
    const length: TakeoffEdit = { op: 'set_linear_length', linearId: 'lin-1', lengthMeters: 4 };
    const confirm: TakeoffEdit = { op: 'confirm_linear', linearIds: ['lin-1', 'lin-missing'] };
    const passed = strictRemapEditsToNewDetections([drop, length, confirm], [], []);
    expect(passed.orphans).toEqual([]);
    expect(passed.remapped).toEqual([drop, length, confirm]);

    const checked = strictRemapEditsToNewDetections([drop, confirm], [], [], ['lin-1']);
    expect(checked.remapped).toEqual([drop, { op: 'confirm_linear', linearIds: ['lin-1'] }]);
    expect(checked.orphans).toEqual([{ op: 'confirm_linear', linearIds: ['lin-missing'] }]);
  });
});
