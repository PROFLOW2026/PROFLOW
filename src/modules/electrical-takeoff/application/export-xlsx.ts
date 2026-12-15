import ExcelJS from 'exceljs';

import { BOQ_WARNING_DRAFT, BOQ_XLSX_DRAFT_BANNER } from '../domain/boq-warnings';
import type { Boq, CatalogType, EffectiveDetection, SheetDto } from '../domain/contracts';
import { isUserExcludedFromBoq } from '../domain/counting-policy';
import {
  boqQuantityDisplay,
  classifyLegendText,
  isUndeterminedQuantityLine,
  undeterminedQuantityRemarkHe,
} from '../domain/legend-identity';
import { buildTemplateExportRows, sortBoqLinesByTemplate, type BoqTemplateDocument } from '../domain/boq-template';
import type { ComparisonReport, ComparisonRow, ComparisonStatus } from '../domain/external-boq';
import type { RevisionCompareResult, RevisionKind } from '../domain/revision-instances';

export type ExportTakeoffXlsxInput = {
  readonly title: string;
  readonly boq: Boq;
  readonly catalog: readonly CatalogType[];
  readonly detections: readonly EffectiveDetection[];
  readonly sheets: readonly SheetDto[];
  readonly approvedAtIso?: string | null;
  readonly approvedBy?: string | null;
  readonly template?: BoqTemplateDocument | null;
};

function addUnifiedSourceSheet(wb: ExcelJS.Workbook, lines: ExportTakeoffXlsxInput['boq']['lines']) {
  const sourced = lines.filter((line) => (line.sources?.length ?? 0) > 0);
  if (sourced.length === 0) return;
  const sheet = wb.addWorksheet('מקורות ומכפילים', { views: [{ rightToLeft: true }] });
  sheet.columns = [
    { header: 'תיאור', key: 'label', width: 32 },
    { header: 'יחידה', key: 'unit', width: 10 },
    { header: 'תוכנית', key: 'fileName', width: 32 },
    { header: 'מבנה', key: 'building', width: 16 },
    { header: 'קומה', key: 'floor', width: 16 },
    { header: 'אזור', key: 'area', width: 16 },
    { header: 'כמות מקור', key: 'measured', width: 14 },
    { header: 'מכפיל', key: 'repeat', width: 10 },
    { header: 'כמות כוללת', key: 'total', width: 14 },
    { header: 'סטטוס', key: 'status', width: 16 },
  ];
  for (const line of sourced) {
    for (const source of line.sources ?? []) {
      const row = sheet.addRow({
        label: line.label,
        unit: line.unit,
        fileName: source.fileName,
        building: source.building ?? '',
        floor: source.floor ?? '',
        area: source.area ?? '',
        measured: source.measured,
        repeat: source.repeat,
        total: source.total,
        status: source.approved ? 'מאושר' : 'זמני',
      });
      row.getCell('measured').numFmt = '#,##0.##';
      row.getCell('repeat').numFmt = '#,##0.##';
      row.getCell('total').numFmt = '#,##0.##';
    }
  }
}

function addLegacySheets(
  wb: ExcelJS.Workbook,
  input: ExportTakeoffXlsxInput,
  summaryLines: typeof input.boq.lines,
) {
  const summary = wb.addWorksheet('סיכום כתב כמויות', { views: [{ rightToLeft: true }] });
  const byFloor = wb.addWorksheet('לפי קומה ואזור', { views: [{ rightToLeft: true }] });
  const detail = wb.addWorksheet('פירוט זיהויים', { views: [{ rightToLeft: true }] });
  const limits = wb.addWorksheet('אזהרות ומגבלות', { views: [{ rightToLeft: true }] });

  summary.columns = [
    { header: 'סוג', key: 'label', width: 36 },
    { header: 'קטגוריה', key: 'category', width: 18 },
    { header: 'יחידה', key: 'unit', width: 10 },
    { header: 'כמות', key: 'quantity', width: 18 },
    { header: 'מאומת', key: 'verified', width: 10 },
    { header: 'הערה', key: 'note', width: 56 },
  ];
  const summaryRows = summaryLines.filter((l) => !l.excluded);
  for (const line of summaryRows) {
    const undetermined = isUndeterminedQuantityLine(line);
    const kind = line.originalLabel ? classifyLegendText(line.originalLabel) : 'device';
    summary.addRow({
      label: line.label,
      category: line.category,
      unit: line.unit,
      quantity: undetermined ? boqQuantityDisplay(line) : line.quantity,
      verified: line.verified && !undetermined ? 'כן' : 'לא',
      note: undetermined
        ? undeterminedQuantityRemarkHe(kind, line.symbolCount ?? line.detectionIds.length)
        : '',
    });
  }
  summaryRows.forEach((line, index) => {
    if (isUndeterminedQuantityLine(line)) return;
    summary.getRow(index + 2).getCell('quantity').numFmt = '#,##0.##';
  });

  byFloor.columns = [
    { header: 'קומה', key: 'floor', width: 14 },
    { header: 'אזור', key: 'area', width: 16 },
    { header: 'סוג', key: 'label', width: 32 },
    { header: 'כמות', key: 'quantity', width: 18 },
    { header: 'יחידה', key: 'unit', width: 10 },
  ];
  for (const line of input.boq.lines.filter((l) => !l.excluded)) {
    byFloor.addRow({
      floor: line.floor ?? '',
      area: line.areaId ?? '',
      label: line.label,
      quantity: isUndeterminedQuantityLine(line) ? boqQuantityDisplay(line) : line.quantity,
      unit: line.unit,
    });
  }

  const sheetName = new Map(input.sheets.map((s) => [s.sheetKey, s.name]));
  detail.columns = [
    { header: 'מזהה', key: 'id', width: 22 },
    { header: 'גיליון', key: 'sheet', width: 20 },
    { header: 'סוג', key: 'type', width: 28 },
    { header: 'ביטחון', key: 'confidence', width: 12 },
    { header: 'סטטוס', key: 'status', width: 12 },
    { header: 'מקור', key: 'origin', width: 12 },
    { header: 'זיהוי', key: 'identity', width: 16 },
    { header: 'שם מקורי', key: 'original', width: 36 },
    { header: 'X', key: 'x', width: 10 },
    { header: 'Y', key: 'y', width: 10 },
  ];
  const typeName = new Map(input.catalog.map((c) => [c.key, c.nameHe]));
  for (const d of input.detections) {
    if (isUserExcludedFromBoq(d)) continue;
    const legendName = d.userLabel?.trim() || d.originalText?.trim() || d.legendLabel?.trim();
    detail.addRow({
      id: d.id,
      sheet: sheetName.get(d.sheetKey) ?? d.sheetKey,
      type: legendName || (d.typeKey ? (typeName.get(d.typeKey) ?? d.typeKey) : 'לא מסווג'),
      confidence: d.confidence,
      status: d.status,
      origin: d.origin,
      identity: d.identitySource === 'legend' ? 'מקרא' : d.identitySource === 'library' ? 'ספרייה' : d.identitySource === 'manual' ? 'ידני' : d.identitySource === 'catalog' ? 'קטלוג' : '',
      original: d.originalText ?? '',
      x: d.x,
      y: d.y,
    });
  }

  limits.columns = [
    { header: 'פריט', key: 'item', width: 80 },
  ];
  if (input.boq.state !== 'approved') {
    limits.addRow({ item: BOQ_XLSX_DRAFT_BANNER });
  } else {
    limits.addRow({ item: `מאושר${input.approvedAtIso ? ` — ${input.approvedAtIso}` : ''}${input.approvedBy ? ` (${input.approvedBy})` : ''}` });
  }
  for (const w of input.boq.warnings) {
    limits.addRow({ item: w });
  }
  const review = input.detections.filter((d) => d.needsReview);
  if (review.length > 0) {
    limits.addRow({ item: `פריטים לבדיקה: ${review.length}` });
    for (const d of review.slice(0, 200)) {
      limits.addRow({ item: `${d.id}: ${((d.reasons ?? []).join(', ') || 'needs review')}` });
    }
  }
}

export async function exportTakeoffBoqXlsx(input: ExportTakeoffXlsxInput): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ProjectFlow';
  wb.created = new Date();
  if (input.boq.state !== 'approved') {
    wb.title = BOQ_XLSX_DRAFT_BANNER;
    const status = wb.addWorksheet('סטטוס טיוטה', { views: [{ rightToLeft: true }] });
    status.columns = [{ header: 'סטטוס', key: 'item', width: 80 }];
    status.addRow({ item: BOQ_WARNING_DRAFT });
    status.addRow({ item: BOQ_XLSX_DRAFT_BANNER });
  }

  const summaryLines = input.template
    ? sortBoqLinesByTemplate(input.template, input.boq.lines)
    : input.boq.lines;

  if (input.template) {
    const templateSheet = wb.addWorksheet('כתב כמויות לפי תבנית', { views: [{ rightToLeft: true }] });
    templateSheet.columns = [
      { header: 'פרק', key: 'chapter', width: 22 },
      { header: 'מספר סעיף', key: 'itemNumber', width: 14 },
      { header: 'תיאור', key: 'description', width: 42 },
      { header: 'יחידה', key: 'unit', width: 10 },
      { header: 'כמות', key: 'quantity', width: 14 },
    ];
    const rows = buildTemplateExportRows(input.template, input.boq.lines);
    for (const row of rows) {
      templateSheet.addRow({
        chapter: row.chapterTitle,
        itemNumber: row.itemNumber,
        description: row.description,
        unit: row.unit,
        quantity: row.quantity,
      });
    }
    rows.forEach((row, index) => {
      if (typeof row.quantity === 'number') {
        templateSheet.getRow(index + 2).getCell('quantity').numFmt = '#,##0.##';
      }
    });
  }

  addLegacySheets(wb, input, summaryLines);
  addUnifiedSourceSheet(wb, input.boq.lines);

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

const COMPARISON_STATUS_HE: Record<ComparisonStatus, string> = {
  match: 'כמות תואמת',
  higher: 'כמות גבוהה יותר ב-EXLFY',
  lower: 'כמות נמוכה יותר ב-EXLFY',
  missing_external: 'סעיף חסר בכתב החיצוני',
  missing_internal: 'סעיף שלא נמצא ב-EXLFY',
  unit_mismatch: 'יחידת מידה שונה',
  needs_review: 'התאמה הדורשת בדיקה',
  insufficient: 'אין מספיק מידע להשוואה',
};

function addComparisonSheet(wb: ExcelJS.Workbook, name: string, rows: readonly ComparisonRow[]) {
  const sheet = wb.addWorksheet(name, { views: [{ rightToLeft: true }] });
  sheet.columns = [
    { header: 'מספר סעיף', key: 'item', width: 16 },
    { header: 'תיאור חיצוני', key: 'external', width: 36 },
    { header: 'תיאור במערכת', key: 'internal', width: 28 },
    { header: 'יחידה', key: 'unit', width: 10 },
    { header: 'כמות חיצונית', key: 'externalQty', width: 14 },
    { header: 'כמות EXLFY', key: 'internalQty', width: 14 },
    { header: 'פער', key: 'gap', width: 12 },
    { header: 'פער באחוזים', key: 'percent', width: 14 },
    { header: 'מקור', key: 'source', width: 36 },
    { header: 'סטטוס', key: 'status', width: 28 },
  ];
  for (const row of rows) {
    const added = sheet.addRow({
      item: row.externalItem,
      external: row.externalDescription,
      internal: row.internalLabel,
      unit: row.unit,
      externalQty: row.externalQuantity,
      internalQty: row.internalQuantity,
      gap: row.gap,
      percent: row.gapPercent,
      source: row.source,
      status: COMPARISON_STATUS_HE[row.status],
    });
    for (const key of ['externalQty', 'internalQty', 'gap', 'percent'] as const) {
      added.getCell(key).numFmt = '#,##0.##';
    }
  }
}

export async function exportComparisonXlsx(report: ComparisonReport): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ProjectFlow';
  const summary = wb.addWorksheet('סיכום', { views: [{ rightToLeft: true }] });
  summary.columns = [
    { header: 'פריט', key: 'item', width: 36 },
    { header: 'ערך', key: 'value', width: 24 },
  ];
  summary.addRow({ item: 'סעיפים שנבדקו', value: report.summary.checked });
  summary.addRow({ item: 'תואמים', value: report.summary.matched });
  summary.addRow({ item: 'פערים', value: report.summary.gaps });
  summary.addRow({ item: 'חסרים', value: report.summary.missing });
  summary.addRow({ item: 'ממתינים לבדיקה', value: report.summary.review });
  summary.addRow({ item: 'השוואה', value: report.summary.complete ? 'מלאה' : 'חלקית' });
  if (report.draft) summary.addRow({ item: 'סטטוס', value: 'הכתב שלנו עדיין טיוטה. פער אינו הוכחה לטעות בכתב החיצוני.' });
  addComparisonSheet(wb, 'כל הסעיפים', report.rows);
  addComparisonSheet(wb, 'פערים', report.rows.filter((row) => row.status === 'higher' || row.status === 'lower'));
  addComparisonSheet(wb, 'חסרים', report.rows.filter((row) => row.status === 'missing_external' || row.status === 'missing_internal'));
  addComparisonSheet(wb, 'לבדיקה', report.rows.filter((row) => row.status === 'needs_review' || row.status === 'unit_mismatch' || row.status === 'insufficient'));
  addComparisonSheet(wb, 'מקורות ומכפילים', report.rows.filter((row) => row.source));
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

const REVISION_KIND_HE: Record<RevisionKind, string> = {
  unchanged: 'ללא שינוי',
  added: 'נוסף',
  removed: 'הוסר',
  moved: 'הוזז',
  type_changed: 'שינוי סוג',
  geometry_changed: 'שינוי גיאומטריה',
  renamed: 'שינוי שם',
  uncertain: 'לבדיקה',
};

export async function exportRevisionXlsx(input: {
  result: RevisionCompareResult;
  previousName: string;
  nextName: string;
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ProjectFlow';
  const summary = wb.addWorksheet('סיכום השינויים', { views: [{ rightToLeft: true }] });
  summary.columns = [
    { header: 'פריט', key: 'item', width: 28 },
    { header: 'ערך', key: 'value', width: 36 },
  ];
  summary.addRow({ item: 'תוכנית בסיס', value: input.previousName });
  summary.addRow({ item: 'תוכנית מעודכנת', value: input.nextName });
  summary.addRow({ item: 'יישור', value: input.result.alignment.verified ? 'מאומת' : 'לא מאומת' });
  if (input.result.alignment.warning) summary.addRow({ item: 'אזהרה', value: input.result.alignment.warning });
  if (input.result.partial) summary.addRow({ item: 'סטטוס', value: 'השוואה חלקית או זמנית. אחד הניתוחים עדיין אינו מאושר.' });
  const qty = wb.addWorksheet('כמויות', { views: [{ rightToLeft: true }] });
  qty.columns = [
    { header: 'תיאור', key: 'label', width: 24 },
    { header: 'יחידה', key: 'unit', width: 10 },
    { header: 'כמות ישנה', key: 'previous', width: 14 },
    { header: 'כמות חדשה', key: 'next', width: 14 },
    { header: 'נוספו', key: 'added', width: 10 },
    { header: 'הוסרו', key: 'removed', width: 10 },
    { header: 'הוזזו', key: 'moved', width: 10 },
    { header: 'שינוי סוג', key: 'typeChanged', width: 12 },
    { header: 'הפרש נטו', key: 'net', width: 12 },
    { header: 'לפני מכפיל', key: 'before', width: 14 },
    { header: 'אחרי מכפיל', key: 'after', width: 14 },
  ];
  for (const row of input.result.quantities) {
    const added = qty.addRow({
      label: row.label,
      unit: row.unit,
      previous: row.previous,
      next: row.next,
      added: row.added,
      removed: row.removed,
      moved: row.moved,
      typeChanged: row.typeChanged,
      net: row.net,
      before: row.netBeforeRepeat,
      after: row.netAfterRepeat,
    });
    for (const key of ['previous', 'next', 'added', 'removed', 'moved', 'typeChanged', 'net', 'before', 'after'] as const) {
      added.getCell(key).numFmt = '#,##0.##';
    }
  }
  const addPairs = (name: string, kinds: readonly RevisionKind[]) => {
    const sheet = wb.addWorksheet(name, { views: [{ rightToLeft: true }] });
    sheet.columns = [
      { header: 'קודם', key: 'previous', width: 16 },
      { header: 'חדש', key: 'next', width: 16 },
      { header: 'שינוי', key: 'kind', width: 20 },
      { header: 'ודאות', key: 'certainty', width: 14 },
    ];
    for (const pair of input.result.pairs.filter((row) => kinds.includes(row.kind))) {
      sheet.addRow({
        previous: pair.previousId ?? '',
        next: pair.nextId ?? '',
        kind: REVISION_KIND_HE[pair.kind],
        certainty: pair.certainty === 'certain' ? 'ודאי' : 'לבדיקה',
      });
    }
  };
  addPairs('נוספו', ['added']);
  addPairs('הוסרו', ['removed']);
  addPairs('הוזזו', ['moved']);
  addPairs('שינוי סוג וגיאומטריה', ['type_changed', 'geometry_changed', 'renamed']);
  addPairs('לבדיקה', ['uncertain']);
  const sources = wb.addWorksheet('מקורות ומכפילים', { views: [{ rightToLeft: true }] });
  sources.columns = [
    { header: 'תיאור', key: 'label', width: 24 },
    { header: 'הפרש לפני מכפיל', key: 'before', width: 20 },
    { header: 'הפרש אחרי מכפיל', key: 'after', width: 20 },
    { header: 'תוכנית בסיס', key: 'previous', width: 28 },
    { header: 'תוכנית מעודכנת', key: 'next', width: 28 },
  ];
  for (const row of input.result.quantities) {
    sources.addRow({ label: row.label, before: row.netBeforeRepeat, after: row.netAfterRepeat, previous: input.previousName, next: input.nextName });
  }
  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}