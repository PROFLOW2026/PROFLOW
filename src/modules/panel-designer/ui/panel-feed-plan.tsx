'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  addOperatingScenario,
  addPowerLink,
  addSource,
  setActiveScenario,
  structuralIssues,
  type CommandResult,
} from '../domain/document';
import { addBoardScenarioFeed } from '../domain/multi-board';
import { linkClosed } from '../domain/scenarios';
import type { PanelDocument, SourceKind } from '../domain/types';

const KINDS: readonly { id: SourceKind; label: string }[] = [
  { id: 'grid', label: 'רשת' },
  { id: 'generator', label: 'גנרטור' },
  { id: 'solar', label: 'סולארי' },
  { id: 'transformer', label: 'שנאי' },
  { id: 'ups', label: 'אל־פסק' },
  { id: 'storage', label: 'אגירה' },
  { id: 'board', label: 'לוח' },
  { id: 'other', label: 'אחר' },
];

export function PanelFeedPlan({
  document,
  onApply,
}: {
  document: PanelDocument;
  onApply: (result: CommandResult) => void;
}) {
  const board = document.boards.find((item) => item.id === document.activeBoardId) ?? document.boards[0];
  const [sourceName, setSourceName] = useState('');
  const [kind, setKind] = useState<SourceKind>('generator');
  const [scenarioName, setScenarioName] = useState('רשת');
  if (!board) return null;
  const issues = structuralIssues(document).filter((issue) => issue.code === 'source-tie' || issue.code === 'cycle');
  const scenarioId = board.activeScenarioId ?? null;

  return (
    <div className="flex min-w-0 flex-col gap-2 text-xs" data-testid="feed-plan">
      <p className="text-[var(--pf-text-secondary)]">קשרי ההזנה נשמרים במקום אחד. אין חיבור מקביל כברירת מחדל. מצב המפסק נגזר מהתרחיש שנבחר.</p>
      <ul className="flex flex-col gap-1">
        {document.sources.map((source) => (
          <li key={source.id}>{source.name} · {KINDS.find((item) => item.id === source.kind)?.label ?? source.kind} · {source.role === 'downstream' || source.kind === 'ups' ? 'מוזן ממערכת' : 'מקור עצמאי'}</li>
        ))}
      </ul>
      <div className="flex flex-wrap items-end gap-1">
        <label>מקור<input className="w-28 rounded border border-[var(--pf-border)] px-1" value={sourceName} onChange={(event) => setSourceName(event.target.value)} /></label>
        <label>סוג
          <select className="rounded border border-[var(--pf-border)] px-1" value={kind} onChange={(event) => setKind(event.target.value as SourceKind)}>
            {KINDS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
          </select>
        </label>
        <Button type="button" size="sm" onClick={() => onApply(addSource(document, { name: sourceName, kind }))}>הוספת מקור</Button>
      </div>
      <div className="flex flex-wrap items-end gap-1">
        <label>תרחיש<input className="w-28 rounded border border-[var(--pf-border)] px-1" value={scenarioName} onChange={(event) => setScenarioName(event.target.value)} /></label>
        <Button type="button" size="sm" variant="secondary" onClick={() => onApply(addOperatingScenario(document, scenarioName))}>הוספת תרחיש</Button>
        <label>פעיל
          <select className="rounded border border-[var(--pf-border)] px-1" value={scenarioId ?? ''} onChange={(event) => onApply(setActiveScenario(document, event.target.value || null))}>
            <option value="">קשרים קבועים</option>
            {(board.scenarios ?? []).map((scenario) => <option key={scenario.id} value={scenario.id}>{scenario.name}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-1">
        <label>מ
          <select className="max-w-40 rounded border border-[var(--pf-border)] px-1" id="feed-from" defaultValue={document.sources[0]?.id ?? ''}>
            {document.sources.map((source) => <option key={source.id} value={`source:${source.id}`}>{source.name}</option>)}
            {board.busbars.map((bar) => <option key={bar.id} value={`busbar:${bar.id}`}>{bar.name}</option>)}
            {board.devices.map((device) => <option key={device.id} value={`device:${device.id}`}>{device.tag}</option>)}
          </select>
        </label>
        <label>אל
          <select className="max-w-40 rounded border border-[var(--pf-border)] px-1" id="feed-to" defaultValue="">
            {board.busbars.map((bar) => <option key={bar.id} value={`busbar:${bar.id}`}>{bar.name}</option>)}
            {board.devices.map((device) => <option key={device.id} value={`device:${device.id}`}>{device.tag}</option>)}
          </select>
        </label>
        <label>פתח
          <select className="rounded border border-[var(--pf-border)] px-1" id="feed-port" defaultValue="">
            <option value="">הזנה</option>
            <option value="in">כניסה</option>
            <option value="out">יציאה</option>
          </select>
        </label>
        <label className="flex items-center gap-1"><input id="feed-scenario-only" type="checkbox" />רק בתרחיש הפעיל</label>
        <Button type="button" size="sm" onClick={() => {
          const from = (window.document.getElementById('feed-from') as HTMLSelectElement | null)?.value ?? '';
          const to = (window.document.getElementById('feed-to') as HTMLSelectElement | null)?.value ?? '';
          const port = (window.document.getElementById('feed-port') as HTMLSelectElement | null)?.value;
          const only = (window.document.getElementById('feed-scenario-only') as HTMLInputElement | null)?.checked;
          const [fromKind, fromId] = from.split(':') as ['source' | 'device' | 'busbar', string];
          const [targetKind, toId] = to.split(':') as ['device' | 'busbar', string];
          if (!fromId || !toId || !fromKind || !targetKind) return;
          onApply(addPowerLink(document, {
            fromId,
            fromKind,
            toId,
            targetKind,
            port: port === 'in' || port === 'out' ? port : null,
            scenarioIds: only && scenarioId ? [scenarioId] : null,
          }));
        }}>הוספת קשר</Button>
      </div>
      <ul className="flex flex-col gap-1">
        {board.links.filter((link) => link.role === 'power').map((link) => {
          const from = document.sources.find((source) => source.id === link.fromId)?.name
            ?? board.devices.find((device) => device.id === link.fromId)?.tag
            ?? board.busbars.find((bar) => bar.id === link.fromId)?.name
            ?? 'מקור';
          const toId = link.targetKind === 'busbar' ? link.toBusbarId : link.toDeviceId;
          const to = board.devices.find((device) => device.id === toId)?.tag
            ?? board.busbars.find((bar) => bar.id === toId)?.name
            ?? 'יעד';
          const closed = linkClosed(link, scenarioId);
          return <li key={link.id}>{from} → {to} · {link.port === 'in' ? 'כניסה' : link.port === 'out' ? 'יציאה' : 'הזנה'} · {closed ? 'סגור' : 'פתוח'}</li>;
        })}
      </ul>
      {document.boards.length > 1 ? (
        <div className="flex flex-wrap items-end gap-1">
          <label>הזנה מלוח בתרחיש
            <select className="rounded border border-[var(--pf-border)] px-1" id="board-feed-from" defaultValue="">
              {document.boards.filter((item) => item.id !== board.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <Button type="button" size="sm" variant="secondary" onClick={() => {
            const fromBoardId = (window.document.getElementById('board-feed-from') as HTMLSelectElement | null)?.value ?? '';
            if (fromBoardId) onApply(addBoardScenarioFeed(document, board.id, fromBoardId, scenarioId ? [scenarioId] : null));
          }}>הוספת הזנת לוח</Button>
        </div>
      ) : null}
      {issues.map((issue) => <p key={issue.message} role="status">{issue.message}</p>)}
    </div>
  );
}
