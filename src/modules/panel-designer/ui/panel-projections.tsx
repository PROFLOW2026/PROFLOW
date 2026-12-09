'use client';

import { useMemo } from 'react';
import { familyOf } from '../domain/catalog';
import { activeBoard, boqLines, deviceLabel, singleLine } from '../domain/document';
import type { PanelDocument } from '../domain/types';
import { SingleLineSymbol } from './device-glyph';

export function PanelSingleLine({
  document,
  selectedId,
  onSelect,
}: {
  document: PanelDocument;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const graph = singleLine(document);
  const board = activeBoard(document);
  const layout = useMemo(() => {
    const children = new Map<string, string[]>();
    for (const edge of graph.edges) {
      const list = children.get(edge.fromId) ?? [];
      list.push(edge.toId);
      children.set(edge.fromId, list);
    }
    const x = new Map<string, number>();
    let cursor = 0;
    const walk = (id: string) => {
      const kids = children.get(id) ?? [];
      if (kids.length === 0) {
        x.set(id, cursor);
        cursor += 1;
        return;
      }
      kids.forEach(walk);
      const positions = kids.map((kid) => x.get(kid) ?? 0);
      x.set(id, positions.reduce((sum, value) => sum + value, 0) / positions.length);
    };
    const roots = graph.nodes.filter((node) => node.kind === 'source');
    const starts = roots.length > 0 ? roots : graph.nodes.filter((node) => node.depth <= 1);
    starts.forEach((node) => walk(node.id));
    graph.nodes.forEach((node) => {
      if (!x.has(node.id)) {
        x.set(node.id, cursor);
        cursor += 1;
      }
    });
    return { x, children, width: Math.max(cursor, 1) };
  }, [graph]);

  if (graph.nodes.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--pf-border)] p-6 text-sm text-[var(--pf-text-secondary)]" data-testid="panel-sld">
        הלוח ריק. הוסיפו אביזר והזנה כדי לראות חד־קווי.
      </div>
    );
  }

  const colW = 168;
  const rowH = 92;
  const width = layout.width * colW;
  const height = (Math.max(...graph.nodes.map((node) => node.depth)) + 1) * rowH + 24;

  return (
    <div className="min-w-0 overflow-auto rounded-lg border border-[var(--pf-border-strong)] bg-[var(--pf-surface)] p-3" data-testid="panel-sld">
      <div className="relative" style={{ width, height }}>
        <svg className="absolute inset-0 text-[var(--pf-text-primary)]" width={width} height={height}>
          {graph.edges.map((edge) => {
            const from = graph.nodes.find((node) => node.id === edge.fromId);
            const to = graph.nodes.find((node) => node.id === edge.toId);
            if (!from || !to) return null;
            const x1 = (layout.x.get(from.id) ?? 0) * colW + colW / 2;
            const y1 = from.depth * rowH + 70;
            const x2 = (layout.x.get(to.id) ?? 0) * colW + colW / 2;
            const y2 = to.depth * rowH + 8;
            const mid = (y1 + y2) / 2;
            return (
              <path
                key={`${edge.fromId}-${edge.toId}`}
                d={`M ${x1} ${y1} V ${mid} H ${x2} V ${y2}`}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.25"
              />
            );
          })}
        </svg>
        {graph.nodes.map((node) => {
          const device = board.devices.find((item) => item.id === node.id);
          const family = node.kind === 'source' ? 'source' as const : familyOf(device ?? { libraryItemId: '', poles: 1, rating: { amps: null, curve: null, residualMa: null, kiloAmps: null, description: '' } });
          return (
            <button
              key={node.id}
              type="button"
              data-testid={`sld-${node.id}`}
              className={`absolute flex w-36 flex-col items-center gap-1 rounded border bg-[var(--pf-surface)] p-1 text-center text-[11px] text-[var(--pf-text-primary)] ${
                selectedId === node.id ? 'border-[var(--pf-text-brand)]' : 'border-[var(--pf-border)]'
              }`}
              style={{ left: (layout.x.get(node.id) ?? 0) * colW + 12, top: node.depth * rowH + 8 }}
              onClick={() => onSelect(node.id)}
            >
              <SingleLineSymbol family={family} />
              <span>{node.tag}</span>
              <span className="text-[var(--pf-text-secondary)]">{node.kind === 'device' ? node.label.replace(node.tag, '').trim() : node.label}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-[var(--pf-text-secondary)]">השרטוט מציג רק קישורים שהוגדרו. קו חסר אינו חיבור מאומת.</p>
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
              <th className="p-2 font-medium">אביזרים</th>
            </tr>
          </thead>
          <tbody>
            {board.circuits.map((circuit) => (
              <tr key={circuit.id} className="border-b border-[var(--pf-border)] align-top">
                <td className="p-2 font-medium">{circuit.name}</td>
                <td className="p-2">{circuit.description || '—'}</td>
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
      <p className="p-2 text-xs text-[var(--pf-text-secondary)]">אין מחירי ספק. רוחב מודול משוער ואינו מידת יצרן.</p>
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
