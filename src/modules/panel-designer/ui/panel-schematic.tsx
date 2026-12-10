'use client';

import { useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Button } from '@/components/ui/button';
import { activeBoard } from '../domain/document';
import {
  SCHEMATIC_KIND_LABEL,
  SCHEMATIC_SOURCE,
  addSchematicSymbol,
  applySchematicTemplate,
  associateSymbol,
  captureSchematicTemplate,
  connectSymbols,
  createBlankSheet,
  deleteSymbol,
  deleteWire,
  duplicateSheet,
  moveSchematicSymbol,
  setSymbolTerminal,
  setWirePath,
  type SchematicTemplate,
} from '../domain/schematic';
import type { PanelDocument, SchematicKind } from '../domain/types';

const TEMPLATE_KEY = 'exlfy.panel-designer.schematics';
const KINDS = Object.keys(SCHEMATIC_KIND_LABEL) as SchematicKind[];

function readTemplates(): SchematicTemplate[] {
  if (typeof window === 'undefined') return [];
  try {
    const parsed = JSON.parse(window.localStorage.getItem(TEMPLATE_KEY) ?? '[]') as SchematicTemplate[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function PanelSchematic({
  document,
  onApply,
}: {
  document: PanelDocument;
  onApply: (result: { ok: boolean; document: PanelDocument; message?: string }) => void;
}) {
  const board = activeBoard(document);
  const sheets = board.sheets ?? [];
  const [sheetId, setSheetId] = useState(sheets[0]?.id ?? '');
  const [arm, setArm] = useState<string | null>(null);
  const [templates, setTemplates] = useState<SchematicTemplate[]>(() => readTemplates());
  const [live, setLive] = useState<{ id: string; x: number; y: number } | null>(null);
  const symbols = (board.schematic?.symbols ?? []).filter((symbol) => symbol.sheetId === sheetId);
  const wires = (board.schematic?.wires ?? []).filter((wire) => wire.sheetId === sheetId);
  const activeSheet = sheetId || sheets[0]?.id || '';

  function dragSymbol(event: ReactPointerEvent<SVGGElement>, symbolId: string) {
    const svg = event.currentTarget.ownerSVGElement;
    if (!svg) return;
    const matrix = svg.getScreenCTM();
    if (!matrix) return;
    const symbol = symbols.find((item) => item.id === symbolId);
    if (!symbol) return;
    const start = svg.createSVGPoint();
    start.x = event.clientX;
    start.y = event.clientY;
    const origin = start.matrixTransform(matrix.inverse());
    let dx = 0;
    let dy = 0;
    const move = (ev: PointerEvent) => {
      const point = svg.createSVGPoint();
      point.x = ev.clientX;
      point.y = ev.clientY;
      const next = point.matrixTransform(matrix.inverse());
      dx = next.x - origin.x;
      dy = next.y - origin.y;
      setLive({ id: symbolId, x: symbol.x + dx, y: symbol.y + dy });
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setLive(null);
      onApply(moveSchematicSymbol(document, symbolId, symbol.x + dx, symbol.y + dy));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 overflow-x-hidden" data-testid="panel-schematic">
      <p className="text-sm">טיוטה לא מאומתת. זו אינה תוכנית מאושרת. {SCHEMATIC_SOURCE}</p>
      <div className="flex flex-wrap gap-2 text-xs">
        <Button type="button" size="sm" onClick={() => {
          const result = createBlankSheet(document, 'דף פיקוד');
          onApply(result);
          if (result.ok) {
            const created = [...(activeBoard(result.document).sheets ?? [])].reverse()[0];
            if (created) setSheetId(created.id);
          }
        }}>דף פיקוד ריק</Button>
        <label>דף
          <select aria-label="דף פיקוד" className="mr-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)]" value={activeSheet} onChange={(event) => setSheetId(event.target.value)}>
            {sheets.map((sheet) => <option key={sheet.id} value={sheet.id}>{sheet.title}</option>)}
          </select>
        </label>
        {KINDS.map((kind) => (
          <Button key={kind} type="button" variant="secondary" size="sm" disabled={!activeSheet} onClick={() => onApply(addSchematicSymbol(document, activeSheet, kind, 80 + symbols.length * 24, 80))}>
            {SCHEMATIC_KIND_LABEL[kind]}
          </Button>
        ))}
        <Button type="button" variant="secondary" size="sm" disabled={!activeSheet} onClick={() => onApply(duplicateSheet(document, activeSheet))}>שכפול דף</Button>
        <Button type="button" variant="secondary" size="sm" disabled={!activeSheet} onClick={() => {
          const captured = captureSchematicTemplate(document, activeSheet, 'תבנית פיקוד אישית');
          if (!captured) return;
          const next = [...templates, { ...captured, id: `local-${templates.length + 1}` }];
          setTemplates(next);
          window.localStorage.setItem(TEMPLATE_KEY, JSON.stringify(next));
        }}>שמירת תבנית</Button>
        {templates.map((template) => (
          <Button key={template.id} type="button" variant="secondary" size="sm" onClick={() => onApply(applySchematicTemplate(document, template))}>{template.title}</Button>
        ))}
      </div>
      <p className="text-xs text-[var(--pf-text-secondary)]">ייצוא הסט כולל את הדף ב־PDF וב־DXF. ציוד משויך נספר בכתב הכמויות. סימון בלי ציוד אינו שורה.</p>
      <svg viewBox="0 0 900 520" className="h-auto w-full max-w-full border border-[var(--pf-border)] bg-[var(--pf-surface)]" role="img" aria-label="עורך פיקוד">
        {wires.map((wire) => (
          <polyline key={wire.id} points={wire.points.map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke="currentColor" strokeDasharray="5 4" />
        ))}
        {symbols.map((symbol) => (
          <g key={symbol.id} onPointerDown={(event) => {
            if (arm && arm !== symbol.id) {
              onApply(connectSymbols(document, arm, symbol.id));
              setArm(null);
              return;
            }
            dragSymbol(event, symbol.id);
          }} onClick={() => setArm(symbol.id)}>
            <rect x={live?.id === symbol.id ? live.x : symbol.x} y={live?.id === symbol.id ? live.y : symbol.y} width="72" height="36" fill="none" stroke="currentColor" strokeDasharray="4 3" />
            <text x={(live?.id === symbol.id ? live.x : symbol.x) + 4} y={(live?.id === symbol.id ? live.y : symbol.y) + 22} fontSize="12">{symbol.label}</text>
          </g>
        ))}
      </svg>
      {symbols.map((symbol) => (
        <div key={symbol.id} className="flex flex-wrap items-center gap-2 text-xs">
          <span>{symbol.label}</span>
          <label>הדק <input aria-label={`הדק ${symbol.label}`} className="w-24 rounded border border-[var(--pf-border)] px-1" defaultValue={symbol.terminal} onBlur={(event) => onApply(setSymbolTerminal(document, symbol.id, event.target.value))} /></label>
          <label>ציוד
            <select aria-label={`שיוך ${symbol.label}`} className="mr-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)]" value={symbol.deviceId ?? ''} onChange={(event) => onApply(associateSymbol(document, symbol.id, event.target.value || null))}>
              <option value="">בלי ציוד</option>
              {board.devices.map((device) => <option key={device.id} value={device.id}>{device.tag}</option>)}
            </select>
          </label>
          <Button type="button" variant="secondary" size="sm" onClick={() => onApply(deleteSymbol(document, symbol.id))}>מחיקת סימון</Button>
        </div>
      ))}
      {wires.map((wire) => (
        <div key={wire.id} className="flex flex-wrap items-center gap-2 text-xs">
          <span>חיבור</span>
          <Button type="button" variant="secondary" size="sm" onClick={() => {
            const mid = wire.points.length >= 2 ? {
              x: (wire.points[0]!.x + wire.points[1]!.x) / 2,
              y: (wire.points[0]!.y + wire.points[1]!.y) / 2 + 24,
            } : { x: 0, y: 0 };
            onApply(setWirePath(document, wire.id, [wire.points[0]!, mid, ...wire.points.slice(1)], wire.note));
          }}>נקודת שבירה</Button>
          <label>סימון <input aria-label="סימון חיבור" className="w-40 rounded border border-[var(--pf-border)] px-1" defaultValue={wire.note} onBlur={(event) => onApply(setWirePath(document, wire.id, wire.points, event.target.value))} /></label>
          <Button type="button" variant="secondary" size="sm" onClick={() => onApply(deleteWire(document, wire.id))}>מחיקת חיבור</Button>
        </div>
      ))}
    </div>
  );
}
