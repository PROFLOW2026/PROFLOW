import 'server-only';

import { readFile } from 'node:fs/promises';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import {
  hebrewBoldFontCandidatePaths,
  splitPdfTextRuns,
} from '@/modules/reports/application/render-pdf';
import {
  boqPages,
  circuitPages,
  drawingContext,
  labelPages,
  mapSymbolPath,
  singleLinePages,
  symbolGeometry,
  omitEmptySheets,
  titledSheet,
  type DrawingContext,
  type DrawMark,
  type DrawnPage,
} from '../domain/drawing';
import { boardsInOrder } from '../domain/document';
import { assemblyPages, doorPage, platePage } from '../domain/industrial';
import { controlPages } from '../domain/control-templates';
import { scheduleListPages } from '../domain/schedule-pages';
import type { ScheduleQuery } from '../domain/schedule-lists';
import { schematicPages } from '../domain/schematic';
import {
  architecturePages,
  fieldPlatePages,
  chooseFrontPages,
  fieldFrontPages,
  interiorPages,
  physicalSheetPages,
  sectionPages,
  sidePages,
  topPages,
} from '../domain/physical-draw';
import type { PanelDocument } from '../domain/types';

export type PanelPdfKind = 'front' | 'sld' | 'circuits' | 'boq' | 'labels' | 'set' | 'cables' | 'terminals' | 'feeds' | 'controls' | 'plate' | 'assembly' | 'door' | 'fields' | 'interior' | 'side' | 'top' | 'section' | 'architecture';

const BLACK = rgb(0, 0, 0);

function fillColor(fill?: string) {
  if (!fill || fill === 'none') return undefined;
  if (fill === '#1b1b1b' || fill === '#222' || fill === INK_HEX) return rgb(0.08, 0.08, 0.08);
  if (fill === '#d5d5d0') return rgb(0.84, 0.84, 0.8);
  if (fill === '#ecece8') return rgb(0.93, 0.93, 0.9);
  if (fill === '#f2e7b0') return rgb(0.95, 0.9, 0.69);
  if (fill === '#f7f7f4' || fill === '#f4f4f1' || fill === '#f7f7f5') return rgb(0.96, 0.96, 0.94);
  return rgb(1, 1, 1);
}

const INK_HEX = '#111111';

async function fontBytes(): Promise<Buffer> {
  for (const fontPath of hebrewBoldFontCandidatePaths()) {
    try {
      return await readFile(fontPath);
    } catch {
      // Try the next shipped Noto Hebrew Bold file.
    }
  }
  throw new Error('panel_pdf_font');
}

interface Paint {
  readonly page: PDFPage;
  readonly hebrew: PDFFont;
  readonly latin: PDFFont;
  readonly height: number;
}

/** The shipped Hebrew face has no middle dot or em dash. Those become a hyphen the face can draw. */
function pdfText(text: string): string {
  return text.replace(/[·•]/g, ' - ').replace(/[—–]/g, '-').replace(/×/g, 'x').replace(/\s+/g, ' ').trim();
}

interface VisualRun {
  readonly text: string;
  readonly kind: 'latin' | 'hebrew';
}

/** Noto draws Hebrew in logical order. Runs stay unreversed, with one space between Hebrew and Latin. */
function visualRuns(text: string): VisualRun[] {
  const runs: VisualRun[] = [];
  for (const run of splitPdfTextRuns(text)) {
    const trimmed = run.text.trim();
    if (!trimmed) continue;
    runs.push({ text: trimmed, kind: run.kind === 'latin' ? 'latin' : 'hebrew' });
  }
  return runs;
}

function drawText(paint: Paint, text: string, right: number, baseline: number, size: number) {
  const clean = pdfText(text);
  if (!clean) return;
  const runs = visualRuns(clean);
  const gap = runs.length > 1 ? paint.latin.widthOfTextAtSize(' ', size) : 0;
  let cursor = right;
  runs.forEach((run, index) => {
    if (index > 0) cursor -= gap;
    const font = run.kind === 'latin' ? paint.latin : paint.hebrew;
    const width = font.widthOfTextAtSize(run.text, size);
    cursor -= width;
    paint.page.drawText(run.text, { x: cursor, y: baseline, size, font, color: BLACK });
  });
}

function textWidth(paint: Paint, text: string, size: number): number {
  const clean = pdfText(text);
  const runs = visualRuns(clean);
  const gap = runs.length > 1 ? paint.latin.widthOfTextAtSize(' ', size) : 0;
  return runs.reduce((sum, run, index) => {
    const font = run.kind === 'latin' ? paint.latin : paint.hebrew;
    return sum + font.widthOfTextAtSize(run.text, size) + (index > 0 ? gap : 0);
  }, 0);
}

function paintPage(paint: Paint, marks: readonly DrawMark[]) {
  const yOf = (y: number) => paint.height - y;
  for (const mark of marks) {
    if (mark.t === 'rect' || mark.t === 'gap') {
      paint.page.drawRectangle({
        x: mark.x,
        y: yOf(mark.y + mark.h),
        width: mark.w,
        height: mark.h,
        borderColor: mark.t === 'gap' || mark.stroke ? BLACK : undefined,
        borderWidth: mark.t === 'gap' ? 1.2 : mark.stroke ? (mark.sw ?? 1) : 0,
        color: mark.t === 'gap' ? undefined : fillColor(mark.fill),
        borderDashArray: mark.t === 'gap' || ('dash' in mark && mark.dash) ? [4, 3] : undefined,
      });
      if (mark.t === 'gap') drawText(paint, mark.text, mark.x + mark.w / 2 + textWidth(paint, mark.text, 10) / 2, yOf(mark.y + mark.h / 2), 10);
      continue;
    }
    if (mark.t === 'line') {
      if (mark.sw === 0) continue;
      paint.page.drawLine({
        start: { x: mark.x1, y: yOf(mark.y1) },
        end: { x: mark.x2, y: yOf(mark.y2) },
        thickness: mark.sw ?? 1.2,
        color: BLACK,
        dashArray: mark.dash ? [4, 3] : undefined,
      });
      continue;
    }
    if (mark.t === 'circle') {
      paint.page.drawCircle({
        x: mark.cx,
        y: yOf(mark.cy),
        size: mark.r,
        borderColor: BLACK,
        borderWidth: mark.sw ?? 1,
        color: fillColor(mark.fill),
      });
      continue;
    }
    if (mark.t === 'path') {
      paint.page.drawSvgPath(mark.d, { x: 0, y: paint.height, borderColor: BLACK, color: BLACK, borderWidth: Math.max(0.6, mark.sw ?? 1) });
      continue;
    }
    if (mark.t === 'symbol') {
      const geom = symbolGeometry(mark.name);
      if (!geom) continue;
      const box = { x: mark.x, y: mark.y, w: mark.w, h: mark.h };
      for (const path of geom.paths) {
        const mapped = mapSymbolPath(path, geom.viewBox, box);
        if (!mapped) continue;
        paint.page.drawSvgPath(mapped, { x: 0, y: paint.height, borderColor: BLACK, borderWidth: 1.15 });
      }
      continue;
    }
    const width = textWidth(paint, mark.text, mark.size);
    const right = mark.anchor === 'end' ? mark.x : mark.anchor === 'start' ? mark.x + width : mark.x + width / 2;
    drawText(paint, mark.text, right, yOf(mark.y), mark.size);
  }
}

function pagesFor(document: PanelDocument, kind: Exclude<PanelPdfKind, 'set'>, context: DrawingContext, scope?: ScheduleQuery): DrawnPage[] {
  if (kind === 'front') return chooseFrontPages(document, context);
  if (kind === 'fields') return fieldFrontPages(document, context);
  if (kind === 'interior') return interiorPages(document, context);
  if (kind === 'side') return sidePages(document, context);
  if (kind === 'top') return topPages(document, context);
  if (kind === 'section') return sectionPages(document, context);
  if (kind === 'architecture') return architecturePages(document, context);
  if (kind === 'sld') return singleLinePages(document, context);
  if (kind === 'boq') return boqPages(document, context);
  if (kind === 'cables' || kind === 'terminals' || kind === 'feeds' || kind === 'controls' || (scope?.asScheduleList && kind === 'circuits')) {
    return scheduleListPages(document, context, kind, scope);
  }
  if (kind === 'circuits') return circuitPages(document, context);
  if (kind === 'plate') {
    const plates = fieldPlatePages(document, context);
    if (plates.length > 0) return plates;
    const plate = platePage(document, context);
    return plate ? [plate] : [];
  }
  if (kind === 'assembly') {
    const pages = assemblyPages(document, context);
    return pages.length > 0 ? pages : [blankDrawing(document, context, 'שרטוט הרכבה', 'אין מעטפת ארון, ולכן אין שרטוט הרכבה.')];
  }
  if (kind === 'door') {
    const door = doorPage(document, context);
    return door ? [door] : [];
  }
  return labelPages(document, context);
}

function blankDrawing(document: PanelDocument, context: DrawingContext, title: string, message: string): DrawnPage {
  return {
    width: 1191,
    height: 842,
    marks: [
      ...titledSheet(document, context, title, 1, 1, 'טיוטה', 1191, 842),
      { t: 'text', x: 1100, y: 80, text: message, size: 14, anchor: 'end' },
    ],
    hits: [],
  };
}

/** Vector sheets. Hebrew is stored in logical order; Latin stays in a Latin font. */
export async function renderPanelPdf(
  document: PanelDocument,
  kind: PanelPdfKind = 'set',
  options?: { companyName?: string; date?: string; schedule?: ScheduleQuery },
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const hebrew = await pdf.embedFont(await fontBytes(), { subset: true });
  const latin = await pdf.embedFont(StandardFonts.HelveticaBold);
  const context = drawingContext(options?.companyName ?? 'הארגון', options?.date);
  const drawnPages: DrawnPage[] = [];
  if (kind === 'set') {
    for (const view of boardsInOrder(document)) {
      for (const item of ['front', 'sld', 'circuits', 'labels'] as const) drawnPages.push(...pagesFor(view, item, context));
      drawnPages.push(...controlPages(view, context), ...schematicPages(view, context), ...assemblyPages(view, context));
      drawnPages.push(...physicalSheetPages(view, context));
      const plates = fieldPlatePages(view, context);
      const plate = plates.length > 0 ? null : platePage(view, context);
      const door = doorPage(view, context);
      drawnPages.push(...plates);
      if (plate) drawnPages.push(plate);
      if (door) drawnPages.push(door);
    }
    drawnPages.push(...pagesFor(document, 'boq', context));
  } else {
    drawnPages.push(...pagesFor(document, kind, context, options?.schedule));
  }
  const printable = kind === 'set' ? omitEmptySheets(drawnPages) : drawnPages;
  for (const drawn of printable) {
    const page = pdf.addPage([drawn.width, drawn.height]);
    paintPage({ page, hebrew, latin, height: drawn.height }, drawn.marks);
  }
  return pdf.save();
}

/** Control schematic pages, using the same painter as the single-line export. */
export async function renderControlSchematicPdf(
  document: PanelDocument,
  options?: { companyName?: string; date?: string },
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const hebrew = await pdf.embedFont(await fontBytes(), { subset: true });
  const latin = await pdf.embedFont(StandardFonts.HelveticaBold);
  const context = drawingContext(options?.companyName ?? 'הארגון', options?.date);
  for (const drawn of controlPages(document, context)) {
    const page = pdf.addPage([drawn.width, drawn.height]);
    paintPage({ page, hebrew, latin, height: drawn.height }, drawn.marks);
  }
  return pdf.save();
}
