import {
  boqPages,
  circuitPages,
  drawingContext,
  labelPages,
  omitEmptySheets,
  mapSymbolPath,
  singleLinePages,
  symbolGeometry,
  type DrawingContext,
  type DrawMark,
  type DrawnPage,
} from './drawing';
import { controlPages } from './control-templates';
import { assemblyPages, doorPage, platePage } from './industrial';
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
} from './physical-draw';
import { schematicPages } from './schematic';
import { boardsInOrder } from './document';
import { scheduleListPages } from './schedule-pages';
import type { ScheduleQuery } from './schedule-lists';
import type { PanelDocument } from './types';

export type PanelDxfKind = 'front' | 'sld' | 'circuits' | 'boq' | 'labels' | 'set' | 'cables' | 'terminals' | 'feeds' | 'controls' | 'plate' | 'assembly' | 'door' | 'fields' | 'interior' | 'side' | 'top' | 'section' | 'architecture';

interface Xy {
  readonly x: number;
  readonly y: number;
}

type Segment =
  | { readonly t: 'line'; readonly a: Xy; readonly b: Xy; readonly dash: boolean; readonly layer: string }
  | { readonly t: 'arc'; readonly c: Xy; readonly r: number; readonly start: number; readonly end: number; readonly layer: string }
  | { readonly t: 'circle'; readonly c: Xy; readonly r: number; readonly layer: string }
  | { readonly t: 'text'; readonly at: Xy; readonly text: string; readonly height: number; readonly align: 'start' | 'middle' | 'end'; readonly layer: string };

interface BlockDef {
  readonly name: string;
  readonly segments: readonly Segment[];
}

function n(value: number): string {
  return Number.isFinite(value) ? value.toFixed(4) : '0.0000';
}

function pair(code: number, value: string | number): string {
  return `${code}\n${value}\n`;
}

function layerOf(mark: DrawMark, fallback: string): string {
  if (mark.chrome) return 'FRAME';
  if (mark.t === 'gap') return 'GAP';
  if (mark.t === 'text') return 'TEXT';
  if (mark.t === 'symbol') return 'SYMBOL';
  return fallback;
}

/** SVG endpoint arc, in the same Y direction as the points passed in. */
function arcFromEndpoints(x1: number, y1: number, x2: number, y2: number, rx: number, ry: number, large: number, sweep: number): { c: Xy; r: number; start: number; end: number } | null {
  if (!(rx > 0) || !(ry > 0)) return null;
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  let rx2 = rx * rx;
  let ry2 = ry * ry;
  const gap = (dx * dx) / rx2 + (dy * dy) / ry2;
  if (gap > 1) {
    const scale = Math.sqrt(gap);
    rx *= scale;
    ry *= scale;
    rx2 = rx * rx;
    ry2 = ry * ry;
  }
  const sign = large !== sweep ? 1 : -1;
  const root = Math.max(0, (rx2 * ry2 - rx2 * dy * dy - ry2 * dx * dx) / (rx2 * dy * dy + ry2 * dx * dx));
  const coef = sign * Math.sqrt(root);
  const cx = coef * ((rx * dy) / ry) + (x1 + x2) / 2;
  const cy = coef * ((-ry * dx) / rx) + (y1 + y2) / 2;
  const start = Math.atan2((y1 - cy) / ry, (x1 - cx) / rx);
  let end = Math.atan2((y2 - cy) / ry, (x2 - cx) / rx);
  const tau = Math.PI * 2;
  if (sweep === 1) {
    if (end < start) end += tau;
  } else if (end > start) {
    end -= tau;
  }
  const ccwStart = sweep === 1 ? start : end;
  const ccwEnd = sweep === 1 ? end : start;
  const deg = (radians: number) => ((radians * 180) / Math.PI + 360) % 360;
  return { c: { x: cx, y: cy }, r: (rx + ry) / 2, start: deg(ccwStart), end: deg(ccwEnd) };
}

function flip(point: Xy, pageHeight: number): Xy {
  return { x: point.x, y: pageHeight - point.y };
}

function pathSegments(path: string, pageHeight: number, layer: string, dash: boolean): Segment[] {
  const tokens = path.replace(/,/g, ' ').match(/[MLAZHVmlazhv]|[-+]?(?:\d*\.\d+|\d+)(?:[eE][-+]?\d+)?/g) ?? [];
  const segments: Segment[] = [];
  let index = 0;
  let command = '';
  let current: Xy | null = null;
  let start: Xy | null = null;
  const take = () => Number(tokens[index++] ?? 0);
  while (index < tokens.length) {
    const token = tokens[index] ?? '';
    if (/[A-Za-z]/.test(token)) {
      command = token;
      index += 1;
      if (command === 'Z' || command === 'z') {
        if (current && start) segments.push({ t: 'line', a: current, b: start, dash, layer });
        current = start;
        continue;
      }
    }
    if (command === 'M' || command === 'L') {
      const next = flip({ x: take(), y: take() }, pageHeight);
      if (command === 'L' && current) segments.push({ t: 'line', a: current, b: next, dash, layer });
      if (command === 'M') start = next;
      current = next;
      if (command === 'M') command = 'L';
      continue;
    }
    if (command === 'A' && current) {
      const rx = take();
      const ry = take();
      take();
      const large = take();
      const sweep = take() === 0 ? 1 : 0;
      const next = flip({ x: take(), y: take() }, pageHeight);
      const arc = arcFromEndpoints(current.x, current.y, next.x, next.y, rx, ry, large, sweep);
      if (arc && Math.hypot(next.x - current.x, next.y - current.y) < 0.05) {
        segments.push({ t: 'circle', c: arc.c, r: arc.r, layer });
      } else if (arc) {
        segments.push({ t: 'arc', c: arc.c, r: arc.r, start: arc.start, end: arc.end, layer });
      } else {
        segments.push({ t: 'line', a: current, b: next, dash, layer });
      }
      current = next;
      continue;
    }
    break;
  }
  return segments;
}

function rectSegments(x: number, y: number, w: number, h: number, pageHeight: number, layer: string, dash: boolean): Segment[] {
  const a = flip({ x, y }, pageHeight);
  const b = flip({ x: x + w, y }, pageHeight);
  const c = flip({ x: x + w, y: y + h }, pageHeight);
  const d = flip({ x, y: y + h }, pageHeight);
  return [
    { t: 'line', a, b, dash, layer },
    { t: 'line', a: b, b: c, dash, layer },
    { t: 'line', a: c, b: d, dash, layer },
    { t: 'line', a: d, b: a, dash, layer },
  ];
}

function blockName(name: string): string {
  const clean = name.replace(/[^0-9A-Za-z_-]/g, '_').slice(0, 31);
  return clean || 'SYMBOL';
}

function shift(segment: Segment, origin: Xy): Segment {
  const move = (point: Xy): Xy => ({ x: point.x - origin.x, y: point.y - origin.y });
  if (segment.t === 'line') return { ...segment, a: move(segment.a), b: move(segment.b) };
  if (segment.t === 'text') return { ...segment, at: move(segment.at) };
  return { ...segment, c: move(segment.c) };
}

function pagesFor(document: PanelDocument, kind: Exclude<PanelDxfKind, 'set'>, context: DrawingContext, scope?: ScheduleQuery): DrawnPage[] {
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
  if (kind === 'assembly') return assemblyPages(document, context);
  if (kind === 'door') {
    const door = doorPage(document, context);
    return door ? [door] : [];
  }
  return labelPages(document, context);
}

function entity(segment: Segment): string {
  const owner = `100\nAcDbEntity\n8\n${segment.layer}\n`;
  if (segment.t === 'line') {
    return `0\nLINE\n${owner}6\n${segment.dash ? 'DASHED' : 'CONTINUOUS'}\n100\nAcDbLine\n10\n${n(segment.a.x)}\n20\n${n(segment.a.y)}\n11\n${n(segment.b.x)}\n21\n${n(segment.b.y)}\n`;
  }
  if (segment.t === 'circle') {
    return `0\nCIRCLE\n${owner}100\nAcDbCircle\n10\n${n(segment.c.x)}\n20\n${n(segment.c.y)}\n40\n${n(segment.r)}\n`;
  }
  if (segment.t === 'arc') {
    return `0\nARC\n${owner}100\nAcDbCircle\n10\n${n(segment.c.x)}\n20\n${n(segment.c.y)}\n40\n${n(segment.r)}\n100\nAcDbArc\n50\n${n(segment.start)}\n51\n${n(segment.end)}\n`;
  }
  const attach = segment.align === 'end' ? 9 : segment.align === 'middle' ? 8 : 7;
  const text = segment.text.replace(/[\r\n]/g, ' ').slice(0, 240);
  return `0\nMTEXT\n${owner}100\nAcDbMText\n10\n${n(segment.at.x)}\n20\n${n(segment.at.y)}\n40\n${n(segment.height)}\n71\n${attach}\n1\n${text}\n`;
}

function collect(page: DrawnPage, blocks: Map<string, BlockDef>): { model: Segment[]; inserts: { name: string; at: Xy }[] } {
  const model: Segment[] = [];
  const inserts: { name: string; at: Xy }[] = [];
  for (const mark of page.marks) {
    if (mark.t === 'rect' || mark.t === 'gap') {
      model.push(...rectSegments(mark.x, mark.y, mark.w, mark.h, page.height, layerOf(mark, 'DEVICE'), mark.t === 'gap' || Boolean(mark.t === 'rect' && mark.dash)));
      if (mark.t === 'gap') {
        model.push({ t: 'text', at: flip({ x: mark.x + mark.w, y: mark.y + mark.h / 2 }, page.height), text: mark.text, height: 10, align: 'end', layer: 'TEXT' });
      }
      continue;
    }
    if (mark.t === 'line') {
      if (mark.sw === 0) continue;
      model.push({
        t: 'line',
        a: flip({ x: mark.x1, y: mark.y1 }, page.height),
        b: flip({ x: mark.x2, y: mark.y2 }, page.height),
        dash: Boolean(mark.dash),
        layer: layerOf(mark, 'WIRE'),
      });
      continue;
    }
    if (mark.t === 'circle') {
      model.push({ t: 'circle', c: flip({ x: mark.cx, y: mark.cy }, page.height), r: mark.r, layer: layerOf(mark, 'DEVICE') });
      continue;
    }
    if (mark.t === 'path') {
      model.push(...pathSegments(mark.d, page.height, layerOf(mark, 'DEVICE'), false));
      continue;
    }
    if (mark.t === 'symbol') {
      const geom = symbolGeometry(mark.name);
      if (!geom) continue;
      const name = blockName(mark.name);
      const box = { x: mark.x, y: mark.y, w: mark.w, h: mark.h };
      const origin = flip({ x: box.x, y: box.y + box.h }, page.height);
      if (!blocks.has(name)) {
        const segments = geom.paths.flatMap((path) => pathSegments(mapSymbolPath(path, geom.viewBox, box), page.height, 'SYMBOL', false)).map((segment) => shift(segment, origin));
        blocks.set(name, { name, segments });
      }
      inserts.push({ name, at: origin });
      continue;
    }
    model.push({
      t: 'text',
      at: flip({ x: mark.x, y: mark.y }, page.height),
      text: mark.text,
      height: mark.size,
      align: mark.anchor,
      layer: 'TEXT',
    });
  }
  return { model, inserts };
}

/**
 * ASCII DXF R2010, UTF-8. Y grows upward. Symbols are blocks.
 * Hebrew is stored as logical Unicode in MTEXT. A CAD font still decides the visual order.
 */
export function renderPanelDxf(
  document: PanelDocument,
  kind: PanelDxfKind = 'set',
  options?: { companyName?: string; date?: string; schedule?: ScheduleQuery },
): string {
  const context = drawingContext(options?.companyName ?? 'הארגון', options?.date);
  const pages: DrawnPage[] = [];
  if (kind === 'set') {
    for (const view of boardsInOrder(document)) {
      for (const item of ['front', 'sld', 'circuits', 'labels'] as const) pages.push(...pagesFor(view, item, context));
      pages.push(...controlPages(view, context), ...schematicPages(view, context), ...assemblyPages(view, context));
      pages.push(...physicalSheetPages(view, context));
      const plate = platePage(view, context);
      const door = doorPage(view, context);
      if (plate) pages.push(plate);
      if (door) pages.push(door);
    }
    pages.push(...pagesFor(document, 'boq', context));
  } else {
    pages.push(...pagesFor(document, kind, context, options?.schedule));
  }
  const printable = kind === 'set' ? omitEmptySheets(pages) : pages;
  const blocks = new Map<string, BlockDef>();
  const sheets = printable.map((page) => collect(page, blocks));
  const layers = ['0', 'FRAME', 'DEVICE', 'WIRE', 'TEXT', 'SYMBOL', 'GAP'];
  let body = '';
  body += '0\nSECTION\n2\nHEADER\n';
  body += pair(9, '$ACADVER') + pair(1, 'AC1024');
  body += pair(9, '$DWGCODEPAGE') + pair(3, 'UTF-8');
  body += pair(9, '$INSUNITS') + pair(70, 0);
  body += '0\nENDSEC\n';
  body += '0\nSECTION\n2\nTABLES\n';
  body += '0\nTABLE\n2\nLTYPE\n70\n2\n';
  body += '0\nLTYPE\n2\nCONTINUOUS\n70\n0\n3\nSolid line\n72\n65\n73\n0\n40\n0.0\n';
  body += '0\nLTYPE\n2\nDASHED\n70\n0\n3\nDashed\n72\n65\n73\n2\n40\n0.75\n49\n0.5\n49\n-0.25\n';
  body += '0\nENDTAB\n';
  body += `0\nTABLE\n2\nLAYER\n70\n${layers.length}\n`;
  for (const layer of layers) {
    body += `0\nLAYER\n2\n${layer}\n70\n0\n62\n7\n6\nCONTINUOUS\n`;
  }
  body += '0\nENDTAB\n0\nENDSEC\n';
  body += '0\nSECTION\n2\nBLOCKS\n';
  for (const block of blocks.values()) {
    body += `0\nBLOCK\n100\nAcDbEntity\n8\n0\n100\nAcDbBlockBegin\n2\n${block.name}\n70\n0\n10\n0.0\n20\n0.0\n3\n${block.name}\n`;
    for (const segment of block.segments) body += entity(segment);
    body += '0\nENDBLK\n100\nAcDbEntity\n8\n0\n100\nAcDbBlockEnd\n';
  }
  body += '0\nENDSEC\n0\nSECTION\n2\nENTITIES\n';
  sheets.forEach((sheet, index) => {
    const offset = index * 2000;
    for (const segment of sheet.model) {
      const moved = shift(segment, { x: -offset, y: 0 });
      body += entity(moved);
    }
    for (const insert of sheet.inserts) {
      body += `0\nINSERT\n100\nAcDbEntity\n8\nSYMBOL\n100\nAcDbBlockReference\n2\n${insert.name}\n10\n${n(insert.at.x + offset)}\n20\n${n(insert.at.y)}\n41\n1.0\n42\n1.0\n`;
    }
  });
  body += '0\nENDSEC\n0\nEOF\n';
  return body;
}
