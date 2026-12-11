'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { boardKindLabel, boardKinds, emptyPanelDocument } from '../domain/cabinet';
import { parsePanelDocument } from '../domain/document';
import type { BoardKind, PanelDocument } from '../domain/types';
import type { PanelBoardSummary } from '../application/boards';
import { PanelScheduleWizard, type WizardMode } from './panel-wizard';

export function PanelHome({
  boards,
  projects,
  onOpen,
  onCreate,
  onDuplicate,
  onRename,
  notice,
}: {
  boards: readonly PanelBoardSummary[];
  projects: readonly { id: string; name: string }[];
  onOpen: (id: string) => void;
  onCreate: (document: PanelDocument) => void;
  onDuplicate: (id: string) => void;
  onRename: (id: string, name: string) => void;
  notice: string | null;
}) {
  const [query, setQuery] = useState('');
  const [setup, setSetup] = useState(false);
  const [wizard, setWizard] = useState<WizardMode | null>(null);
  const [name, setName] = useState('לוח חדש');
  const [kind, setKind] = useState<BoardKind>('apartment');
  const [rows, setRows] = useState(3);
  const [modules, setModules] = useState(18);
  const [fields, setFields] = useState(1);
  const [sourceName, setSourceName] = useState('');
  const [projectId, setProjectId] = useState('');
  const shown = useMemo(
    () => boards.filter((board) => board.name.toLowerCase().includes(query.trim().toLowerCase())),
    [boards, query],
  );

  function createEmpty() {
    const project = projects.find((item) => item.id === projectId);
    onCreate(emptyPanelDocument({
      name,
      kind,
      rows,
      modules,
      fields,
      sourceName,
      projectId: project?.id ?? null,
      projectName: project?.name ?? null,
    }));
  }

  return (
    <div className="flex min-w-0 flex-col gap-4 overflow-x-hidden" dir="rtl" data-testid="panel-home">
      <header className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">לוחות חשמל</h1>
          <p className="text-sm text-[var(--pf-text-secondary)]">חמש דרכים לאותו מעצב: לוח ריק, רשימה, תבנית לוח, ייבוא, או כמה לוחות מרשימה אחת.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => { setWizard(null); setSetup(true); }}>לוח ריק</Button>
          <Button type="button" variant="secondary" onClick={() => { setSetup(false); setWizard('schedule'); }}>מרשימת מעגלים</Button>
          <Button type="button" variant="secondary" onClick={() => { setSetup(false); setWizard('template'); }}>תבנית לוח</Button>
          <Button type="button" variant="secondary" onClick={() => { setSetup(false); setWizard('import'); }}>ייבוא קובץ</Button>
          <Button type="button" variant="secondary" onClick={() => { setSetup(false); setWizard('multi'); }}>כמה לוחות מרשימה</Button>
          <label className="inline-flex min-h-11 cursor-pointer items-center rounded border border-[var(--pf-border)] px-3 text-sm">
            ייבוא JSON
            <input
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                void file.text().then((text) => {
                  onCreate(parsePanelDocument(JSON.parse(text)));
                });
              }}
            />
          </label>
        </div>
      </header>
      {notice ? <p className="text-sm" role="status">{notice}</p> : null}
      {wizard ? <PanelScheduleWizard mode={wizard} projects={projects} onCreate={onCreate} onCancel={() => setWizard(null)} /> : null}
      {setup ? (
        <form
          className="grid gap-3 rounded-lg border border-[var(--pf-border)] p-3 lg:grid-cols-[minmax(0,1fr)_220px]"
          onSubmit={(event) => {
            event.preventDefault();
            createEmpty();
          }}
        >
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm">שם
              <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-sm">סוג
              <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={kind} onChange={(event) => setKind(event.target.value as BoardKind)}>
                {boardKinds().map((item) => <option key={item} value={item}>{boardKindLabel(item)}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">שורות
              <input type="number" min={1} max={24} className="rounded border border-[var(--pf-border)] px-2 py-1" value={rows} onChange={(event) => setRows(Number(event.target.value))} />
            </label>
            <label className="flex flex-col gap-1 text-sm">מודולים בשורה
              <input type="number" min={4} max={36} className="rounded border border-[var(--pf-border)] px-2 py-1" value={modules} onChange={(event) => setModules(Number(event.target.value))} />
            </label>
            <label className="flex flex-col gap-1 text-sm">שדות
              <input type="number" min={1} max={8} className="rounded border border-[var(--pf-border)] px-2 py-1" value={fields} onChange={(event) => setFields(Number(event.target.value))} />
            </label>
            <label className="flex flex-col gap-1 text-sm">מקור הזנה
              <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={sourceName} placeholder="אופציונלי" onChange={(event) => setSourceName(event.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-sm sm:col-span-2">פרויקט
              <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
                <option value="">ללא פרויקט</option>
                {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
              </select>
            </label>
          </div>
          <CabinetPreview rows={rows} modules={modules} />
          <div className="flex gap-2 sm:col-span-2">
            <Button type="submit">יצירה</Button>
            <Button type="button" variant="secondary" onClick={() => setSetup(false)}>ביטול</Button>
          </div>
        </form>
      ) : null}
      <input aria-label="חיפוש לוחות" className="max-w-sm rounded border border-[var(--pf-border)] px-2 py-1" value={query} placeholder="חיפוש" onChange={(event) => setQuery(event.target.value)} />
      <ul className="flex flex-col gap-2" data-testid="panel-board-list">
        {shown.length === 0 ? <li className="text-sm text-[var(--pf-text-secondary)]">אין לוחות שמורים להצגה.</li> : null}
        {shown.map((board) => (
          <li key={board.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--pf-border)] p-3">
            <div>
              <div className="font-medium">{board.name}</div>
              <div className="text-xs text-[var(--pf-text-secondary)]">נוצר {formatWhen(board.createdAt)} · עודכן {formatWhen(board.updatedAt)}</div>
            </div>
            <div className="flex flex-wrap gap-1">
              <Button type="button" variant="secondary" size="sm" onClick={() => onOpen(board.id)}>פתיחה</Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => onDuplicate(board.id)}>שכפול</Button>
              <Button type="button" variant="secondary" size="sm" onClick={() => {
                const next = window.prompt('שם הלוח', board.name);
                if (next && next.trim()) onRename(board.id, next.trim());
              }}>שינוי שם</Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function CabinetPreview({ rows, modules }: { rows: number; modules: number }) {
  const safeRows = Math.max(1, Math.min(24, rows || 1));
  const safeModules = Math.max(4, Math.min(36, modules || 4));
  return (
    <div className="rounded border border-[var(--pf-border-strong)] bg-[var(--pf-surface-muted)] p-2" data-testid="cabinet-preview">
      <p className="mb-2 text-xs text-[var(--pf-text-secondary)]">תצוגה מקדימה · {safeRows}×{safeModules}</p>
      <div className="flex flex-col gap-1">
        {Array.from({ length: safeRows }, (_, row) => (
          <div key={row} className="flex gap-px">
            {Array.from({ length: Math.min(safeModules, 24) }, (_, module) => (
              <span key={module} className="h-4 flex-1 rounded-sm bg-[var(--pf-surface)]" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function formatWhen(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString('he-IL');
}
