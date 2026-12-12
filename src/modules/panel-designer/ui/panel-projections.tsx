'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { equipmentLabel } from '../domain/catalog';
import { activeBoard, boqLines, deviceLabel } from '../domain/document';
import { drawingContext, focusDrawing, pageToSvg, singleLinePages } from '../domain/drawing';
import type { PanelDocument } from '../domain/types';

export function PanelSingleLine({
  document,
  selectedId,
  selectedIds,
  companyName = 'הארגון',
  zoom = 1,
  fitHeight = false,
  onSelect,
}: {
  document: PanelDocument;
  selectedId: string | null;
  selectedIds?: readonly string[];
  companyName?: string;
  zoom?: number;
  /** When set, the sheet also shrinks to the pane height. Otherwise it keeps its page height. */
  fitHeight?: boolean;
  onSelect: (id: string, extend: boolean) => void;
}) {
  const pages = useMemo(
    () => singleLinePages(document, drawingContext(companyName)).map(focusDrawing),
    [document, companyName],
  );
  const [sheet, setSheet] = useState(0);
  const [trackedPages, setTrackedPages] = useState(pages);
  if (trackedPages !== pages) {
    setTrackedPages(pages);
    setSheet(0);
  }
  const safeSheet = Math.min(sheet, Math.max(0, pages.length - 1));
  const board = activeBoard(document);
  const chosen = new Set(selectedIds ?? (selectedId ? [selectedId] : []));
  return (
    <div className={`min-w-0 rounded-lg border border-[var(--pf-border-strong)] bg-white p-2 text-black ${fitHeight || zoom > 1 ? 'h-[70vh] min-h-96 overflow-auto' : 'h-auto overflow-x-hidden'}`} data-testid="panel-sld" data-zoom={zoom}>
      {pages.length > 1 ? (
        <div className="mb-1 flex items-center gap-2 text-xs text-[var(--pf-text-secondary)]">
          <button type="button" className="rounded border border-[var(--pf-border)] px-2 py-1" onClick={() => setSheet((value) => Math.max(0, value - 1))}>גיליון קודם</button>
          <span>גיליון {safeSheet + 1} מתוך {pages.length}</span>
          <button type="button" className="rounded border border-[var(--pf-border)] px-2 py-1" onClick={() => setSheet((value) => Math.min(pages.length - 1, value + 1))}>גיליון הבא</button>
        </div>
      ) : null}
      {pages.map((page, index) => (
        <div key={index} hidden={index !== safeSheet}>
        <FitSheet key={index} width={page.width} height={page.height} zoom={zoom} fill={fitHeight}>
          <div dangerouslySetInnerHTML={{ __html: pageToSvg(page) }} />
          {page.hits.map((hit) => {
            const device = board.devices.find((item) => item.id === hit.id);
            return (
              <button
                key={hit.id}
                type="button"
                data-testid={`sld-${hit.id}`}
                className={`absolute bg-transparent ${chosen.has(hit.id) ? 'outline outline-2 outline-[var(--pf-text-brand)]' : ''}`}
                style={{ left: hit.x, top: hit.y, width: hit.w, height: hit.h }}
                onClick={(event) => onSelect(hit.id, event.shiftKey || event.metaKey || event.ctrlKey)}
              >
                <span className="sr-only">{device ? equipmentLabel(device) : ''}</span>
              </button>
            );
          })}
        </FitSheet>
        </div>
      ))}
    </div>
  );
}

export function FitSheet({ width, height, zoom = 1, fill = false, children }: { width: number; height: number; zoom?: number; fill?: boolean; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => {
      const widthFit = node.clientWidth > 8 ? node.clientWidth / width : 1;
      const heightFit = fill && node.clientHeight > 40 ? node.clientHeight / height : widthFit;
      setFit(Math.min(widthFit, heightFit));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width, height, fill]);
  const scale = fit * zoom;
  return (
    <div ref={ref} className={fill ? 'h-full min-h-0 w-full' : 'mb-4 w-full'}>
      <div className="relative" style={{ width: width * scale, height: height * scale }}>
        <div className="absolute top-0 right-0" style={{ width, height, transform: `scale(${scale})`, transformOrigin: 'top right' }}>
          {children}
        </div>
      </div>
    </div>
  );
}

export function PanelCircuits({
  document,
  selectedId,
  onSelect,
}: {
  document: PanelDocument;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const board = activeBoard(document);
  return (
    <div className="min-w-0 overflow-auto rounded-lg border border-[var(--pf-border-strong)]" data-testid="panel-circuits">
      {board.circuits.length === 0 ? (
        <p className="p-4 text-sm text-[var(--pf-text-secondary)]">אין מעגלים. הוסיפו מעגל ושייכו אליו אביזרים.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-[var(--pf-border)] text-start">
              <th className="p-2 font-medium">מעגל</th>
              <th className="p-2 font-medium">תיאור</th>
              <th className="p-2 font-medium">כבל</th>
              <th className="p-2 font-medium">אביזרים</th>
            </tr>
          </thead>
          <tbody>
            {board.circuits.map((circuit) => (
              <tr key={circuit.id} className="border-b border-[var(--pf-border)] align-top">
                <td className="p-2 font-medium">{circuit.name}</td>
                <td className="p-2">{circuit.description || '—'}</td>
                <td className="p-2">{circuit.cable?.trim() || '—'}</td>
                <td className="p-2">
                  <div className="flex flex-wrap gap-1">
                    {board.devices.filter((device) => device.circuitId === circuit.id).map((device) => (
                      <button
                        key={device.id}
                        type="button"
                        className={`min-h-11 rounded border px-2 py-1 text-start text-xs ${selectedId === device.id ? 'border-[var(--pf-text-brand)]' : 'border-[var(--pf-border)]'}`}
                        onClick={() => onSelect(device.id)}
                      >
                        {deviceLabel(device)}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function PanelBoq({ document, onSelect }: { document: PanelDocument; onSelect: (id: string) => void }) {
  const lines = boqLines(document);
  const board = activeBoard(document);
  return (
    <div className="min-w-0 overflow-auto rounded-lg border border-[var(--pf-border-strong)]" data-testid="panel-boq">
      <table className="w-full min-w-[720px] text-sm">
        <thead>
          <tr className="border-b border-[var(--pf-border)] text-start">
            <th className="p-2 font-medium">#</th>
            <th className="p-2 font-medium">תיאור ציוד</th>
            <th className="p-2 font-medium">זרם</th>
            <th className="p-2 font-medium">קטבים</th>
            <th className="p-2 font-medium">אופיין</th>
            <th className="p-2 font-medium">ניתוק</th>
            <th className="p-2 font-medium">כמות</th>
            <th className="p-2 font-medium">סימונים</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line, index) => (
            <tr key={line.key} className="border-b border-[var(--pf-border)]">
              <td className="p-2">{index + 1}</td>
              <td className="p-2">
                <button
                  type="button"
                  className="text-start"
                  onClick={() => {
                    const device = board.devices.find((item) => item.tag === line.tags[0]);
                    if (device) onSelect(device.id);
                  }}
                >
                  {line.label}
                </button>
              </td>
              <td className="p-2">{line.amps ?? '—'}</td>
              <td className="p-2">{line.poles}</td>
              <td className="p-2">{line.curve ?? '—'}</td>
              <td className="p-2">{line.kiloAmps != null ? `${line.kiloAmps}kA` : '—'}</td>
              <td className="p-2">{line.quantity}</td>
              <td className="p-2">{line.tags.join(', ')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="p-2 text-xs text-[var(--pf-text-secondary)]">{document.boards.length > 1 ? 'כתב כמויות לכל הלוחות במסמך. ' : ''}אין מחירי ספק. רוחב מודול משוער ואינו מידת יצרן.</p>
    </div>
  );
}

export function PanelLabels({ document }: { document: PanelDocument }) {
  const board = activeBoard(document);
  const rows = board.devices.filter((device) => device.tag || device.rating.description);
  return (
    <div className="min-w-0 overflow-auto rounded-lg border border-[var(--pf-border-strong)]" data-testid="panel-labels">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-[var(--pf-border)] text-start">
            <th className="p-2 font-medium">סימון</th>
            <th className="p-2 font-medium">טקסט שילוט</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((device) => (
            <tr key={device.id} className="border-b border-[var(--pf-border)]">
              <td className="p-2">{device.tag}</td>
              <td className="p-2">{device.rating.description || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
