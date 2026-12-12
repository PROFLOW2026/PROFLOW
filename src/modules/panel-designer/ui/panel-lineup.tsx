'use client';

import type { PanelBoard } from '../domain/types';
import { fieldFrames } from '../domain/physical';

/** Full front from field millimetres. The first field sits on the right. */
export function PanelLineup({
  board,
  activeId = null,
  onSelect,
}: {
  board: PanelBoard;
  activeId?: string | null;
  onSelect?: (sectionId: string | null) => void;
}) {
  const frames = fieldFrames(board);
  const lineup = board.lineup;
  if (!lineup || frames.length === 0) return null;
  return (
    <div className="w-full min-w-0" data-testid="panel-lineup">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        <p className="text-xs text-[var(--pf-text-secondary)]">חזית הלוח · {lineup.widthMm}×{lineup.heightMm}×{lineup.depthMm} מ״מ. מידות שהוגדרו, לא דגם יצרן.</p>
        {onSelect ? <button type="button" className="text-xs underline" data-testid="lineup-all" onClick={() => onSelect(null)}>כל הלוח</button> : null}
      </div>
      <div className="flex w-full min-w-0" dir="rtl">
        {frames.map((frame) => (
          <button
            key={frame.sectionId}
            type="button"
            data-testid={`lineup-field-${frame.sectionId}`}
            className={`min-w-0 border p-1 text-right ${activeId === frame.sectionId ? 'border-[var(--pf-border-strong)] bg-[var(--pf-surface-muted)]' : 'border-[var(--pf-border)] bg-[var(--pf-surface)]'}`}
            style={{ width: `${(frame.wMm / lineup.widthMm) * 100}%`, minHeight: 72 }}
            onClick={() => onSelect?.(frame.sectionId)}
          >
            <div className="truncate text-xs font-medium">{frame.name}</div>
            <div className="truncate text-[10px] text-[var(--pf-text-secondary)]">{frame.wMm}×{frame.hMm}×{frame.dMm}</div>
          </button>
        ))}
      </div>
    </div>
  );
}
