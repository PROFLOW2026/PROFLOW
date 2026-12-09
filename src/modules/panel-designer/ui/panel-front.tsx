'use client';

import type { PanelDevice } from '../domain/types';
import { symbolByName } from '../domain/library';

const MODULE_PX = 44;

export function PanelFront({
  devices,
  rails,
  selectedId,
  scale,
  onSelect,
  onDropItem,
}: {
  devices: readonly PanelDevice[];
  rails: readonly { id: string; modules: number; order: number }[];
  selectedId: string | null;
  scale: number;
  onSelect: (id: string) => void;
  onDropItem: (railId: string, moduleIndex: number, libraryItemId: string) => void;
}) {
  const modulePx = MODULE_PX * scale;
  return (
    <div className="min-w-0 overflow-auto rounded-lg border border-[var(--pf-border-strong)] bg-[var(--pf-surface-sunken)] p-3" data-testid="panel-front">
      <div className="mx-auto flex w-max max-w-none flex-col gap-3 rounded-md bg-[var(--pf-surface)] p-3 shadow-sm">
        {rails.map((rail) => (
          <div key={rail.id} className="flex min-w-0 flex-col gap-1">
            <div className="text-xs text-[var(--pf-text-secondary)]">מסילה {rail.order + 1}</div>
            <div
              className="relative flex h-24 rounded border border-[var(--pf-border)] bg-[var(--pf-surface-sunken)]"
              style={{ width: rail.modules * modulePx }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const libraryItemId = event.dataTransfer.getData('text/panel-symbol');
                if (!libraryItemId) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const fromRight = rect.right - event.clientX;
                const index = Math.max(0, Math.min(rail.modules - 1, Math.floor(fromRight / modulePx)));
                onDropItem(rail.id, index, libraryItemId);
              }}
            >
              {devices
                .filter((device) => device.railId === rail.id)
                .map((device) => (
                  <button
                    key={device.id}
                    type="button"
                    data-testid={`device-${device.id}`}
                    className={`absolute top-2 flex h-20 flex-col justify-between overflow-hidden rounded border px-1 text-start ${
                      selectedId === device.id
                        ? 'border-[var(--pf-text-brand)] bg-[var(--pf-status-info-bg)]'
                        : 'border-[var(--pf-border-strong)] bg-[var(--pf-surface)]'
                    }`}
                    style={{
                      width: device.widthModules * modulePx - 4,
                      insetInlineStart: device.moduleIndex * modulePx + 2,
                    }}
                    onClick={() => onSelect(device.id)}
                  >
                    <span className="truncate text-xs font-semibold">{device.tag}</span>
                    <span className="truncate text-[10px]">{device.rating.description || symbolByName(device.libraryItemId)?.name}</span>
                    <span className="truncate text-[10px] text-[var(--pf-text-secondary)]">
                      {device.poles}P {device.rating.curve ?? ''}
                      {device.rating.amps ?? '—'}A
                      {device.widthSource === 'estimated' ? ' · רוחב משוער' : ''}
                    </span>
                  </button>
                ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
