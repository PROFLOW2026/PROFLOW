import { describe, expect, it } from 'vitest';
import { mergeWorkerDetectionCopies, unifyWorkerDetections } from '@/modules/electrical-takeoff/domain/worker-detection-union';
import { workerDet } from './fixtures';

describe('worker detection union', () => {
  it('unions copies of the same fileId+id instead of keeping both', () => {
    const a = workerDet({
      id: 'p1#1',
      sheetKey: 'p1',
      fileId: 'pdf',
      source: 'pdf',
      reasons: ['pdf_only'],
      candidateSheetKeys: ['layout:A'],
    });
    const b = workerDet({
      id: 'p1#1',
      sheetKey: 'p1',
      fileId: 'pdf',
      source: 'pdf',
      twinId: 't1',
      candidateSheetKeys: ['layout:B'],
    });
    const unified = unifyWorkerDetections([a, b]);
    expect(unified).toHaveLength(1);
    expect(unified[0]?.twinId).toBe('t1');
    expect(unified[0]?.candidateSheetKeys).toEqual(['layout:A', 'layout:B']);
  });

  it('keeps distinct files with the same local id', () => {
    const unified = unifyWorkerDetections([
      workerDet({ id: 'p1#1', sheetKey: 'p1', fileId: 'pdf' }),
      workerDet({ id: 'p1#1', sheetKey: 'p1', fileId: 'dwg' }),
    ]);
    expect(unified).toHaveLength(2);
  });

  it('surfaces a type conflict instead of silently picking a side', () => {
    const merged = mergeWorkerDetectionCopies(
      workerDet({ id: 'a', sheetKey: 'p1', fileId: 'f', typeKey: 'light.recessed' }),
      workerDet({ id: 'a', sheetKey: 'p1', fileId: 'f', typeKey: 'power.socket' }),
    );
    expect(merged.reasons).toContain('pdf_dwg_mismatch');
  });
});
