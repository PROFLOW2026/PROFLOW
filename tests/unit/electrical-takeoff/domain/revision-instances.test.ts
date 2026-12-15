import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { exportRevisionXlsx } from '@/modules/electrical-takeoff/application/export-xlsx';
import { compareRevisionMarks, type RevisionMark } from '@/modules/electrical-takeoff/domain/revision-instances';

function mark(patch: Partial<RevisionMark> & Pick<RevisionMark, 'id' | 'x' | 'y'>): RevisionMark {
  return {
    w: 10,
    h: 10,
    typeKey: 'power.socket.single',
    blockName: 'SOCKET',
    geometryHash: 'geom-socket',
    sourceHandle: '',
    layer: 'ELEC',
    angleDeg: 0,
    legendKey: 'L1',
    signature: 'block:SOCKET',
    sheetKey: 'model',
    label: 'שקע יחיד',
    ...patch,
  };
}

function kinds(result: ReturnType<typeof compareRevisionMarks>) {
  return result.pairs.map((pair) => pair.kind).sort();
}

function unique(result: ReturnType<typeof compareRevisionMarks>) {
  const prev = result.pairs.map((pair) => pair.previousId).filter(Boolean);
  const next = result.pairs.map((pair) => pair.nextId).filter(Boolean);
  expect(new Set(prev).size).toBe(prev.length);
  expect(new Set(next).size).toBe(next.length);
}

describe('revision instance comparison', () => {
  it('finds no changes when a plan is compared with itself', () => {
    const marks = [mark({ id: 'a', x: 10, y: 10 }), mark({ id: 'b', x: 80, y: 20, typeKey: 'power.socket.double', blockName: 'DBL', geometryHash: 'geom-double', label: 'שקע כפול' })];
    const next = marks.map((item) => ({ ...item, id: `${item.id}-2`, sourceHandle: 'other' }));
    const result = compareRevisionMarks({ previous: marks, next });
    expect(kinds(result)).toEqual(['unchanged', 'unchanged']);
    expect(result.quantities.every((row) => row.net === 0 && row.moved === 0)).toBe(true);
    unique(result);
  });

  it('counts an added and a removed device, and keeps a move out of the net', () => {
    const previous = [mark({ id: 'a', x: 10, y: 10 }), mark({ id: 's', x: 10, y: 200 }),       mark({ id: 'b', x: 80, y: 40 }), mark({ id: 'c', x: 160, y: 40 })];
    const next = [
      mark({ id: 'a2', x: 10, y: 10 }),
      mark({ id: 's2', x: 10, y: 200 }),
      mark({ id: 'b2', x: 100, y: 40 }),
      mark({ id: 'd', x: 240, y: 40 }),
    ];
    const result = compareRevisionMarks({ previous, next });
    const row = result.quantities[0]!;
    expect(row.previous).toBe(4);
    expect(row.next).toBe(4);
    expect(row.added).toBe(1);
    expect(row.removed).toBe(1);
    expect(row.moved).toBe(1);
    expect(row.net).toBe(0);
    unique(result);
  });

  it('separates a type change, a renamed block, a new handle and a geometry change', () => {
    const previous = [
      mark({ id: 'type', x: 10, y: 10 }),
      mark({ id: 'name', x: 80, y: 10 }),
      mark({ id: 'handle', x: 150, y: 10, sourceHandle: 'AA' }),
      mark({ id: 'geom', x: 220, y: 10 }),
    ];
    const next = [
      mark({ id: 'type2', x: 10, y: 10, typeKey: 'power.socket.double', label: 'שקע כפול' }),
      mark({ id: 'name2', x: 80, y: 10, blockName: 'SOCKET-NEW', signature: 'block:SOCKET-NEW' }),
      mark({ id: 'handle2', x: 150, y: 10, sourceHandle: 'BB' }),
      mark({ id: 'geom2', x: 220, y: 10, geometryHash: 'geom-other' }),
    ];
    const result = compareRevisionMarks({ previous, next });
    const byPrev = Object.fromEntries(result.pairs.filter((pair) => pair.previousId).map((pair) => [pair.previousId, pair.kind]));
    expect(byPrev.type).toBe('type_changed');
    expect(byPrev.name).toBe('renamed');
    expect(byPrev.handle).toBe('unchanged');
    expect(byPrev.geom).toBe('geometry_changed');
    expect(result.quantities.find((row) => row.typeKey === 'power.socket.single')?.net).toBe(-1);
    expect(result.quantities.find((row) => row.typeKey === 'power.socket.double')?.net).toBe(1);
    unique(result);
  });

  it('does not merge two nearby identical devices or match geometry across a different meaning', () => {
    const previous = [mark({ id: 'p1', x: 10, y: 10 }), mark({ id: 'p2', x: 28, y: 10 }), mark({ id: 'lamp', x: 400, y: 10, typeKey: 'light.point', blockName: 'LAMP', geometryHash: 'geom-socket', signature: 'block:LAMP', label: 'מאור' })];
    const next = [mark({ id: 'n1', x: 10, y: 10 }), mark({ id: 'n2', x: 28, y: 10 }), mark({ id: 'other', x: 400, y: 80, typeKey: 'light.point', blockName: 'LAMP', geometryHash: 'geom-socket', signature: 'block:LAMP', label: 'מאור' })];
    const result = compareRevisionMarks({ previous, next });
    expect(result.pairs.filter((pair) => pair.kind === 'unchanged')).toHaveLength(2);
    expect(result.pairs.find((pair) => pair.previousId === 'lamp')?.nextId).not.toBe('n1');
    unique(result);
  });

  it('keeps devices unchanged when the whole drawing is shifted, rotated or given a new origin', () => {
    const previous = [mark({ id: 'a', x: 0, y: 0 }), mark({ id: 'b', x: 100, y: 0 }), mark({ id: 'c', x: 0, y: 80 })];
    const shifted = previous.map((item) => mark({ ...item, id: `${item.id}s`, x: item.x + 500, y: item.y - 40 }));
    expect(compareRevisionMarks({ previous, next: shifted }).pairs.every((pair) => pair.kind === 'unchanged')).toBe(true);
    const rotated = previous.map((item) => mark({ ...item, id: `${item.id}r`, x: -item.y, y: item.x }));
    const turned = compareRevisionMarks({ previous, next: rotated });
    expect(turned.alignment.rotation).toBe(90);
    expect(turned.pairs.every((pair) => pair.kind === 'unchanged')).toBe(true);
  });

  it('does not call a move certain when alignment is not verified, and applies a typical-floor multiplier only when asked', () => {
    const previous = [mark({ id: 'a', x: 0, y: 0, geometryHash: '', blockName: '', signature: '', legendKey: '' })];
    const next = [mark({ id: 'b', x: 300, y: 20, geometryHash: '', blockName: '', signature: '', legendKey: '' })];
    const unclear = compareRevisionMarks({ previous, next });
    expect(unclear.alignment.verified).toBe(false);
    expect(unclear.pairs.every((pair) => pair.certainty === 'suggested')).toBe(true);
    const added = compareRevisionMarks({
      previous: [mark({ id: 'a', x: 0, y: 0 }), mark({ id: 'b', x: 100, y: 0 })],
      next: [mark({ id: 'a2', x: 0, y: 0 }), mark({ id: 'b2', x: 100, y: 0 }), mark({ id: 'c2', x: 40, y: 40 })],
      repeat: 8,
      repeatApplies: true,
    });
    expect(added.quantities[0]?.netBeforeRepeat).toBe(1);
    expect(added.quantities[0]?.netAfterRepeat).toBe(8);
    expect(added.quantities[0]?.moved).toBe(0);
  });

  it('writes the change quantities and multipliers into the workbook', async () => {
    const result = compareRevisionMarks({
      previous: [mark({ id: 'a', x: 0, y: 0 })],
      next: [mark({ id: 'a2', x: 0, y: 0 }), mark({ id: 'b2', x: 80, y: 0 })],
      repeat: 8,
      repeatApplies: true,
    });
    const bytes = await exportRevisionXlsx({ result, previousName: 'בסיס', nextName: 'מעודכנת' });
    const workbook = new ExcelJS.Workbook();
    await (workbook.xlsx.load as unknown as (data: Uint8Array) => Promise<unknown>)(new Uint8Array(bytes));
    expect(workbook.getWorksheet('כמויות')).toBeTruthy();
    expect(workbook.getWorksheet('מקורות ומכפילים')).toBeTruthy();
    const qty = workbook.getWorksheet('כמויות');
    const row = qty?.getRow(2);
    expect(Number(row?.getCell(9).value)).toBe(1);
    expect(Number(row?.getCell(11).value)).toBe(8);
  });

  it('keeps the original position when two identical devices are closer than the alignment tolerance', () => {
    const previous = [mark({ id: 'a', x: 0, y: 0 }), mark({ id: 'b', x: 8, y: 0, sourceHandle: 'B' })];
    const next = previous.map((item) => ({ ...item, id: `${item.id}n` }));
    const result = compareRevisionMarks({ previous, next });
    expect(result.alignment.dx).toBe(0);
    expect(result.pairs.every((pair) => pair.kind === 'unchanged')).toBe(true);
    unique(result);
  });

  it('keeps a cluster of identical devices unchanged on a large sheet', () => {
    const previous = [
      mark({ id: 'far', x: 0, y: 0 }),
      mark({ id: 'far2', x: 4000, y: 0, sourceHandle: 'H2' }),
      ...[0, 1, 2, 3].map((index) => mark({ id: `c${index}`, x: 2000 + index * 30, y: 2000, sourceHandle: '' })),
    ];
    const next = previous.map((item) => ({ ...item, id: `${item.id}-n` }));
    const result = compareRevisionMarks({ previous, next });
    expect(result.quantities.every((row) => row.added === 0 && row.removed === 0 && row.net === 0)).toBe(true);
    expect(result.pairs.filter((pair) => pair.kind === 'added' || pair.kind === 'removed')).toHaveLength(0);
    unique(result);
  });
});
