import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { duplicatePanelDocument, emptyPanelDocument, structuralPanelTemplate } from '@/modules/panel-designer/domain/cabinet';
import { examplePanelDocument } from '@/modules/panel-designer/domain/panel-templates';
import { applyWizardStructure } from '@/modules/panel-designer/domain/wizard-structure';
import { activeBoard, boqLines, deleteCircuit, newId } from '@/modules/panel-designer/domain/document';
import { applyReadyCircuit } from '@/modules/panel-designer/domain/circuit-library';
import { clusterTextTable, linkControlRows, parseCableToken, parseScheduleMatrix, suggestHeaderMap, textsInRect } from '@/modules/panel-designer/domain/schedule-import';
import { decodeImportedCadText } from '@/modules/panel-designer/domain/schedule-cad-text';
import { addScheduleRow, applyReserve, commitScheduleBuild, fillMissingNumbers, importAcrossBoards, previewScheduleBuild, setActiveReserveModules } from '@/modules/panel-designer/domain/schedule';
import { scheduleTable } from '@/modules/panel-designer/domain/schedule-lists';
import { readWorkbookSheets } from '@/modules/panel-designer/domain/schedule-workbook';
import { renderPanelDxf } from '@/modules/panel-designer/domain/dxf';
import { renderPanelPdf } from '@/modules/panel-designer/application/pdf';

describe('circuit schedule', () => {
  it('keeps an imported circuit number, including leading zeros', () => {
    const map = suggestHeaderMap(['מספר מעגל', 'תיאור', 'כבל']);
    const parsed = parseScheduleMatrix([
      ['01', 'תאורת חוץ', '3×2.5'],
      ['A12', 'משאבה', '5x16 נחושת'],
    ], map, 'excel', 'file:1');
    expect(parsed.rows.map((row) => row.circuitNumber)).toEqual(['01', 'A12']);
    expect(parsed.rows[0]?.cable).toContain('3×2.5');
    expect(parseCableToken('NYY 5×16')).toEqual({ cable: 'NYY 5×16', recognized: true });
    expect(parseCableToken('כבל כללי')).toEqual({ cable: 'כבל כללי', recognized: false });
  });

  it('does not renumber when filling only the empty rows', () => {
    let document = emptyPanelDocument({ name: 'לוח', kind: 'main', rows: 3, modules: 18, fields: 1 });
    document = addScheduleRow(document, { description: 'ראשון', circuitNumber: '04' }).document;
    document = addScheduleRow(document, { description: 'שני' }).document;
    const filled = fillMissingNumbers(document);
    expect(filled.ok).toBe(true);
    const numbers = activeBoard(filled.document).circuits.map((circuit) => circuit.circuitNumber);
    expect(numbers[0]).toBe('04');
    expect(numbers[1]).toBe('1');
  });

  it('refuses a partial build unless the user asked for it', () => {
    let document = emptyPanelDocument({ name: 'לוח', kind: 'main', rows: 1, modules: 8, fields: 1 });
    document = addScheduleRow(document, { description: 'כוח', templateId: 'power-1', amps: 16, values: { amps: '16', poles: '1' } }).document;
    document = addScheduleRow(document, { description: 'חסר', templateId: 'missing-template', missingKeys: ['amps'] }).document;
    const blocked = commitScheduleBuild(document, { mode: 'initial', allowPartial: false });
    expect(blocked.ok).toBe(false);
    expect(activeBoard(blocked.document).devices).toHaveLength(0);
    const preview = previewScheduleBuild(document, 'initial');
    expect(preview.rows.some((row) => row.status === 'missing')).toBe(true);
  });

  it('keeps a shared control device when the first circuit is deleted', () => {
    let document = emptyPanelDocument({ name: 'לוח', kind: 'main', rows: 4, modules: 24, fields: 1, sourceName: 'רשת' });
    const placed = applyReadyCircuit(document, {
      templateId: 'shabbat',
      values: { contactor: 'yes' },
      description: 'שבת',
      cable: '',
      busId: null,
      sectionId: null,
      railId: null,
      host: 'din',
      copies: 2,
      shareControl: true,
      controlMode: 'new',
    });
    expect(placed.ok).toBe(true);
    if (!placed.ok) return;
    document = placed.document;
    const board = activeBoard(document);
    const shared = board.devices.find((device) => device.shared === true);
    expect(shared).toBeTruthy();
    const owner = board.circuits.find((circuit) => circuit.sharedControlDeviceId === shared?.id);
    expect(owner).toBeTruthy();
    const removed = deleteCircuit(document, owner!.id);
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(activeBoard(removed.document).devices.some((device) => device.id === shared!.id)).toBe(true);
  });

  it('clusters text into rows and keeps the raw cell beside the parsed cable', () => {
    const matrix = clusterTextTable([
      { text: 'מספר', x: 0, y: 100 },
      { text: 'כבל', x: 80, y: 100 },
      { text: '1', x: 0, y: 80 },
      { text: '3x2.5', x: 80, y: 80 },
    ]);
    expect(matrix).toHaveLength(2);
    const map = suggestHeaderMap(matrix[0] ?? []);
    const parsed = parseScheduleMatrix(matrix.slice(1), map, 'dwg', '3643');
    expect(parsed.rows[0]?.raw.some((item) => item.raw.includes('3x2.5'))).toBe(true);
    const linked = linkControlRows([
      { ...parsed.rows[0]!, listKind: 'circuit', circuitNumber: '1' },
      { ...parsed.rows[0]!, listKind: 'control', circuitNumber: 'P1', linkedCircuitNumber: '1' },
      { ...parsed.rows[0]!, listKind: 'control', circuitNumber: 'P2', linkedCircuitNumber: '9' },
    ]);
    expect(linked.linked).toBe(1);
    expect(linked.open).toEqual(['9']);
  });

  it('exports a circuit list as dxf lines and text, not an AutoCAD table entity', () => {
    let document = emptyPanelDocument({ name: 'לוח', kind: 'public', rows: 2, modules: 12, fields: 1 });
    document = addScheduleRow(document, { description: 'מאור', circuitNumber: '02', cable: '3×1.5' }).document;
    const table = scheduleTable(document, 'circuits');
    expect(table.rows[0]?.[1]).toBe('02');
    const dxf = renderPanelDxf(document, 'circuits');
    expect(dxf).toContain('MTEXT');
    expect(dxf).toContain('LINE');
    expect(dxf).not.toContain('ACAD_TABLE');
    expect(newId('bind')).toContain('bind');
  });

  it('creates several boards from one list and links a named feed', () => {
    const document = emptyPanelDocument({ name: 'טיוטה', kind: 'main', rows: 2, modules: 18, fields: 1 });
    const parsed = parseScheduleMatrix([
      ['1', 'מאור', 'לוח ראשי', '', ''],
      ['2', 'דירה', 'לוח קומה', 'לוח ראשי', 'כוח'],
    ], { columns: { 0: 'circuitNumber', 1: 'description', 2: 'boardName', 3: 'fedFrom', 4: 'sectionName' }, name: 'list' }, 'excel', 'list');
    const imported = importAcrossBoards(document, parsed.rows);
    expect(imported.ok).toBe(true);
    expect(imported.document.boards.map((board) => board.name)).toEqual(['לוח ראשי', 'לוח קומה']);
    expect(imported.document.boards[1]?.fedFromBoardId).toBe(imported.document.boards[0]?.id);
    expect(imported.document.boards[1]?.sections.some((section) => section.name === 'כוח')).toBe(true);
    expect(imported.document.boards[1]?.circuits[0]?.sectionId).toBeTruthy();
  });

  it('reserves rail modules without turning them into devices', () => {
    const document = emptyPanelDocument({ name: 'לוח', kind: 'main', rows: 1, modules: 12, fields: 1 });
    const reserved = setActiveReserveModules(document, 3);
    expect(reserved.ok).toBe(true);
    expect(activeBoard(reserved.document).rails[0]?.reservedRanges?.[0]?.width).toBe(3);
    expect(activeBoard(reserved.document).devices).toHaveLength(0);
  });

  it('names the sections of a whole-panel template', () => {
    const document = structuralPanelTemplate('industrial');
    expect(document.boards[0]?.sections.map((section) => section.name)).toEqual(['כוח', 'פיקוד', 'תאורה']);
    expect(document.boards[0]?.circuits).toHaveLength(0);
  });

  it('reads every worksheet from an xlsx buffer', async () => {
    const book = new ExcelJS.Workbook();
    const circuits = book.addWorksheet('מעגלים');
    circuits.addRow(['מספר מעגל', 'תיאור']);
    circuits.addRow(['01', 'מאור']);
    book.addWorksheet('פיקוד').addRow(['מעגל פיקוד', 'תיאור']);
    const buffer = await book.xlsx.writeBuffer();
    const sheets = await readWorkbookSheets(buffer as ArrayBuffer);
    expect(sheets.map((sheet) => sheet.name)).toEqual(['מעגלים', 'פיקוד']);
    expect(sheets[0]?.matrix[1]?.[0]).toBe('01');
  });

  it('decodes and clusters the real 3643-EL circuit window', () => {
    const fixture = JSON.parse(readFileSync('tests/unit/panel-designer/fixtures/3643-el-window.json', 'utf8')) as {
      styles: Record<string, { font?: string; big?: string }>;
      items: { text: string; x: number; y: number; style?: string }[];
    };
    const fonts = Object.entries(fixture.styles).map(([name, row]) => ({ name, font: row.font, big: row.big }));
    const decoded = fixture.items.map((item) => ({
      ...item,
      text: decodeImportedCadText(item.text, item.style, fonts),
    }));
    const inside = textsInRect(decoded, { x0: 19500, y0: 2600, x1: 21500, y1: 3450 });
    const table = clusterTextTable(inside, 8, 40);
    const flat = table.flat().join('\n');
    expect(table.length).toBeGreaterThan(30);
    expect(flat).toContain('תאורה לובי');
    expect(flat).toContain('155');
    expect(flat).toContain('643');
    expect(flat).toContain('PVC 150');
    expect(flat).toMatch(/NHXH|2x1\.5/);
    expect(flat).not.toContain(',turv kuch');
    expect(flat).not.toContain('פהב');
  });

  it('clusters characters from a real vector PDF page', () => {
    const items = JSON.parse(readFileSync('tests/unit/panel-designer/fixtures/vector-pdf-chars.json', 'utf8')) as { text: string; x: number; y: number }[];
    const table = clusterTextTable(items, 4, 16);
    const flat = table.flat().join(' ');
    expect(flat).toContain('Assembly');
    expect(flat).toContain('Ductile');
    expect(textsInRect(items, { x0: 0, y0: 0, x1: 1, y1: 1 })).toHaveLength(0);
  });

  it('clusters a vector single-line sheet that contains a circuit list', () => {
    const items = JSON.parse(readFileSync('tests/unit/panel-designer/fixtures/groups-sld-chars.json', 'utf8')) as { text: string; x: number; y: number }[];
    const table = clusterTextTable(items, 4, 16);
    const flat = table.flat().join(' ');
    expect(flat).toContain('Q1');
    expect(flat).toMatch(/3x1\.5|3×1\.5/);
    expect(flat).toMatch(/תאורה|הרואת/);
  });

  it('keeps reserve space out of the quantities for every reserve mode', () => {
    const document = emptyPanelDocument({ name: 'לוח', kind: 'main', rows: 2, modules: 20, fields: 2 });
    const before = boqLines(document).length;
    const reserved = applyReserve(document, { mode: 'percent', percent: 10 });
    expect(reserved.ok).toBe(true);
    expect(boqLines(reserved.document)).toHaveLength(before);
    expect(activeBoard(reserved.document).rails.every((rail) => rail.reservedRanges?.[0]?.width === 2)).toBe(true);
    const field = applyReserve(document, { mode: 'field', modules: 4, sectionId: document.boards[0]?.sections[0]?.id });
    const first = activeBoard(field.document).rails.filter((rail) => rail.sectionId === document.boards[0]?.sections[0]?.id);
    const rest = activeBoard(field.document).rails.filter((rail) => rail.sectionId !== document.boards[0]?.sections[0]?.id);
    expect(first.every((rail) => rail.reservedRanges?.[0]?.width === 4)).toBe(true);
    expect(rest.every((rail) => (rail.reservedRanges ?? []).length === 0)).toBe(true);
  });

  it('places only the gear the wizard user marked', () => {
    const document = emptyPanelDocument({ name: 'לוח', kind: 'main', rows: 3, modules: 24, fields: 2 });
    const structured = applyWizardStructure(document, {
      sources: ['חח״י', 'גנרטור'],
      busbars: ['פס אפס', 'פס הארקה'],
      mainBreaker: { description: 'מפסק ראשי', family: 'mcb', poles: 3, amps: 63 },
      protections: [{ description: 'מפסק מגן', family: 'rcd', poles: 4, amps: null }],
      controlFeed: { description: 'הזנת פיקוד', family: 'mcb', poles: 1, amps: null, voltage: '24V' },
    });
    expect(structured.ok).toBe(true);
    expect(structured.document.sources.map((source) => source.name)).toEqual(['חח״י', 'גנרטור']);
    const board = activeBoard(structured.document);
    expect(board.busbars.map((bar) => bar.name)).toEqual(expect.arrayContaining(['פס אפס', 'פס הארקה']));
    expect(board.devices.map((device) => device.rating.description)).toEqual(expect.arrayContaining(['מפסק ראשי', 'מפסק מגן', 'הזנת פיקוד']));
    expect(board.circuits.find((circuit) => circuit.description === 'הזנת פיקוד')?.listKind).toBe('control');
    expect(board.circuits.find((circuit) => circuit.description === 'מפסק מגן')?.amps).toBeNull();
    expect(structured.document.sources[0]?.voltage).toBeUndefined();
  });

  it('adds an essential board and a subfeed only when the wizard user asked', () => {
    const document = emptyPanelDocument({ name: 'לוח', kind: 'main', rows: 3, modules: 24, fields: 1, sourceName: 'רשת' });
    const structured = applyWizardStructure(document, {
      sources: ['רשת'],
      busbars: [],
      mainBreaker: null,
      protections: [],
      controlFeed: null,
      supplyVoltage: '400V',
      essentialBoard: true,
      subfeed: { description: 'הזנה ללוח משנה', family: 'mccb', poles: 3, amps: null },
    });
    expect(structured.document.sources[0]?.voltage).toBe('400V');
    expect(structured.document.boards.map((board) => board.name)).toEqual(['לוח', 'לוח חיוני']);
    expect(structured.document.boards[1]?.fedFromBoardId).toBe(structured.document.boards[0]?.id);
    expect(structured.document.activeBoardId).toBe(structured.document.boards[0]?.id);
    expect(activeBoard(structured.document).circuits.some((circuit) => circuit.templateId === 'subfeed' && circuit.amps == null)).toBe(true);
  });

  it('opens an example panel with editable circuit rows and independent copy ids', () => {
    const document = examplePanelDocument('lighting');
    expect(document.boards[0]?.circuits.map((circuit) => circuit.description)).toContain('תאורת חוץ');
    expect(document.boards[0]?.circuits.every((circuit) => circuit.amps == null)).toBe(true);
    const copy = duplicatePanelDocument(document, 'עותק');
    expect(copy.boards[0]?.id).not.toBe(document.boards[0]?.id);
    expect(copy.boards[0]?.circuits[0]?.id).not.toBe(document.boards[0]?.circuits[0]?.id);
    expect(copy.boards[0]?.name).toBe('עותק');
  });

  it('exports a circuit list with the chosen columns', async () => {
    let document = emptyPanelDocument({ name: 'לוח', kind: 'main', rows: 1, modules: 12, fields: 1 });
    document = addScheduleRow(document, { description: 'מאור', circuitNumber: '01', cable: '3x1.5' }).document;
    const table = scheduleTable(document, 'circuits', { columns: ['מספר', 'כבל'], asScheduleList: true });
    expect(table.columns.map((column) => column.title)).toEqual(['מספר', 'כבל']);
    expect(table.rows[0]).toEqual(['01', '3x1.5']);
    const pdf = await renderPanelPdf(document, 'circuits', { schedule: { asScheduleList: true, columns: ['מספר', 'תיאור'] } });
    expect(Buffer.from(pdf.subarray(0, 4)).toString()).toBe('%PDF');
    const dxf = renderPanelDxf(document, 'circuits', { schedule: { asScheduleList: true, columns: ['מספר'] } });
    expect(dxf).toContain('01');
    expect(dxf).not.toContain('ACAD_TABLE');
  });
});
