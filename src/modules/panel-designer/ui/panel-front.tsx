'use client';

import { useState } from 'react';
import type { PanelDevice, PanelRail } from '../domain/types';
import { DeviceFaceFor } from './device-glyph';

const MODULE_PX = 52;

export function PanelFront({
  devices,
  rails,
  selectedId,
  selectedIds,
  scale,
  armedId,
  dragWidth,
  dragDeviceId,
  onSelect,
  onDropItem,
  onMoveDevice,
  onArmSlot,
}: {
  devices: readonly PanelDevice[];
  rails: readonly PanelRail[];
  selectedId: string | null;
  selectedIds?: readonly string[];
  scale: number;
  armedId: string | null;
  dragWidth: number;
  dragDeviceId: string | null;
  onSelect: (id: string, extend: boolean) => void;
  onDropItem: (railId: string, moduleIndex: number, libraryItemId: string, width: number) => void;
  onMoveDevice: (deviceId: string, railId: string, moduleIndex: number) => void;
  onArmSlot: (railId: string, moduleIndex: number) => void;
}) {
  const modulePx = MODULE_PX * scale;
  const chosen = new Set(selectedIds ?? (selectedId ? [selectedId] : []));
  const [ghost, setGhost] = useState<{ railId: string; index: number; width: number; ok: boolean } | null>(null);

  function slotOf(rail: PanelRail, clientX: number, rect: DOMRect, width: number) {
    const fromRight = rect.right - clientX;
    const index = Math.max(0, Math.min(rail.modules - width, Math.floor(fromRight / modulePx)));
    const free = !devices.some((device) => {
      if (device.id === dragDeviceId || device.railId !== rail.id) return false;
      return index < device.moduleIndex + device.widthModules && device.moduleIndex < index + width;
    });
    return { index, ok: free };
  }

  return (
    <div className="min-w-0 overflow-auto rounded-lg border border-[var(--pf-border-strong)] bg-[var(--pf-surface-muted)] p-3" data-testid="panel-front">
      <div className="mx-auto flex w-max max-w-none flex-col gap-4 rounded-md border border-[var(--pf-border)] bg-[var(--pf-surface)] p-4 shadow-sm">
        {rails.map((rail) => (
          <div key={rail.id} className="flex min-w-0 flex-col gap-1">
            <div className="flex justify-between text-xs text-[var(--pf-text-secondary)]">
              <span>מסילה {rail.order + 1}</span>
              <span>{Math.max(0, rail.modules - devices.filter((device) => device.railId === rail.id).reduce((sum, device) => sum + device.widthModules, 0))} פנויים מתוך {rail.modules}</span>
            </div>
            <div
              className="relative h-28 rounded border border-[var(--pf-border)] bg-[var(--pf-surface-muted)]"
              style={{ width: rail.modules * modulePx }}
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
                if (!armedId) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const index = Math.max(0, Math.min(rail.modules - 1, Math.floor((rect.right - event.clientX) / modulePx)));
                onArmSlot(rail.id, index);
              }}
            >
              {Array.from({ length: rail.modules }, (_, slot) => {
                const taken = devices.some((device) => device.railId === rail.id && slot >= device.moduleIndex && slot < device.moduleIndex + device.widthModules);
                return (
                  <span
                    key={slot}
                    className="pointer-events-none absolute top-0 h-full border-s border-[var(--pf-border)]"
                    style={{ insetInlineStart: slot * modulePx, width: modulePx }}
                  >
                    {taken ? null : <span className="absolute top-0.5 text-[10px] text-[var(--pf-text-secondary)]" style={{ insetInlineStart: 4 }}>{slot + 1}</span>}
                  </span>
                );
              })}
              {ghost?.railId === rail.id ? (
                <div
                  className={`pointer-events-none absolute top-2 h-24 rounded border-2 border-dashed ${ghost.ok ? 'border-[var(--pf-text-brand)] bg-[var(--pf-status-info-bg)]' : 'border-[var(--pf-status-danger-fg)] bg-[var(--pf-status-danger-bg)]'}`}
                  style={{ width: ghost.width * modulePx - 4, insetInlineStart: ghost.index * modulePx + 2 }}
                />
              ) : null}
              {devices
                .filter((device) => device.railId === rail.id)
                .map((device) => (
                  <button
                    key={device.id}
                    type="button"
                    draggable
                    data-testid={`device-${device.id}`}
                    className={`absolute top-2 h-24 overflow-hidden rounded text-[var(--pf-text-primary)] ${
                      chosen.has(device.id) ? 'ring-2 ring-[var(--pf-text-brand)]' : ''
                    }`}
                    style={{
                      width: device.widthModules * modulePx - 4,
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
