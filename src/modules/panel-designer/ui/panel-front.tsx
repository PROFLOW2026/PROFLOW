'use client';

import { useEffect, useRef, useState } from 'react';
import type { PanelDevice, PanelRail } from '../domain/types';
import { DeviceFaceFor } from './device-glyph';
import { fittedFrontMetrics, type FrontFit } from './front-fit';

export function PanelFront({
  devices,
  rails,
  selectedId,
  selectedIds,
  zoom,
  fit = 'natural',
  armedId,
  dragWidth,
  dragDeviceId,
  onSelect,
  onSelectMany,
  onDropItem,
  onMoveDevice,
  onArmSlot,
}: {
  devices: readonly PanelDevice[];
  rails: readonly PanelRail[];
  selectedId: string | null;
  selectedIds?: readonly string[];
  zoom: number;
  fit?: FrontFit;
  armedId: string | null;
  dragWidth: number;
  dragDeviceId: string | null;
  onSelect: (id: string, extend: boolean) => void;
  onSelectMany?: (ids: readonly string[], extend: boolean) => void;
  onDropItem: (railId: string, moduleIndex: number, libraryItemId: string, width: number) => void;
  onMoveDevice: (deviceId: string, railId: string, moduleIndex: number) => void;
  onArmSlot: (railId: string, moduleIndex: number) => void;
}) {
  const railDevices = devices.filter((device) => device.layout?.host !== 'plate');
  const hostRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const chosen = new Set(selectedIds ?? (selectedId ? [selectedId] : []));
  const [ghost, setGhost] = useState<{ railId: string; index: number; width: number; ok: boolean } | null>(null);
  const [band, setBand] = useState<{ railId: string; left: number; width: number } | null>(null);
  const widest = Math.max(...rails.map((rail) => rail.modules), 1);
  const metrics = fittedFrontMetrics(box, widest, Math.max(1, rails.length), zoom, fit);
  const modulePx = metrics.modulePx;

  useEffect(() => {
    const node = hostRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    const measure = () => setBox({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  function slotOf(rail: PanelRail, clientX: number, rect: DOMRect, width: number) {
    const fromRight = rect.right - clientX;
    const index = Math.max(0, Math.min(rail.modules - width, Math.floor(fromRight / modulePx)));
    const free = !railDevices.some((device) => {
      if (device.id === dragDeviceId || device.railId !== rail.id) return false;
      return index < device.moduleIndex + device.widthModules && device.moduleIndex < index + width;
    });
    return { index, ok: free };
  }

  function selectAcross(rail: PanelRail, rect: DOMRect, left: number, right: number, extend: boolean) {
    const ids = railDevices.filter((device) => device.railId === rail.id).filter((device) => {
      const deviceRight = rect.right - device.moduleIndex * modulePx;
      const deviceLeft = deviceRight - device.widthModules * modulePx;
      return deviceLeft < right && deviceRight > left;
    }).map((device) => device.id);
    if (ids.length > 0) onSelectMany?.(ids, extend);
  }

  return (
    <div
      ref={hostRef}
      className={`w-full rounded-lg border border-[var(--pf-border-strong)] bg-[var(--pf-surface-muted)] p-2 ${fit === 'window' || zoom > 1 ? 'h-[70vh] min-h-96 overflow-auto' : 'h-auto overflow-x-hidden'}`}
      data-testid="panel-front"
      data-zoom={zoom}
      data-fit={fit}
    >
      <div className="mx-auto flex w-max max-w-full flex-col gap-2">
        {rails.map((rail) => (
          <div key={rail.id} className="flex flex-col gap-1">
            <div className="flex justify-between text-xs text-[var(--pf-text-secondary)]">
              <span>מסילה {rail.order + 1}</span>
              <span>{Math.max(0, rail.modules - railDevices.filter((device) => device.railId === rail.id).reduce((sum, device) => sum + device.widthModules, 0))} פנויים מתוך {rail.modules}</span>
            </div>
            <div
              className="relative rounded border border-[var(--pf-border)] bg-[var(--pf-surface-muted)]"
              data-testid="panel-rail"
              data-modules={rail.modules}
              style={{ width: rail.modules * modulePx, height: metrics.railPx }}
              onDragOver={(event) => {
                event.preventDefault();
                const width = dragWidth || 1;
                const rect = event.currentTarget.getBoundingClientRect();
                const slot = slotOf(rail, event.clientX, rect, width);
                setGhost({ railId: rail.id, index: slot.index, width, ok: slot.ok });
              }}
              onDragLeave={() => setGhost((current) => (current?.railId === rail.id ? null : current))}
              onDrop={(event) => {
                event.preventDefault();
                const width = Number(event.dataTransfer.getData('text/panel-width') || '1') || 1;
                const rect = event.currentTarget.getBoundingClientRect();
                const slot = slotOf(rail, event.clientX, rect, width);
                const moving = event.dataTransfer.getData('text/panel-move');
                const libraryItemId = event.dataTransfer.getData('text/panel-symbol');
                setGhost(null);
                if (moving) onMoveDevice(moving, rail.id, slot.index);
                else if (libraryItemId) onDropItem(rail.id, slot.index, libraryItemId, width);
              }}
              onClick={(event) => {
                if (!armedId || (event.target as HTMLElement).closest('button')) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const index = Math.max(0, Math.min(rail.modules - 1, Math.floor((rect.right - event.clientX) / modulePx)));
                onArmSlot(rail.id, index);
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
                const railBox = event.currentTarget.getBoundingClientRect();
                const startX = event.clientX;
                const move = (ev: PointerEvent) => {
                  const left = Math.min(startX, ev.clientX);
                  setBand({ railId: rail.id, left: left - railBox.left, width: Math.abs(ev.clientX - startX) });
                };
                const up = (ev: PointerEvent) => {
                  window.removeEventListener('pointermove', move);
                  window.removeEventListener('pointerup', up);
                  setBand(null);
                  const left = Math.min(startX, ev.clientX);
                  const right = Math.max(startX, ev.clientX);
                  if (right - left < 8) return;
                  selectAcross(rail, railBox, left, right, ev.shiftKey || ev.metaKey || ev.ctrlKey);
                };
                window.addEventListener('pointermove', move);
                window.addEventListener('pointerup', up);
              }}
            >
              <span className="pointer-events-none absolute inset-x-1 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-[var(--pf-border-strong)]" />
              {Array.from({ length: rail.modules }, (_, slot) => {
                const taken = railDevices.some((device) => device.railId === rail.id && slot >= device.moduleIndex && slot < device.moduleIndex + device.widthModules);
                return (
                  <span
                    key={slot}
                    data-slot={slot + 1}
                    className="pointer-events-none absolute top-0 h-full border-s border-[var(--pf-border)]"
                    style={{ insetInlineStart: slot * modulePx, width: modulePx }}
                  >
                    {taken || modulePx < 16 ? null : <span className="absolute top-0.5 text-[10px] text-[var(--pf-text-secondary)]" style={{ insetInlineStart: 2 }}>{slot + 1}</span>}
                  </span>
                );
              })}
              {ghost?.railId === rail.id ? (
                <div
                  className={`pointer-events-none absolute top-1 rounded border-2 border-dashed ${ghost.ok ? 'border-[var(--pf-text-brand)] bg-[var(--pf-status-info-bg)]' : 'border-[var(--pf-status-danger-fg)] bg-[var(--pf-status-danger-bg)]'}`}
                  style={{ width: ghost.width * modulePx - 4, height: metrics.railPx - 8, insetInlineStart: ghost.index * modulePx + 2 }}
                />
              ) : null}
              {band?.railId === rail.id ? (
                <div
                  className="pointer-events-none absolute top-0 h-full border border-[var(--pf-text-brand)] bg-[var(--pf-status-info-bg)] opacity-60"
                  style={{ left: band.left, width: band.width }}
                />
              ) : null}
              {railDevices
                .filter((device) => device.railId === rail.id)
                .map((device) => (
                  <button
                    key={device.id}
                    type="button"
                    draggable
                    data-testid={`device-${device.id}`}
                    className={`absolute top-1 overflow-hidden rounded bg-[var(--pf-surface)] text-[var(--pf-text-primary)] ${
                      chosen.has(device.id) ? 'ring-2 ring-[var(--pf-text-brand)]' : ''
                    }`}
                    style={{
                      width: device.widthModules * modulePx - 4,
                      height: metrics.railPx - 8,
                      insetInlineStart: device.moduleIndex * modulePx + 2,
                    }}
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelect(device.id, event.shiftKey || event.metaKey || event.ctrlKey);
                    }}
                    onDragStart={(event) => {
                      event.dataTransfer.setData('text/panel-move', device.id);
                      event.dataTransfer.setData('text/panel-width', String(device.widthModules));
                      event.dataTransfer.effectAllowed = 'move';
                    }}
                  >
                    <DeviceFaceFor device={device} />
                  </button>
                ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
