import { describe, expect, it } from 'vitest';
import { boqSchema } from '@/modules/electrical-takeoff/domain/contracts';
import { freezeApprovedBoq } from '@/modules/electrical-takeoff/domain/approved-boq';
import { exportTakeoffBoqXlsx } from '@/modules/electrical-takeoff/application/export-xlsx';
import { composeUnifiedBoq, unifiedPdfLines, unifiedPdfSubtitle, type UnifiedPlanInput, type UnifiedPlanLine } from '@/modules/electrical-takeoff/domain/unified-boq';

function line(patch: Partial<UnifiedPlanLine> & Pick<UnifiedPlanLine, 'typeKey' | 'label' | 'unit' | 'quantity'>): UnifiedPlanLine {
  return {
    category: 'power',
    lineKind: 'fixture_count',
    excluded: false,
    verified: true,
    detectionIds: ['d1'],
    ...patch,
  };
}

function plan(patch: Partial<UnifiedPlanInput> & Pick<UnifiedPlanInput, 'analysisId' | 'fileName'>): UnifiedPlanInput {
  return {
    fileSha: patch.analysisId,
    fileKind: 'dwg',
    plannerKey: 'office-a',
    officeName: 'משרד א',
    status: 'approved',
    approved: true,
    counted: 1,
    needsReview: 0,
    updatedAtIso: '2026-12-01T00:00:00.000Z',
    nested: false,
    included: true,
    building: '',
    floor: '',
    area: '',
    repeat: 1,
    repeatFloors: [],
    lines: [],
    ...patch,
  };
}

function totalOf(plans: readonly UnifiedPlanInput[]): number {
  return composeUnifiedBoq(plans).boq.lines.reduce((sum, row) => sum + row.quantity, 0);
}

describe('composeUnifiedBoq', () => {
  it('adds two approved analyses without changing their source quantities', () => {
    const first = plan({
      analysisId: 'a',
      fileName: 'ground.dwg',
      floor: 'קרקע',
      lines: [line({ typeKey: 'socket.single', label: 'שקע יחיד', unit: 'יח', quantity: 42 })],
    });
    const second = plan({
      analysisId: 'b',
      fileName: 'penthouse.dwg',
      floor: 'פנטהאוז',
      lines: [line({ typeKey: 'socket.single', label: 'שקע יחיד', unit: 'יח', quantity: 36 })],
    });
    const result = composeUnifiedBoq([first, second]);
    expect(first.lines[0]?.quantity).toBe(42);
    expect(result.boq.lines.map((row) => row.quantity).sort((a, b) => a - b)).toEqual([36, 42]);
    expect(result.boq.lines.reduce((sum, row) => sum + row.quantity, 0)).toBe(78);
    expect(boqSchema.safeParse(result.boq).success).toBe(true);
  });

  it('multiplies a typical floor only inside the unified document', () => {
    const result = composeUnifiedBoq([
      plan({ analysisId: 'g', fileName: 'ground.dwg', floor: 'קרקע', lines: [line({ typeKey: 'socket.single', label: 'שקע יחיד', unit: 'יח', quantity: 42 })] }),
      plan({
        analysisId: 't',
        fileName: 'typical.dwg',
        floor: 'טיפוסית',
        repeat: 8,
        repeatFloors: ['1', '2', '3', '4', '5', '6', '7', '8'],
        lines: [line({ typeKey: 'socket.single', label: 'שקע יחיד', unit: 'יח', quantity: 58 })],
      }),
      plan({ analysisId: 'p', fileName: 'pent.dwg', floor: 'פנטהאוז', lines: [line({ typeKey: 'socket.single', label: 'שקע יחיד', unit: 'יח', quantity: 36 })] }),
    ]);
    const typical = result.boq.lines.find((row) => row.floor === 'טיפוסית');
    expect(typical?.sources?.[0]).toMatchObject({ measured: 58, repeat: 8, total: 464 });
    expect(result.boq.lines.reduce((sum, row) => sum + row.quantity, 0)).toBe(542);
  });

  it('keeps the first copy when the same analysis is selected twice', () => {
    const row = plan({ analysisId: 'a', fileName: 'ground.dwg', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 10 })] });
    const result = composeUnifiedBoq([row, { ...row }]);
    expect(totalOf([row, { ...row }])).toBe(10);
    expect(result.plans.filter((item) => item.blockedReason === 'duplicate_analysis')).toHaveLength(1);
    expect(result.plans.filter((item) => item.blockedReason == null && item.included)).toHaveLength(1);
  });

  it('counts one of a DWG and PDF that share a sheet name', () => {
    const dwg = plan({ analysisId: 'd', fileName: 'A-01.dwg', fileKind: 'dwg', updatedAtIso: '2026-12-02T00:00:00.000Z', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 10 })] });
    const pdf = plan({ analysisId: 'p', fileName: 'A-01.pdf', fileKind: 'pdf', fileSha: 'other', updatedAtIso: '2026-12-01T00:00:00.000Z', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 10 })] });
    const result = composeUnifiedBoq([dwg, pdf]);
    expect(totalOf([dwg, pdf])).toBe(20);
    expect(result.plans.every((item) => item.blockedReason == null)).toBe(true);
    expect(result.warnings.some((warning) => warning.includes('DWG'))).toBe(true);
  });

  it('counts only the newer revision', () => {
    const old = plan({ analysisId: 'old', fileName: 'A-01.dwg', updatedAtIso: '2026-11-01T00:00:00.000Z', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 10 })] });
    const next = plan({ analysisId: 'new', fileName: 'A-01 rev2.dwg', fileSha: 'rev2', updatedAtIso: '2026-12-01T00:00:00.000Z', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 12 })] });
    const result = composeUnifiedBoq([old, next]);
    expect(totalOf([old, next])).toBe(22);
    expect(result.plans.every((item) => item.blockedReason == null)).toBe(true);
    expect(result.warnings.some((warning) => warning.includes('רוויזיות'))).toBe(true);
  });

  it('does not merge a different fixture or a different unit', () => {
    const result = composeUnifiedBoq([
      plan({ analysisId: 'a', fileName: 'a.dwg', plannerKey: 'office-a', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 4 })] }),
      plan({ analysisId: 'b', fileName: 'b.dwg', plannerKey: 'office-b', officeName: 'משרד ב', lines: [line({ typeKey: 'light.point', label: 'נקודת מאור', unit: 'יח', quantity: 4, category: 'lighting' })] }),
      plan({ analysisId: 'c', fileName: 'c.dwg', lines: [line({ typeKey: 'cable.power', label: 'כבל', unit: 'מ', quantity: 4, lineKind: 'length', category: 'conduit_tray' })] }),
    ]);
    expect(result.boq.lines).toHaveLength(3);
    expect(result.boq.lines.map((row) => row.sources?.[0]?.analysisId).sort()).toEqual(['a', 'b', 'c']);
  });

  it('keeps an unclear fixture on its own line', () => {
    const result = composeUnifiedBoq([
      plan({ analysisId: 'a', fileName: 'a.dwg', lines: [line({ typeKey: null, label: 'לא מזוהה', unit: 'יח', quantity: 2 })] }),
      plan({ analysisId: 'b', fileName: 'b.dwg', lines: [line({ typeKey: null, label: 'לא מזוהה', unit: 'יח', quantity: 3 })] }),
    ]);
    expect(result.boq.lines).toHaveLength(2);
    expect(result.boq.unclassifiedCount).toBe(2);
  });

  it('updates the draft when a plan is removed and keeps an approved snapshot afterwards', () => {
    const kept = plan({ analysisId: 'a', fileName: 'a.dwg', floor: 'א', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 10 })] });
    const extra = plan({ analysisId: 'b', fileName: 'b.dwg', floor: 'ב', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 7 })] });
    expect(totalOf([kept, extra])).toBe(17);
    expect(totalOf([kept, { ...extra, included: false }])).toBe(10);
    const approved = composeUnifiedBoq([kept, extra]).boq;
    const frozen = freezeApprovedBoq(approved, approved);
    const changed = composeUnifiedBoq([{ ...kept, lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 99 })] }]).boq;
    expect(freezeApprovedBoq(frozen, changed).lines.reduce((sum, row) => sum + row.quantity, 0)).toBe(17);
  });

  it('keeps finished plans when another plan failed', () => {
    const result = composeUnifiedBoq([
      plan({ analysisId: 'ok', fileName: 'ok.dwg', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 5 })] }),
      plan({ analysisId: 'bad', fileName: 'bad.dwg', status: 'failed', approved: false, lines: [] }),
    ]);
    expect(result.boq.lines.reduce((sum, row) => sum + row.quantity, 0)).toBe(5);
    expect(result.boq.state).toBe('draft');
    expect(result.warnings.some((warning) => warning.includes('bad.dwg'))).toBe(true);
  });

  it('writes an Excel sheet with the multiplier and the source quantity', async () => {
    const result = composeUnifiedBoq([
      plan({
        analysisId: 't',
        fileName: 'typical.dwg',
        floor: 'טיפוסית',
        repeat: 8,
        lines: [line({ typeKey: 'socket.single', label: 'שקע יחיד', unit: 'יח', quantity: 58 })],
      }),
    ]);
    const bytes = await exportTakeoffBoqXlsx({
      title: 'כתב כמויות מאוחד',
      boq: result.boq,
      catalog: [],
      detections: [],
      sheets: [],
    });
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    await (workbook.xlsx.load as unknown as (data: Uint8Array) => Promise<unknown>)(new Uint8Array(bytes));
    const sheet = workbook.getWorksheet('מקורות ומכפילים');
    expect(sheet?.getRow(2).getCell(1).value).toBe('שקע יחיד');
    expect(sheet?.getRow(2).getCell(7).value).toBe(58);
    expect(sheet?.getRow(2).getCell(8).value).toBe(8);
    expect(sheet?.getRow(2).getCell(9).value).toBe(464);
  });

  it('warns when a separate plan covers a floor already inside a multiplier', () => {
    const result = composeUnifiedBoq([
      plan({ analysisId: 't', fileName: 'typical.dwg', repeat: 8, repeatFloors: ['1', '2'], lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 1 })] }),
      plan({ analysisId: 'f', fileName: 'floor2.dwg', floor: '2', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 1 })] }),
    ]);
    expect(result.boq.lines).toHaveLength(2);
    expect(result.warnings.some((warning) => warning.includes('floor2.dwg') || warning.includes('קומה'))).toBe(true);
  });

  it('keeps two different drawings that only share a file name, and blocks a real hash duplicate', () => {
    const left = plan({ analysisId: 'a', fileName: 'A-01.dwg', fileSha: 'aaa', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 4 })] });
    const right = plan({ analysisId: 'b', fileName: 'A-01.dwg', fileSha: 'bbb', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 6 })] });
    const same = plan({ analysisId: 'c', fileName: 'copy.dwg', fileSha: 'aaa', updatedAtIso: '2026-11-01T00:00:00.000Z', lines: [line({ typeKey: 'socket.single', label: 'שקע', unit: 'יח', quantity: 9 })] });
    const named = composeUnifiedBoq([left, right]);
    expect(named.boq.lines.reduce((sum, row) => sum + row.quantity, 0)).toBe(10);
    expect(named.warnings.some((warning) => warning.includes('שם קובץ'))).toBe(true);
    const hashed = composeUnifiedBoq([left, same]);
    expect(hashed.boq.lines.reduce((sum, row) => sum + row.quantity, 0)).toBe(4);
  });

  it('puts multipliers and plan names on the PDF lines, not in the warnings', () => {
    const result = composeUnifiedBoq([
      plan({ analysisId: 't', fileName: 'typical.dwg', floor: 'טיפוסית', repeat: 8, lines: [line({ typeKey: 'socket.single', label: 'שקע יחיד', unit: 'יח', quantity: 58 })] }),
    ]);
    expect(result.warnings.some((warning) => warning.startsWith('תוכניות כלולות'))).toBe(false);
    expect(unifiedPdfSubtitle(result.boq.lines)).toContain('typical.dwg');
    expect(unifiedPdfLines(result.boq.lines)[0]?.status).toContain('58 x 8');
    expect(unifiedPdfLines(result.boq.lines)[0]?.quantity).toBe(464);
  });
});
