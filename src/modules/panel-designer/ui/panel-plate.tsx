'use client';

import { useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Button } from '@/components/ui/button';
import { activeBoard } from '../domain/document';
import { addDoorDevice, moveDoorDevice } from '../domain/industrial';
import {
  addDuct,
  addPlateDevice,
  geometryReport,
  moveDuct,
  movePlateDevice,
  resizePlateDevice,
  rotatePlateDevice,
  setBusbarBox,
  setDeviceHost,
  setSnap,
} from '../domain/layout';
import { updateActiveBoard } from '../domain/multi-board';
import type { PanelDocument } from '../domain/types';

export function PanelPlate({
  document,
  onApply,
}: {
  document: PanelDocument;
  onApply: (result: { ok: boolean; document: PanelDocument; message?: string }) => void;
}) {
  const board = activeBoard(document);
  const envelope = board.envelope;
  const width = envelope?.widthMm ?? 800;
  const height = envelope?.heightMm ?? 2000;
  const report = geometryReport(board);
  const [size, setSize] = useState({ w: '90', h: '120', d: '70' });
  const [picked, setPicked] = useState<string | null>(null);
  const [live, setLive] = useState<{ id: string; x: number; y: number } | null>(null);
  const laid = board.devices.filter((device) => device.layout);

  function dragBox(event: ReactPointerEvent<SVGElement>, id: string, kind: 'device' | 'duct') {
    const svg = event.currentTarget.ownerSVGElement;
    if (!svg) return;
    const start = svg.createSVGPoint();
    start.x = event.clientX;
    start.y = event.clientY;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const origin = start.matrixTransform(matrix.inverse());
    const base = kind === 'device'
      ? board.devices.find((item) => item.id === id)?.layout
      : board.industrial?.ducts.find((item) => item.id === id);
    if (!base) return;
    let dx = 0;
    let dy = 0;
    const move = (ev: PointerEvent) => {
      const point = svg.createSVGPoint();
      point.x = ev.clientX;
      point.y = ev.clientY;
      const next = point.matrixTransform(matrix.inverse());
      dx = next.x - origin.x;
      dy = next.y - origin.y;
      setLive({ id, x: ('xMm' in base ? base.xMm : 0) + dx, y: ('yMm' in base ? base.yMm : 0) + dy });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setLive(null);
      if (kind === 'device') onApply(movePlateDevice(document, id, base.xMm + dx, base.yMm + dy));
      else onApply(moveDuct(document, id, base.xMm + dx, base.yMm + dy, base.wMm, base.hMm));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 overflow-x-hidden" data-testid="panel-plate">
      <p className="text-sm">{report.summary}</p>
      {report.overlaps.map((line) => <p key={line} className="text-xs">{line}</p>)}
      {report.outside.map((line) => <p key={line} className="text-xs">{line}</p>)}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label>הצמדה
          <select aria-label="הצמדה לרשת" className="mr-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)]" value={board.industrial?.snapMm ?? ''} onChange={(event) => onApply(setSnap(document, event.target.value ? Number(event.target.value) : null))}>
            <option value="">כבויה</option>
            <option value="5">5 מ״מ</option>
            <option value="10">10 מ״מ</option>
            <option value="20">20 מ״מ</option>
          </select>
        </label>
        <label>רוחב <input aria-label="רוחב אביזר" className="w-14 rounded border border-[var(--pf-border)] px-1" value={size.w} onChange={(event) => setSize((state) => ({ ...state, w: event.target.value }))} /></label>
        <label>גובה <input aria-label="גובה אביזר" className="w-14 rounded border border-[var(--pf-border)] px-1" value={size.h} onChange={(event) => setSize((state) => ({ ...state, h: event.target.value }))} /></label>
        <label>עומק <input aria-label="עומק אביזר" className="w-14 rounded border border-[var(--pf-border)] px-1" value={size.d} onChange={(event) => setSize((state) => ({ ...state, d: event.target.value }))} /></label>
        <Button type="button" size="sm" onClick={() => onApply(addPlateDevice(document, {
          libraryItemId: 'plate-generic',
          poles: 1,
          widthModules: 1,
          label: 'אביזר גנרי',
          xMm: 40,
          yMm: 40 + laid.length * 40,
          wMm: Number(size.w),
          hMm: Number(size.h),
          dMm: Number(size.d),
        }))}>אביזר על הפלטה</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => onApply(addDuct(document, { xMm: 20, yMm: 20, wMm: 40, hMm: 200 }))}>תעלת חיווט</Button>
        <Button type="button" variant="secondary" size="sm" disabled={!picked} onClick={() => { if (picked) onApply(setDeviceHost(document, picked, 'plate')); }}>העברה לפלטה</Button>
        <Button type="button" variant="secondary" size="sm" disabled={!picked} onClick={() => { if (picked) onApply(setDeviceHost(document, picked, 'din')); }}>החזרה למסילה</Button>
        <Button type="button" variant="secondary" size="sm" disabled={!picked} onClick={() => { if (picked) onApply(rotatePlateDevice(document, picked)); }}>סיבוב</Button>
        <Button type="button" variant="secondary" size="sm" disabled={!picked} onClick={() => { if (picked) onApply(resizePlateDevice(document, picked, Number(size.w), Number(size.h), Number(size.d))); }}>עדכון מידה</Button>
        {envelope ? <Button type="button" variant="secondary" size="sm" onClick={() => onApply({ ok: true, document: updateActiveBoard(document, { envelope: addDoorDevice(envelope, 'אביזר דלת') }) })}>אביזר דלת</Button> : null}
      </div>
      <label className="text-xs">אביזר קיים
        <select aria-label="אביזר להצבה" className="mr-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)]" value={picked ?? ''} onChange={(event) => setPicked(event.target.value || null)}>
          <option value="">בחירה</option>
          {board.devices.map((device) => <option key={device.id} value={device.id}>{device.tag} · {device.layout?.host === 'plate' ? 'פלטה' : 'מסילה'}</option>)}
        </select>
      </label>
      {board.busbars.map((bar) => (
        <Button key={bar.id} type="button" variant="secondary" size="sm" onClick={() => onApply(setBusbarBox(document, bar.id, { xMm: 30, yMm: height - 80, wMm: width - 60, hMm: 30, depthMm: 20 }))}>
          מיקום {bar.name}
        </Button>
      ))}
      {(envelope?.doorDevices ?? []).map((device) => (
        <label key={device.id} className="text-xs">הזזת {device.label}
          <input aria-label={`דלת ${device.label}`} className="w-16 rounded border border-[var(--pf-border)] px-1" defaultValue={device.xMm} onBlur={(event) => {
            if (!envelope) return;
            onApply({ ok: true, document: updateActiveBoard(document, { envelope: moveDoorDevice(envelope, device.id, Number(event.target.value), device.yMm) }) });
          }} />
        </label>
      ))}
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full max-w-full border border-[var(--pf-border)] bg-[var(--pf-surface)]" role="img" aria-label="פלטת הרכבה">
        <rect x="0" y="0" width={width} height={height} fill="none" stroke="currentColor" />
        {(board.industrial?.ducts ?? []).map((duct) => (
          <rect key={duct.id} x={live?.id === duct.id ? live.x : duct.xMm} y={live?.id === duct.id ? live.y : duct.yMm} width={duct.wMm} height={duct.hMm} fill="none" stroke="currentColor" strokeDasharray="6 4" onPointerDown={(event) => dragBox(event, duct.id, 'duct')} />
        ))}
        {board.busbars.filter((bar) => bar.xMm != null && bar.wMm != null && bar.hMm != null).map((bar) => (
          <rect key={bar.id} x={bar.xMm} y={bar.yMm} width={bar.wMm} height={bar.hMm} fill="none" stroke="currentColor" />
        ))}
        {laid.map((device) => {
          const layout = device.layout!;
          const swapped = layout.rotation === 90 || layout.rotation === 270;
          const x = live?.id === device.id ? live.x : layout.xMm;
          const y = live?.id === device.id ? live.y : layout.yMm;
          return (
            <g key={device.id} onPointerDown={(event) => { setPicked(device.id); dragBox(event, device.id, 'device'); }}>
              <rect x={x} y={y} width={swapped ? layout.hMm : layout.wMm} height={swapped ? layout.wMm : layout.hMm} fill="none" stroke="currentColor" strokeWidth={picked === device.id ? 3 : 1} />
              <text x={x + 4} y={y + 14} fontSize="12">{device.tag}</text>
            </g>
          );
        })}
      </svg>
      <p className="text-xs text-[var(--pf-text-secondary)]">המידות משוערות. גרירה מזיזה במילימטרים. חפיפה כאן אינה אישור תקן. אביזר על הפלטה נספר בכתב הכמויות ואינו תופס מודול במסילה.</p>
    </div>
  );
}
