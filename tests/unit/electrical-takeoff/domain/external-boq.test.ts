import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { loadDefaultCatalog } from '@/modules/electrical-takeoff/domain/catalog';
import { compareExternalBoq, rowsFromSheet, type ExternalRow } from '@/modules/electrical-takeoff/domain/external-boq';
import { composeUnifiedBoq, type UnifiedPlanInput, type UnifiedPlanLine } from '@/modules/electrical-takeoff/domain/unified-boq';
import { exportComparisonXlsx } from '@/modules/electrical-takeoff/application/export-xlsx';
import { readExternalFile } from '@/modules/electrical-takeoff/ui/read-external-file';

const catalog = loadDefaultCatalog();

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
    building: 'א',
    floor: '1',
    area: '',
    repeat: 1,
    repeatFloors: [],
    lines: [],
    ...patch,
  };
}

function socket(quantity: number, typeKey = 'power.socket.single', label = 'שקע יחיד', unit = "יח'"): UnifiedPlanLine {
  return { typeKey, label, unit, quantity, category: 'power', lineKind: 'fixture_count', excluded: false, verified: true, detectionIds: ['d1'] };
}

function row(patch: Partial<ExternalRow> & Pick<ExternalRow, 'description' | 'quantity'>): ExternalRow {
  return {
    id: patch.description,
    sheet: 'גיליון',
    item: '1',
    unit: "יח'",
    chapter: '',
    subchapter: '',
    building: '',
    floor: '',
    notes: '',
    ...patch,
  };
}

describe('external quantity comparison', () => {
  it('reads a simple sheet and ignores a summary row and a formula total', () => {
    const parsed = rowsFromSheet('כמויות', [
      ['כתב כמויות', null, null, null],
      ['מספר סעיף', 'תיאור', 'יחידה', 'כמות'],
      ['1.1', 'שקע חשמל', "יח'", 12],
      ['1.2', 'שקע כפול', "יח'", 4],
      [null, null, null, null],
      ['', 'סה״כ', '', { result: 16 } as unknown as number],
    ]);
    expect(parsed.ambiguous).toBe(false);
    expect(parsed.rows.map((item) => item.quantity)).toEqual([12, 4]);
  });

  it('reads chapters, floors and a second sheet without counting the chapter title as an item', () => {
    const first = rowsFromSheet('קומה 1', [
      ['פרק', 'תת פרק', 'מספר', 'תיאור', 'יחידה', 'כמות', 'קומה', 'מבנה', 'הערות'],
      ['חשמל', 'שקעים', '2.1', 'בית תקע', 'יח', 8, '1', 'א', ''],
    ]);
    const second = rowsFromSheet('קומה 2', [
      ['Item', 'Description', 'Unit', 'Quantity', 'Floor'],
      ['2.2', 'נקודת שקע', 'pcs', 3, '2'],
    ]);
    expect(first.rows[0]).toMatchObject({ chapter: 'חשמל', subchapter: 'שקעים', floor: '1', building: 'א', quantity: 8 });
    expect(second.rows[0]).toMatchObject({ description: 'נקודת שקע', floor: '2', quantity: 3 });
  });

  it('matches professional names without merging a single, double and waterproof socket', () => {
    const internal = composeUnifiedBoq([
      plan({ analysisId: 'one', fileName: 'A.dwg', lines: [socket(10), socket(4, 'power.socket.double', 'שקע כפול'), socket(2, 'power.socket.ip', 'שקע מוגן מים')] }),
    ]);
    const before = internal.boq.lines.map((line) => line.quantity);
    const report = compareExternalBoq({
      rows: [
        row({ description: 'בית תקע', quantity: 6 }),
        row({ description: 'שקע חד פאזי', quantity: 4 }),
        row({ description: 'שקע כפול', quantity: 4 }),
        row({ description: 'שקע מוגן מים', quantity: 1 }),
      ],
      lines: internal.boq.lines,
      catalog,
      draft: false,
      ready: true,
    });
    expect(internal.boq.lines.map((line) => line.quantity)).toEqual(before);
    const byLabel = Object.fromEntries(report.rows.map((item) => [item.internalLabel, item]));
    expect(byLabel['שקע יחיד']).toMatchObject({ externalQuantity: 10, internalQuantity: 10, status: 'match' });
    expect(byLabel['שקע כפול']).toMatchObject({ status: 'match', externalQuantity: 4 });
    expect(byLabel['שקע מוגן מים']).toMatchObject({ status: 'higher', externalQuantity: 1, internalQuantity: 2 });
  });

  it('keeps a wrong unit and a missing item out of the quantity, and marks a draft', () => {
    const internal = composeUnifiedBoq([
      plan({
        analysisId: 'one',
        fileName: 'A.dwg',
        status: 'in_review',
        approved: false,
        lines: [socket(10), socket(20, 'light.downlight', 'גוף תאורה', "יח'")],
      }),
    ]);
    const report = compareExternalBoq({
      rows: [
        row({ description: 'שקע חשמל', quantity: 10, unit: 'מטר' }),
        row({ description: 'פריט לא מוכר', quantity: 3 }),
      ],
      lines: internal.boq.lines,
      catalog,
      draft: true,
      ready: true,
    });
    expect(report.draft).toBe(true);
    expect(report.summary.complete).toBe(false);
    expect(report.rows.find((item) => item.externalDescription === 'שקע חשמל')?.status).toBe('unit_mismatch');
    expect(report.rows.find((item) => item.externalDescription === 'פריט לא מוכר')?.status).toBe('missing_internal');
    expect(report.rows.some((item) => item.status === 'missing_external' && item.internalQuantity === 20)).toBe(true);
  });

  it('does not treat an unfinished analysis as a certain zero, and respects a typical-floor multiplier', () => {
    const unified = composeUnifiedBoq([
      plan({
        analysisId: 'typical',
        fileName: 'typical.dwg',
        floor: 'טיפוסית',
        repeat: 8,
        repeatFloors: ['1', '2', '3', '4', '5', '6', '7', '8'],
        lines: [socket(58)],
      }),
      plan({ analysisId: 'busy', fileName: 'later.dwg', status: 'processing', approved: false, lines: [] }),
    ]);
    const finished = compareExternalBoq({
      rows: [row({ description: 'נקודת שקע', quantity: 464 })],
      lines: unified.boq.lines,
      catalog,
      draft: true,
      ready: true,
    });
    expect(finished.rows[0]).toMatchObject({ status: 'match', internalQuantity: 464, source: expect.stringContaining('x 8') });
    const waiting = compareExternalBoq({
      rows: [row({ description: 'נקודת שקע', quantity: 464 })],
      lines: unified.boq.lines,
      catalog,
      draft: true,
      ready: false,
    });
    expect(waiting.rows[0]?.status).toBe('insufficient');
    expect(waiting.rows[0]?.internalQuantity).toBeNull();
  });

  it('exports the comparison workbook without changing the source rows', async () => {
    const internal = composeUnifiedBoq([plan({ analysisId: 'one', fileName: 'A.dwg', lines: [socket(10)] })]);
    const report = compareExternalBoq({
      rows: [row({ description: 'שקע חשמל', quantity: 8 })],
      lines: internal.boq.lines,
      catalog,
      draft: true,
      ready: true,
    });
    const bytes = await exportComparisonXlsx(report);
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    await (workbook.xlsx.load as unknown as (data: Uint8Array) => Promise<unknown>)(new Uint8Array(bytes));
    expect(workbook.getWorksheet('סיכום')).toBeTruthy();
    expect(workbook.getWorksheet('פערים')?.getRow(2).getCell(2).value).toContain('שקע');
    expect(workbook.getWorksheet('מקורות ומכפילים')).toBeTruthy();
    expect(internal.boq.lines[0]?.quantity).toBe(10);
  });

  it('reads a real xlsx with two sheets, a merged title and a formula result', async () => {
    const ExcelJS = await import('exceljs');
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('פירוט');
    sheet.mergeCells('A1:D1');
    sheet.getCell('A1').value = 'כתב יועץ';
    sheet.addRow(['מספר סעיף', 'תיאור', 'יחידה', 'כמות']);
    sheet.addRow(['1', 'שקע חשמל', "יח'", 7]);
    sheet.addRow(['2', 'שקע כפול', "יח'", 3]);
    sheet.addRow(['', 'סיכום', '', { formula: 'SUM(D3:D4)', result: 10 }]);
    const other = workbook.addWorksheet('המשך');
    other.addRow(['Description', 'Quantity', 'Unit']);
    other.addRow(['שקע מוגן מים', 2, "יח'"]);
    const bytes = Buffer.from(await workbook.xlsx.writeBuffer());
    const file = new File([bytes], 'consultant.xlsx');
    const parsed = await readExternalFile(file);
    expect(parsed.unsupported).toBe(false);
    expect(parsed.rows.map((item) => item.quantity).sort()).toEqual([2, 3, 7]);
    const csv = new File(['מספר,תיאור,יחידה,כמות\n1,שקע חשמל,יח,5\n'], 'list.csv');
    const fromCsv = await readExternalFile(csv);
    expect(fromCsv.rows[0]?.quantity).toBe(5);
    const legacy = new File([bytes], 'old.xls');
    expect((await readExternalFile(legacy)).unsupported).toBe(true);
  });

  it('does not call an external item missing when our quantity list is empty', () => {
    const report = compareExternalBoq({
      rows: [row({ description: 'שקע חשמל', quantity: 10 })],
      lines: [],
      catalog,
      draft: true,
      ready: true,
    });
    expect(report.rows[0]?.status).toBe('insufficient');
    expect(report.partial).toBe(true);
    expect(report.summary.missing).toBe(0);
  });

  it('reads the representative local workbooks', async () => {
    const root = 'tests/fixtures/electrical-takeoff/external-boq';
    const expectRows: Record<string, number> = {
      'simple.xlsx': 2,
      'multi-sheet.xlsx': 2,
      'chapters.xlsx': 2,
      'synonyms.xlsx': 5,
      'wrong-unit.xlsx': 1,
      'missing-items.xlsx': 1,
      'summary-formulas.xlsx': 2,
      'typical-floors.xlsx': 1,
      'list.csv': 1,
    };
    for (const [name, count] of Object.entries(expectRows)) {
      const bytes = await readFile(`${root}/${name}`);
      const parsed = await readExternalFile(new File([bytes], name));
      expect(parsed.rows, name).toHaveLength(count);
    }
    const synonyms = await readExternalFile(new File([await readFile(`${root}/synonyms.xlsx`)], 'synonyms.xlsx'));
    const single = compareExternalBoq({
      rows: synonyms.rows,
      lines: composeUnifiedBoq([plan({ analysisId: 'one', fileName: 'A.dwg', lines: [socket(10), socket(5, 'power.socket.double', 'שקע כפול')] })]).boq.lines,
      catalog,
      draft: false,
      ready: true,
    });
    expect(single.rows.find((item) => item.internalLabel === 'שקע יחיד')).toMatchObject({ externalQuantity: 10, status: 'match' });
    expect(single.rows.find((item) => item.internalLabel === 'שקע כפול')).toMatchObject({ externalQuantity: 5, status: 'match' });
  });
});
