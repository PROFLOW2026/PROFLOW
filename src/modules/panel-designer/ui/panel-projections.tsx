'use client';

import type { PanelDocument } from '../domain/types';
import { activeBoard, boqLines, deviceLabel, singleLine } from '../domain/document';
import { symbolByName } from '../domain/library';

export function PanelSingleLine({
  document,
  selectedId,
  onSelect,
  scale = 1,
}: {
  document: PanelDocument;
  selectedId: string | null;
  onSelect: (id: string) => void;
  scale?: number;
}) {
  const graph = singleLine(document);
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  const children = new Map<string, string[]>();
  for (const edge of graph.edges) {
    const list = children.get(edge.fromId) ?? [];
    list.push(edge.toId);
    children.set(edge.fromId, list);
  }
  const roots = graph.nodes.filter((node) => node.kind === 'source');

  function Branch({ id }: { id: string }) {
    const node = byId.get(id);
    if (!node) return null;
    const symbol = node.kind === 'device'
      ? symbolByName(activeBoard(document).devices.find((device) => device.id === node.id)?.libraryItemId ?? '')
      : undefined;
    const kids = children.get(id) ?? [];
    return (
      <div className="flex min-w-0 flex-col gap-2">
        <button
          type="button"
          data-testid={`sld-${node.id}`}
          className={`flex flex-col gap-1 rounded border p-2 text-start ${
            selectedId === node.id ? 'border-[var(--pf-text-brand)]' : 'border-[var(--pf-border)]'
          }`}
          style={{ width: Math.round(144 * scale) }}
          onClick={() => onSelect(node.id)}
        >
          {symbol ? (
            <span
              className="text-[var(--pf-text-primary)] [&_svg]:h-full [&_svg]:w-full"
              style={{ height: Math.round(64 * scale) }}
              dangerouslySetInnerHTML={{ __html: symbol.svg }}
            />
          ) : null}
          <span className="text-xs">{node.label}</span>
        </button>
        {kids.length > 0 ? (
          <div className="flex min-w-0 flex-col gap-2 border-s-2 border-[var(--pf-border-strong)] ps-3">
            {kids.map((kid) => (
              <Branch key={kid} id={kid} />
            ))}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="min-w-0 overflow-auto rounded-lg border border-[var(--pf-border-strong)] p-3" data-testid="panel-sld">
      <div className="flex w-max min-w-full flex-col gap-4">
        {roots.map((node) => (
          <Branch key={node.id} id={node.id} />
        ))}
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
      <ul className="divide-y divide-[var(--pf-border)]">
        {board.circuits.map((circuit) => {
          const devices = board.devices.filter((device) => device.circuitId === circuit.id);
          return (
            <li key={circuit.id} className="flex min-w-0 flex-col gap-1 p-3">
              <div className="font-medium">{circuit.name}</div>
              <div className="flex flex-wrap gap-1">
                {devices.map((device) => (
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
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function PanelBoq({ document, onSelect }: { document: PanelDocument; onSelect: (id: string) => void }) {
  const lines = boqLines(document);
  const board = activeBoard(document);
  return (
    <div className="min-w-0 overflow-auto rounded-lg border border-[var(--pf-border-strong)]" data-testid="panel-boq">
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b border-[var(--pf-border)] text-start">
            <th className="p-2 font-medium">פריט</th>
            <th className="p-2 font-medium">כמות</th>
            <th className="p-2 font-medium">סטטוס</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.key} className="border-b border-[var(--pf-border)]">
              <td className="p-2">
                <button
                  type="button"
                  className="break-words text-start"
                  onClick={() => {
                    const device = board.devices.find((item) => item.libraryItemId === line.libraryItemId && item.rating.amps === line.amps);
                    if (device) onSelect(device.id);
                  }}
                >
                  {line.label}
                </button>
              </td>
              <td className="p-2">{line.quantity}</td>
              <td className="p-2 text-[var(--pf-text-secondary)]">
                {line.verified ? 'מאומת' : 'לא מאומת'}
                {line.widthSource === 'estimated' ? ' · רוחב משוער' : ''}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
