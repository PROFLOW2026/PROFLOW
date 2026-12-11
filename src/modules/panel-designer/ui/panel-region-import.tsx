'use client';

import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { pdfjs } from 'react-pdf';
import { Button } from '@/components/ui/button';
import { CadEngineClient } from '@/modules/external-storage/ui/cad/pf-cad-v3/cad-engine-client';
import { PDFJS_WORKER_PUBLIC_PATH } from '@/modules/external-storage/ui/pdf-viewer-config';
import { decodeImportedCadText, type CadStyleFont } from '../domain/schedule-cad-text';
import {
  clusterTextTable,
  parseScheduleMatrix,
  SCHEDULE_FIELD_LABELS,
  suggestHeaderMap,
  textsInRect,
  type HeaderMap,
  type ImportedScheduleRow,
  type ScheduleField,
  type TextAnchor,
  type WorldRect,
} from '../domain/schedule-import';

pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_PUBLIC_PATH;

type Anchor = TextAnchor & { readonly style?: string };

function pointOnCanvas(canvas: HTMLCanvasElement, event: PointerEvent<HTMLCanvasElement>, width: number, height: number): { x: number; y: number } | null {
  const box = canvas.getBoundingClientRect();
  if (box.width <= 0 || box.height <= 0) return null;
  return {
    x: ((event.clientX - box.left) / box.width) * width,
    y: ((event.clientY - box.top) / box.height) * height,
  };
}

export function PanelRegionImport({
  onRows,
  onCancel,
}: {
  onRows: (rows: readonly ImportedScheduleRow[], warnings: readonly string[]) => void;
  onCancel: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const geometry = useRef<{ segments: Float32Array; stride: number } | null>(null);
  const [anchors, setAnchors] = useState<Anchor[]>([]);
  const [styles, setStyles] = useState<CadStyleFont[]>([]);
  const [status, setStatus] = useState('בחרו DWG, DXF או PDF וקטורי, ואז סמנו מלבן סביב הטבלה.');
  const [drag, setDrag] = useState<WorldRect | null>(null);
  const [matrix, setMatrix] = useState<string[][] | null>(null);
  const [columnMap, setColumnMap] = useState<HeaderMap>({ columns: {}, name: 'region' });
  const [headerRow, setHeaderRow] = useState(true);
  const [listKind, setListKind] = useState<'circuit' | 'control'>('circuit');
  const [yTol, setYTol] = useState(8);
  const [xGap, setXGap] = useState(40);
  const [origin, setOrigin] = useState<'dwg' | 'pdf'>('dwg');
  const [extent, setExtent] = useState<[number, number, number, number] | null>(null);
  const bounds = useMemo(() => {
    if (anchors.length === 0) return null;
    const xs = anchors.map((item) => item.x);
    const ys = anchors.map((item) => item.y);
    if (extent) {
      xs.push(extent[0], extent[2]);
      ys.push(extent[1], extent[3]);
    }
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const pad = Math.max(20, (maxX - minX) * 0.02);
    return { minX, maxX, minY, maxY, pad, width: Math.max(1, maxX - minX + pad * 2), height: Math.max(1, maxY - minY + pad * 2) };
  }, [anchors, extent]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !bounds) return;
    const width = Math.max(1, Math.floor(canvas.clientWidth || 800));
    const height = Math.max(1, Math.floor(canvas.clientHeight || 288));
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    const scaleX = width / bounds.width;
    const scaleY = height / bounds.height;
    const toX = (x: number) => (x - bounds.minX + bounds.pad) * scaleX;
    const toY = (y: number) => (bounds.maxY - y + bounds.pad) * scaleY;
    const geo = geometry.current;
    if (geo && geo.segments.length >= geo.stride) {
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const stride = Math.max(6, geo.stride);
      const cap = Math.min(geo.segments.length / stride, 120000);
      for (let index = 0; index < cap; index += 1) {
        const base = index * stride;
        ctx.moveTo(toX(geo.segments[base]!), toY(geo.segments[base + 1]!));
        ctx.lineTo(toX(geo.segments[base + 2]!), toY(geo.segments[base + 3]!));
      }
      ctx.stroke();
    }
    ctx.fillStyle = '#0f172a';
    ctx.font = '10px sans-serif';
    for (const item of anchors.slice(0, 2500)) {
      ctx.fillText(item.text.slice(0, 24), toX(item.x), toY(item.y));
    }
    if (drag) {
      const left = toX(Math.min(drag.x0, drag.x1));
      const top = toY(Math.max(drag.y0, drag.y1));
      ctx.fillStyle = 'rgba(37,99,235,0.15)';
      ctx.strokeStyle = 'rgb(37,99,235)';
      ctx.fillRect(left, top, Math.abs(drag.x1 - drag.x0) * scaleX, Math.abs(drag.y1 - drag.y0) * scaleY);
      ctx.strokeRect(left, top, Math.abs(drag.x1 - drag.x0) * scaleX, Math.abs(drag.y1 - drag.y0) * scaleY);
    }
  }, [anchors, bounds, drag]);

  function toWorld(point: { x: number; y: number }): { x: number; y: number } {
    if (!bounds) return point;
    return { x: point.x - bounds.pad + bounds.minX, y: bounds.maxY - (point.y - bounds.pad) };
  }

  async function readPdf(file: File) {
    const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const doc = await task.promise;
    const collected: Anchor[] = [];
    for (let pageNo = 1; pageNo <= doc.numPages; pageNo += 1) {
      const page = await doc.getPage(pageNo);
      const content = await page.getTextContent();
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim() || !('transform' in item)) continue;
        const x = item.transform[4] ?? 0;
        const y = item.transform[5] ?? 0;
        collected.push({ text: item.str, x, y: y - (pageNo - 1) * 4000 });
      }
    }
    geometry.current = null;
    setExtent(null);
    setOrigin('pdf');
    setYTol(4);
    setXGap(16);
    setAnchors(collected);
    setMatrix(null);
    setStatus(collected.length === 0
      ? 'לא נמצא טקסט וקטורי. קובץ סרוק לא מפוענח, ולא נוצרות שורות.'
      : `${collected.length} קטעי טקסט. סמנו את טבלת המעגלים.`);
  }

  async function readCad(file: File) {
    const client = new CadEngineClient();
    try {
      const parsed = await client.parseLocalBytes(file.name, new Uint8Array(await file.arrayBuffer()));
      const texts = (parsed.scene.texts ?? []).filter((item) => item.t?.trim() && item.invisible !== true);
      geometry.current = { segments: parsed.segments, stride: parsed.scene.segmentStride || 8 };
      const box = parsed.scene.contentExtent ?? parsed.scene.robustExtent;
      setExtent(box ? [box[0], box[1], box[2], box[3]] : null);
      setStyles((parsed.scene.textStyleTable ?? []).map((row) => ({ name: row.name, font: row.font, big: row.big })));
      setOrigin('dwg');
      setYTol(8);
      setXGap(40);
      setAnchors(texts.filter((item) => item.t?.trim()).map((item) => ({ text: item.t, x: item.x, y: item.y, style: item.style == null ? undefined : String(item.style) })));
      setMatrix(null);
      setStatus(texts.length === 0 ? 'המנוע לא החזיר טקסט מהקובץ.' : `${texts.length} כתובות. סמנו מלבן סביב רשימת המעגלים.`);
    } finally {
      client.dispose();
    }
  }

  function extract(rect: WorldRect) {
    const picked = textsInRect(anchors, rect);
    const decoded = picked.map((item) => ({
      ...item,
      text: decodeImportedCadText(item.text, item.style, styles),
    }));
    const table = clusterTextTable(decoded, yTol, xGap);
    const suggested = suggestHeaderMap(table[0] ?? []);
    setColumnMap(suggested);
    setHeaderRow(Object.keys(suggested.columns).length > 0);
    setMatrix(table);
    setStatus(table.length === 0 ? 'במלבן אין טקסט. לא נוצרו שורות.' : `${table.length} שורות חולצו. ערכו ואז ייבאו. זו אינה ישות TABLE.`);
  }

  function confirm() {
    if (!matrix || matrix.length === 0) {
      setStatus('אין טבלה לייבוא.');
      return;
    }
    const mapped = Object.keys(columnMap.columns).length > 0;
    const parsed = parseScheduleMatrix(
      headerRow ? matrix.slice(1) : matrix,
      mapped ? columnMap : { columns: { 0: 'circuitNumber', 1: 'description', 2: 'cable' }, name: 'region' },
      origin,
      'region',
    );
    const rows = parsed.rows.map((row) => {
      const raw = `${row.description ?? ''} ${(row.raw ?? []).map((item) => item.raw).join(' ')}`;
      return listKind === 'control' || raw.includes('פיקוד') ? { ...row, listKind: 'control' as const } : row;
    });
    if (rows.length === 0) {
      setStatus('אחרי הפענוח אין שורות מעגל. לא נוצר לוח.');
      return;
    }
    onRows(rows, parsed.warnings);
  }

  return (
    <section className="flex min-w-0 flex-col gap-2 overflow-x-hidden rounded border border-[var(--pf-border)] p-2" data-testid="schedule-region-import">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">ייבוא מאזור בשרטוט</h3>
        <Button type="button" size="sm" variant="secondary" onClick={onCancel}>סגירה</Button>
      </div>
      <label className="inline-flex min-h-11 cursor-pointer items-center rounded border border-[var(--pf-border)] px-3 text-sm">
        DWG, DXF או PDF
        <input
          type="file"
          accept=".dwg,.dxf,.pdf,application/pdf"
          className="sr-only"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            setStatus('קורא את הקובץ…');
            const run = file.name.toLowerCase().endsWith('.pdf') ? readPdf(file) : readCad(file);
            void run.catch((error: unknown) => {
              setAnchors([]);
              setStatus(error instanceof Error ? error.message : 'הקובץ לא נקרא');
            });
          }}
        />
      </label>
      <p className="text-xs" role="status">{status}</p>
      <div className="flex flex-wrap gap-2 text-xs">
        <label>רגישות שורה<input type="number" className="mr-1 w-16 rounded border border-[var(--pf-border)] px-1" value={yTol} onChange={(event) => setYTol(Number(event.target.value))} /></label>
        <label>רווח עמודה<input type="number" className="mr-1 w-16 rounded border border-[var(--pf-border)] px-1" value={xGap} onChange={(event) => setXGap(Number(event.target.value))} /></label>
        <label>יעד
          <select className="mr-1 rounded border border-[var(--pf-border)] px-1" value={listKind} onChange={(event) => setListKind(event.target.value as 'circuit' | 'control')}>
            <option value="circuit">רשימת מעגלים</option>
            <option value="control">רשימת פיקוד</option>
          </select>
        </label>
      </div>
      {bounds ? (
        <canvas
          ref={canvasRef}
          className="h-72 w-full touch-none rounded border border-[var(--pf-border)] bg-[var(--pf-surface)]"
          onPointerDown={(event) => {
            const point = pointOnCanvas(event.currentTarget, event, bounds.width, bounds.height);
            if (!point) return;
            event.currentTarget.setPointerCapture(event.pointerId);
            const world = toWorld(point);
            setDrag({ x0: world.x, y0: world.y, x1: world.x, y1: world.y });
          }}
          onPointerMove={(event) => {
            if (!drag) return;
            const point = pointOnCanvas(event.currentTarget, event, bounds.width, bounds.height);
            if (!point) return;
            const world = toWorld(point);
            setDrag({ ...drag, x1: world.x, y1: world.y });
          }}
          onPointerUp={() => {
            if (drag) extract(drag);
            setDrag(null);
          }}
        />
      ) : null}
      {matrix ? (
        <div className="max-h-64 overflow-auto rounded border border-[var(--pf-border)]">
          <label className="flex items-center gap-1 p-1 text-xs"><input type="checkbox" checked={headerRow} onChange={(event) => setHeaderRow(event.target.checked)} />השורה הראשונה היא כותרת</label>
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                {Array.from({ length: Math.max(1, ...matrix.map((row) => row.length)) }, (_, column) => (
                  <th key={column} className="border border-[var(--pf-border)] p-1">
                    <select
                      aria-label={`מיפוי עמודה ${column + 1}`}
                      className="w-full rounded border border-[var(--pf-border)] px-1 py-1"
                      value={columnMap.columns[column] ?? ''}
                      onChange={(event) => {
                        const field = event.target.value as ScheduleField | '';
                        const columns = { ...columnMap.columns };
                        for (const [key, value] of Object.entries(columns)) {
                          if (value === field) delete columns[Number(key)];
                        }
                        if (field) columns[column] = field;
                        else delete columns[column];
                        setColumnMap({ ...columnMap, columns });
                      }}
                    >
                      <option value="">דילוג</option>
                      {(Object.keys(SCHEDULE_FIELD_LABELS) as ScheduleField[]).map((field) => (
                        <option key={field} value={field}>{SCHEDULE_FIELD_LABELS[field]}</option>
                      ))}
                    </select>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matrix.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, column) => (
                    <td key={column} className="border border-[var(--pf-border)] p-0">
                      <input
                        className="w-full min-w-16 bg-transparent px-1 py-1"
                        value={cell}
                        aria-label={`תא ${rowIndex + 1},${column + 1}`}
                        onChange={(event) => {
                          const next = matrix.map((line) => [...line]);
                          next[rowIndex]![column] = event.target.value;
                          setMatrix(next);
                        }}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {matrix && matrix.length > 0 ? <Button type="button" onClick={confirm}>ייבוא הטבלה שחולצה</Button> : null}
    </section>
  );
}
