import { describe, expect, it } from 'vitest';
import { resolveExternalTakeoffHost } from '@/modules/external-tools/domain/takeoff-host';

describe('resolveExternalTakeoffHost', () => {
  const dwg = { logicalId: 'h1', name: '3643-EL.dwg' };
  const vtk = { logicalId: 'x1', name: 'vtk-100.dwg' };
  const pdf = { logicalId: 'p1', name: 'plan.pdf' };
  const ctb = { logicalId: 'c1', name: 'plot.ctb' };

  it('uses the open viewer host when it is an analysis drawing', () => {
    const resolved = resolveExternalTakeoffHost({
      source: [dwg, vtk, ctb],
      currentHostId: 'h1',
    });
    expect(resolved).toEqual({ kind: 'host', hostId: 'h1' });
  });

  it('does not guess the first drawing in a folder', () => {
    expect(resolveExternalTakeoffHost({ source: [dwg, vtk], currentHostId: null })).toEqual({ kind: 'needs_pick' });
  });

  it('accepts a single analysis file, including PDF or DXF', () => {
    expect(resolveExternalTakeoffHost({ source: [pdf, ctb], currentHostId: null })).toEqual({
      kind: 'host',
      hostId: 'p1',
    });
  });

  it('ignores companions when no drawing exists', () => {
    expect(resolveExternalTakeoffHost({ source: [ctb], currentHostId: null })).toEqual({ kind: 'none' });
  });
});
