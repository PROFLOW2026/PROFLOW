'use client';

import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { readyCircuits } from '../domain/circuit-library';
import { renderPanelDxf, type PanelDxfKind } from '../domain/dxf';
import { activeBoard, deleteCircuit, duplicateCircuit } from '../domain/document';
import { selectBoard, setBoardFeed } from '../domain/multi-board';
import {
  addScheduleRow,
  applyReserve,
  commitScheduleBuild,
  fillMissingNumbers,
  importAcrossBoards,
  moveScheduleRow,
  numberBySection,
  patchScheduleCircuit,
  previewScheduleBuild,
  rowsFromImport,
  type ScheduleBuildMode,
} from '../domain/schedule';
import { scheduleTable, type ScheduleExportKind, type ScheduleQuery } from '../domain/schedule-lists';
import { exportPanelPdfAction } from '../application/actions';
import { renderScheduleXlsx } from '../domain/schedule-workbook';
import {
  exportBrowserBackup,
  IMPORT_PROFILE_KEY,
  PANEL_TEMPLATE_KEY,
  parseDelimited,
  parseScheduleMatrix,
  readBrowserBackup,
  suggestHeaderMap,
} from '../domain/schedule-import';
import type { PanelCircuit, PanelDocument } from '../domain/types';
import { PanelFileImport } from './panel-file-import';
import { PanelRegionImport } from './panel-region-import';

type GroupField = 'cable' | 'amps' | 'sectionId' | 'phase' | 'poles' | 'curve' | 'kiloAmps' | 'templateId' | 'reserve';
const ROW_HEIGHT = 40;

const inputClass = 'w-full min-w-0 rounded border border-[var(--pf-border)] bg-transparent px-1 py-1 text-sm';

export function PanelSchedule({
  document,
  onApply,
  onNotice,
}: {
  document: PanelDocument;
  onApply: (result: { ok: boolean; document: PanelDocument; message?: string }) => void;
  onNotice?: (text: string) => void;
}) {
  const board = activeBoard(document);
  const templates = useMemo(() => readyCircuits(), []);
  const [selected, setSelected] = useState<string | null>(board.circuits[0]?.id ?? null);
  const [checked, setChecked] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<'stored' | 'number' | 'description'>('stored');
  const [copies, setCopies] = useState(1);
  const [previewMode, setPreviewMode] = useState<ScheduleBuildMode | null>(null);
  const [groupField, setGroupField] = useState<GroupField>('cable');
  const [groupValue, setGroupValue] = useState('');
  const [allowPartial, setAllowPartial] = useState(false);
  const [allowMissingFeeds, setAllowMissingFeeds] = useState(false);
  const [reserveMode, setReserveMode] = useState<'modules' | 'percent' | 'field' | 'rail'>('modules');
  const [reserveAmount, setReserveAmount] = useState(2);
  const [exportScope, setExportScope] = useState<'project' | 'board' | 'field'>('project');
  const [exportColumns, setExportColumns] = useState<string[]>(['לוח', 'מספר', 'תיאור', 'כבל', 'זרם', 'שדה']);
  const [importer, setImporter] = useState<'file' | 'region' | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [focusAt, setFocusAt] = useState<{ row: number; col: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const preview = previewMode ? previewScheduleBuild(document, previewMode) : null;
  const circuit = board.circuits.find((item) => item.id === selected) ?? null;
  const shown = board.circuits.filter((item) => {
    const haystack = `${item.circuitNumber ?? ''} ${item.name} ${item.description} ${item.cable ?? ''}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  }).slice().sort((left, right) => {
    if (sortKey === 'number') return (left.circuitNumber ?? '').localeCompare(right.circuitNumber ?? '', 'he', { numeric: true });
    if (sortKey === 'description') return (left.description || left.name).localeCompare(right.description || right.name, 'he');
    return 0;
  });
  const windowStart = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - 6);
  const windowEnd = Math.min(shown.length, windowStart + 28);

  useEffect(() => {
    if (!focusAt) return;
    const node = tableRef.current?.querySelector(`[data-row="${focusAt.row}"][data-col="${focusAt.col}"]`) as HTMLElement | null;
    node?.focus();
  }, [focusAt, windowStart, windowEnd]);

  function patch(id: string, value: Partial<Omit<PanelCircuit, 'id'>>) {
    onApply(patchScheduleCircuit(document, id, value));
  }

  function run(mode: ScheduleBuildMode, enlarge = false) {
    const result = commitScheduleBuild(document, {
      mode,
      circuitIds: checked.length > 0 ? checked : undefined,
      allowPartial,
      allowMissingFeeds,
      enlarge,
    });
    onApply(result);
    if (!result.ok) onNotice?.(result.message ?? 'הבנייה לא נשמרה');
    else if (result.preview.feedGaps.length > 0) onNotice?.('הציוד נוצר. קשרי הזנה שהוגדרו עדיין חסרים, והמעגלים לא מסומנים כמחוברים.');
    else onNotice?.(mode === 'rearrange' ? 'הסידור המלא הוחל' : 'עודכן לפי הרשימה');
    setPreviewMode(null);
  }

  function exportQuery(): ScheduleQuery {
    return {
      boardId: exportScope === 'project' ? null : board.id,
      sectionId: exportScope === 'field' ? (circuit?.sectionId ?? board.sections[0]?.id ?? null) : null,
      columns: exportColumns,
      asScheduleList: true,
    };
  }

  async function download(kind: ScheduleExportKind, format: 'xlsx' | 'dxf' | 'pdf') {
    const query = exportQuery();
    if (format === 'pdf') {
      const result = await exportPanelPdfAction(document, kind, query);
      if (!result.ok) { onNotice?.(result.message); return; }
      const binary = Uint8Array.from(atob(result.value), (char) => char.charCodeAt(0));
      const blob = new Blob([binary], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `${kind}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
      onNotice?.('ה־PDF ירד');
      return;
    }
    const table = scheduleTable(document, kind, query);
    if (format === 'xlsx') {
      const bytes = await renderScheduleXlsx(table);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      const url = URL.createObjectURL(blob);
      const link = window.document.createElement('a');
      link.href = url;
      link.download = `${table.title}.xlsx`;
      link.click();
      URL.revokeObjectURL(url);
      return;
    }
    const dxfKind = kind === 'circuits' ? 'circuits' : kind;
    const text = renderPanelDxf(document, dxfKind as PanelDxfKind, { schedule: query });
    const blob = new Blob([text], { type: 'application/dxf;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement('a');
    link.href = url;
    link.download = `${table.title}.dxf`;
    link.click();
    URL.revokeObjectURL(url);
    onNotice?.('ה־DXF הוא טבלה מקווים ומטקסט, לא ישות TABLE של AutoCAD');
  }

  function onPaste(event: ClipboardEvent<HTMLDivElement>) {
    const text = event.clipboardData.getData('text/plain');
    if (!text.includes('\t') && !text.includes('\n')) return;
    event.preventDefault();
    const matrix = parseDelimited(text);
    const map = suggestHeaderMap(matrix[0] ?? []);
    const body = Object.keys(map.columns).length > 0 ? matrix.slice(1) : matrix;
    const parsed = parseScheduleMatrix(body, Object.keys(map.columns).length > 0 ? map : { columns: { 0: 'circuitNumber', 1: 'description', 2: 'amps', 3: 'cable' }, name: 'paste' }, 'paste', 'clipboard');
    onApply(rowsFromImport(document, parsed.rows));
    onNotice?.(parsed.warnings[0] ?? `הודבקו ${parsed.rows.length} שורות`);
  }

  function copyColumnFromPrevious(row: number, col: number) {
    const current = shown[row];
    const previous = shown[row - 1];
    if (!current || !previous) return;
    const fields = ['circuitNumber', 'description', 'templateId', 'poles', 'amps', 'cable', 'sectionId', 'phase'] as const;
    const field = fields[col];
    if (!field) return;
    const raw = previous[field];
    const text = raw == null ? '' : String(raw);
    if (field === 'poles' || field === 'amps') patch(current.id, { [field]: text === '' ? null : Number(text) });
    else if (field === 'phase') patch(current.id, { phase: (text || null) as PanelCircuit['phase'] });
    else if (field === 'sectionId' || field === 'templateId') patch(current.id, { [field]: text || null });
    else if (field === 'description') patch(current.id, { description: text, name: text || current.name });
    else patch(current.id, { circuitNumber: text });
  }

  function fillDown() {
    const source = board.circuits.find((item) => item.id === selected) ?? board.circuits.find((item) => item.id === checked[0]);
    if (!source || checked.length === 0) return;
    let current = document;
    for (const id of checked) {
      if (id === source.id) continue;
      const patchValue = groupField === 'amps' || groupField === 'poles' || groupField === 'kiloAmps'
        ? { [groupField]: source[groupField] ?? null }
        : groupField === 'phase'
          ? { phase: source.phase ?? null }
          : groupField === 'reserve'
            ? { reserve: source.reserve === true }
            : groupField === 'sectionId' || groupField === 'templateId' || groupField === 'curve'
              ? { [groupField]: source[groupField] ?? null }
              : { cable: source.cable ?? '' };
      const next = patchScheduleCircuit(current, id, patchValue);
      if (next.ok) current = next.document;
    }
    onApply({ ok: true, document: current });
  }

  function onGridKey(event: KeyboardEvent<HTMLTableElement>) {
    const target = event.target as HTMLElement;
    const row = Number(target.dataset.row);
    const col = Number(target.dataset.col);
    if (!Number.isFinite(row) || !Number.isFinite(col)) return;
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      const current = shown[row];
      if (!current) return;
      event.preventDefault();
      onApply(moveScheduleRow(document, current.id, event.key === 'ArrowUp' ? -1 : 1));
      return;
    }
    const nextRow = event.key === 'ArrowDown' ? row + 1 : event.key === 'ArrowUp' ? row - 1 : row;
    const nextCol = event.key === 'ArrowLeft' ? col + 1 : event.key === 'ArrowRight' ? col - 1 : col;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      copyColumnFromPrevious(row, col);
      return;
    }
    if (nextRow === row && nextCol === col) return;
    if (nextRow < 0 || nextRow >= shown.length || nextCol < 0 || nextCol > 7) return;
    event.preventDefault();
    const top = Math.max(0, nextRow * ROW_HEIGHT - 80);
    if (scroller.current) scroller.current.scrollTop = top;
    setScrollTop(top);
    setFocusAt({ row: nextRow, col: nextCol });
  }

  function backup() {
    const profiles = window.localStorage.getItem(IMPORT_PROFILE_KEY);
    const templates = window.localStorage.getItem(PANEL_TEMPLATE_KEY);
    const text = exportBrowserBackup(profiles ? JSON.parse(profiles) : [], templates ? JSON.parse(templates) : []);
    const blob = new Blob([text], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = window.document.createElement('a');
    link.href = url;
    link.download = 'panel-schedule-backup.json';
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex min-w-0 flex-col gap-2 overflow-x-hidden" dir="rtl" data-testid="panel-schedule" onPaste={onPaste}>
      <div className="flex min-w-0 flex-wrap gap-1">
        <Button type="button" size="sm" onClick={() => onApply(addScheduleRow(document, { description: '' }))}>שורה</Button>
        <Button type="button" size="sm" variant="secondary" disabled={!circuit} onClick={() => {
          if (!circuit) return;
          let current = document;
          const count = Math.max(1, Math.min(50, Math.floor(copies) || 1));
          for (let index = 0; index < count; index += 1) {
            const next = duplicateCircuit(current, circuit.id);
            if (!next.ok) break;
            current = next.document;
          }
          onApply({ ok: true, document: current });
        }}>שכפול</Button>
        <input aria-label="כמות שכפול" type="number" min={1} max={50} className="w-14 rounded border border-[var(--pf-border)] px-1 py-1 text-sm" value={copies} onChange={(event) => setCopies(Number(event.target.value))} />
        <Button type="button" size="sm" variant="ghost" disabled={!circuit} onClick={() => circuit && onApply(moveScheduleRow(document, circuit.id, -1))}>למעלה</Button>
        <Button type="button" size="sm" variant="ghost" disabled={!circuit} onClick={() => circuit && onApply(moveScheduleRow(document, circuit.id, 1))}>למטה</Button>
        <label className="flex items-center gap-1 text-sm">מיון תצוגה
          <select className="rounded border border-[var(--pf-border)] px-1 py-1" value={sortKey} onChange={(event) => setSortKey(event.target.value as typeof sortKey)}>
            <option value="stored">סדר השורות</option>
            <option value="number">מספר מעגל</option>
            <option value="description">תיאור</option>
          </select>
        </label>
        <Button type="button" size="sm" variant="secondary" disabled={!circuit} onClick={() => circuit && onApply(deleteCircuit(document, circuit.id))}>מחיקה</Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => onApply(fillMissingNumbers(document))}>מספור חסרים</Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => onApply(numberBySection(document))}>מספור לפי שדה</Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => setPreviewMode('add')}>הוספת מעגלים</Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => setPreviewMode('compose')}>שינוי הרכב</Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => setPreviewMode('rearrange')}>סידור מחדש</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void download('circuits', 'xlsx')}>אקסל מעגלים</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void download('circuits', 'pdf')}>PDF מעגלים</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void download('controls', 'pdf')}>PDF פיקוד</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void download('cables', 'pdf')}>PDF כבלים</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void download('terminals', 'pdf')}>PDF מהדקים</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void download('feeds', 'pdf')}>PDF הזנות</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void download('controls', 'xlsx')}>אקסל פיקוד</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void download('cables', 'xlsx')}>אקסל כבלים</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void download('terminals', 'xlsx')}>אקסל מהדקים</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => void download('feeds', 'xlsx')}>אקסל הזנות</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => download('circuits', 'dxf')}>DXF מעגלים</Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => setImporter('file')}>ייבוא XLSX / CSV</Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => setImporter('region')}>ייבוא משרטוט</Button>
        <Button type="button" size="sm" variant="ghost" onClick={backup}>גיבוי פרופילים</Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => {
          const current = JSON.parse(window.localStorage.getItem(PANEL_TEMPLATE_KEY) ?? '[]') as unknown[];
          const next = [...(Array.isArray(current) ? current : []), { name: document.name, savedAt: new Date().toISOString(), document }];
          window.localStorage.setItem(PANEL_TEMPLATE_KEY, JSON.stringify(next));
          onNotice?.('הלוח נשמר כתבנית בדפדפן');
        }}>שמירת תבנית</Button>
        <label className="inline-flex cursor-pointer items-center rounded border border-[var(--pf-border)] px-2 text-xs">
          שחזור גיבוי
          <input type="file" accept="application/json" className="sr-only" onChange={(event) => {
            const file = event.target.files?.[0];
            if (!file) return;
            void file.text().then((text) => {
              const backup = readBrowserBackup(text);
              if (!backup) { onNotice?.('הקובץ אינו גיבוי של רשימות'); return; }
              window.localStorage.setItem(IMPORT_PROFILE_KEY, JSON.stringify(backup.profiles));
              window.localStorage.setItem(PANEL_TEMPLATE_KEY, JSON.stringify(backup.templates));
              onNotice?.('הגיבוי שוחזר בדפדפן');
            });
          }} />
        </label>
      </div>
      <input aria-label="חיפוש מעגלים" className="max-w-xs rounded border border-[var(--pf-border)] px-2 py-1 text-sm" value={query} placeholder="חיפוש" onChange={(event) => setQuery(event.target.value)} />
      {checked.length > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1 text-sm">
          <span>{checked.length} נבחרו</span>
          <select aria-label="שדה קבוצתי" className="rounded border border-[var(--pf-border)] px-1 py-1" value={groupField} onChange={(event) => setGroupField(event.target.value as GroupField)}>
            <option value="cable">כבל</option>
            <option value="amps">זרם</option>
            <option value="poles">קטבים</option>
            <option value="curve">אופיין</option>
            <option value="kiloAmps">כושר ניתוק</option>
            <option value="sectionId">שדה</option>
            <option value="phase">פאזה</option>
            <option value="templateId">סוג מעגל</option>
            <option value="reserve">רזרבה 1/0</option>
          </select>
          <input aria-label="ערך קבוצתי" className="w-32 rounded border border-[var(--pf-border)] px-1 py-1" value={groupValue} onChange={(event) => setGroupValue(event.target.value)} />
          <Button type="button" size="sm" variant="secondary" onClick={fillDown}>מילוי מהשורה המסומנת</Button>
          <Button type="button" size="sm" variant="secondary" onClick={() => {
            let current = document;
            for (const id of checked) {
              const patchValue = groupField === 'amps' || groupField === 'poles' || groupField === 'kiloAmps'
                ? { [groupField]: groupValue === '' ? null : Number(groupValue) }
                : groupField === 'phase'
                  ? { phase: (groupValue || null) as PanelCircuit['phase'] }
                  : groupField === 'sectionId' || groupField === 'templateId' || groupField === 'curve'
                    ? { [groupField]: groupValue || null }
                    : groupField === 'reserve'
                      ? { reserve: groupValue === '1' || groupValue === 'true' }
                      : { cable: groupValue };
              const next = patchScheduleCircuit(current, id, patchValue);
              if (next.ok) current = next.document;
            }
            onApply({ ok: true, document: current });
          }}>החל על הנבחרים</Button>
        </div>
      ) : null}
      {document.boards.length > 1 ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label>לוח
            <select className="mr-1 rounded border border-[var(--pf-border)] px-1 py-1" value={board.id} onChange={(event) => onApply(selectBoard(document, event.target.value))}>
              {document.boards.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label>מוזן מ
            <select className="mr-1 rounded border border-[var(--pf-border)] px-1 py-1" value={board.fedFromBoardId ?? ''} onChange={(event) => onApply(setBoardFeed(document, board.id, event.target.value || null))}>
              <option value="">בלי לוח מזין</option>
              {document.boards.filter((item) => item.id !== board.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        </div>
      ) : null}
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <label>רזרבה
          <select className="mr-1 rounded border border-[var(--pf-border)] px-1 py-1" value={reserveMode} onChange={(event) => setReserveMode(event.target.value as typeof reserveMode)}>
            <option value="modules">מודולים בכל המסילות</option>
            <option value="percent">אחוז</option>
            <option value="field">מודולים בשדה הנבחר</option>
            <option value="rail">מודולים במסילה הראשונה של השדה</option>
          </select>
        </label>
        <input type="number" min={0} max={reserveMode === 'percent' ? 90 : 24} className="w-16 rounded border border-[var(--pf-border)] px-1 py-1" value={reserveAmount} onChange={(event) => setReserveAmount(Number(event.target.value))} />
        <Button type="button" size="sm" variant="secondary" onClick={() => onApply(applyReserve(document, {
          mode: reserveMode,
          modules: reserveAmount,
          percent: reserveAmount,
          sectionId: circuit?.sectionId ?? board.sections[0]?.id ?? null,
          railId: board.rails.find((rail) => rail.sectionId === (circuit?.sectionId ?? board.sections[0]?.id))?.id ?? board.rails[0]?.id ?? null,
        }))}>החלת רזרבה</Button>
        <label>ייצוא
          <select className="mr-1 rounded border border-[var(--pf-border)] px-1 py-1" value={exportScope} onChange={(event) => setExportScope(event.target.value as typeof exportScope)}>
            <option value="project">כל הפרויקט</option>
            <option value="board">הלוח הנוכחי</option>
            <option value="field">השדה של השורה</option>
          </select>
        </label>
        {['לוח', 'מספר', 'תיאור', 'כבל', 'זרם', 'שדה', 'מעגל משויך'].map((title) => (
          <label key={title} className="flex items-center gap-1 text-xs"><input type="checkbox" checked={exportColumns.includes(title)} onChange={(event) => setExportColumns((current) => event.target.checked ? [...current, title] : current.filter((item) => item !== title))} />{title}</label>
        ))}
      </div>
      {importer === 'file' ? (
        <PanelFileImport
          onRows={(rows, warnings) => {
            const imported = rows.some((row) => row.boardName.trim()) ? importAcrossBoards(document, rows) : rowsFromImport(document, rows);
            onApply(imported);
            onNotice?.(warnings[0] ?? `${rows.length} שורות יובאו`);
            setImporter(null);
          }}
          onCancel={() => setImporter(null)}
        />
      ) : null}
      {importer === 'region' ? (
        <PanelRegionImport
          onRows={(rows, warnings) => {
            onApply(rowsFromImport(document, rows));
            onNotice?.(warnings[0] ?? `${rows.length} שורות חולצו`);
            setImporter(null);
          }}
          onCancel={() => setImporter(null)}
        />
      ) : null}
      <div className="flex max-h-[70vh] flex-col gap-1 overflow-auto md:hidden">
        {shown.map((item) => (
          <button key={item.id} type="button" className="flex min-h-11 w-full items-center justify-between gap-2 rounded border border-[var(--pf-border)] px-2 py-1 text-start text-sm" onClick={() => setSelected(item.id)}>
            <span className="font-medium">{item.circuitNumber || '—'}</span>
            <span className="min-w-0 flex-1 truncate">{item.description || item.name}</span>
          </button>
        ))}
      </div>
      <div
        ref={scroller}
        className="hidden max-h-[70vh] overflow-auto rounded border border-[var(--pf-border)] md:block"
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
      >
        <table ref={tableRef} className="w-full min-w-[720px] border-collapse text-sm" onKeyDown={onGridKey}>
          <thead className="sticky top-0 bg-[var(--pf-surface)]">
            <tr>
              {['', 'מספר', 'תיאור', 'סוג', 'קטבים', 'זרם', 'כבל', 'שדה', 'פאזה'].map((title) => (
                <th key={title} className="border-b border-[var(--pf-border)] px-1 py-1 text-right font-medium">{title}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {windowStart > 0 ? <tr aria-hidden="true"><td colSpan={9} style={{ height: windowStart * ROW_HEIGHT, padding: 0 }} /></tr> : null}
            {shown.slice(windowStart, windowEnd).map((item, offset) => {
              const rowIndex = windowStart + offset;
              return (
              <tr key={item.id} className={item.id === selected ? 'bg-[var(--pf-surface-muted)]' : ''} style={{ height: ROW_HEIGHT }} onClick={() => setSelected(item.id)}>
                <td className="px-1"><input type="checkbox" checked={checked.includes(item.id)} onChange={(event) => setChecked((ids) => event.target.checked ? [...ids, item.id] : ids.filter((id) => id !== item.id))} aria-label={`בחירת ${item.circuitNumber ?? item.name}`} /></td>
                <td className="px-1"><input data-row={rowIndex} data-col={0} aria-label="מספר מעגל" className={inputClass} value={item.circuitNumber ?? ''} onChange={(event) => patch(item.id, { circuitNumber: event.target.value })} /></td>
                <td className="px-1"><input data-row={rowIndex} data-col={1} aria-label="תיאור מעגל" className={inputClass} value={item.description} onChange={(event) => patch(item.id, { description: event.target.value, name: event.target.value || item.name })} /></td>
                <td className="px-1">
                  <select data-row={rowIndex} data-col={2} aria-label="סוג מעגל" className={inputClass} value={item.templateId ?? ''} onChange={(event) => patch(item.id, { templateId: event.target.value || null })}>
                    <option value="">בלי תבנית</option>
                    {templates.map((template) => <option key={template.id} value={template.id}>{template.title}</option>)}
                  </select>
                </td>
                <td className="px-1"><input data-row={rowIndex} data-col={3} aria-label="קטבים" className={inputClass} value={item.poles ?? ''} onChange={(event) => patch(item.id, { poles: event.target.value === '' ? null : Number(event.target.value) })} /></td>
                <td className="px-1"><input data-row={rowIndex} data-col={4} aria-label="זרם" className={inputClass} value={item.amps ?? ''} onChange={(event) => patch(item.id, { amps: event.target.value === '' ? null : Number(event.target.value) })} /></td>
                <td className="px-1"><input data-row={rowIndex} data-col={5} aria-label="כבל" className={inputClass} value={item.cable ?? ''} onChange={(event) => patch(item.id, { cable: event.target.value })} /></td>
                <td className="px-1">
                  <select data-row={rowIndex} data-col={6} aria-label="שדה" className={inputClass} value={item.sectionId ?? ''} onChange={(event) => patch(item.id, { sectionId: event.target.value || null })}>
                    <option value="">ללא</option>
                    {board.sections.map((section) => <option key={section.id} value={section.id}>{section.name}</option>)}
                  </select>
                </td>
                <td className="px-1">
                  <select data-row={rowIndex} data-col={7} aria-label="פאזה" className={inputClass} value={item.phase ?? ''} onChange={(event) => patch(item.id, { phase: (event.target.value || null) as PanelCircuit['phase'] })}>
                    <option value="">ללא</option>
                    <option value="L1">L1</option>
                    <option value="L2">L2</option>
                    <option value="L3">L3</option>
                    <option value="L1L2L3">L1L2L3</option>
                  </select>
                </td>
              </tr>
              );
            })}
            {windowEnd < shown.length ? <tr aria-hidden="true"><td colSpan={9} style={{ height: (shown.length - windowEnd) * ROW_HEIGHT, padding: 0 }} /></tr> : null}
          </tbody>
        </table>
      </div>
      {circuit ? (
        <details className="rounded border border-[var(--pf-border)] p-2 text-sm" open>
          <summary>מאפיינים מתקדמים · {circuit.circuitNumber || circuit.name}</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            <label className="flex flex-col gap-1">אופיין<input className={inputClass} value={circuit.curve ?? ''} onChange={(event) => patch(circuit.id, { curve: event.target.value || null })} /></label>
            <label className="flex flex-col gap-1">כושר ניתוק<input className={inputClass} value={circuit.kiloAmps ?? ''} onChange={(event) => patch(circuit.id, { kiloAmps: event.target.value === '' ? null : Number(event.target.value) })} /></label>
            <label className="flex flex-col gap-1">הספק kW<input className={inputClass} value={circuit.powerKw ?? ''} onChange={(event) => patch(circuit.id, { powerKw: event.target.value === '' ? null : Number(event.target.value) })} /></label>
            <label className="flex flex-col gap-1">זרם עומס<input className={inputClass} value={circuit.loadAmps ?? ''} onChange={(event) => patch(circuit.id, { loadAmps: event.target.value === '' ? null : Number(event.target.value) })} /></label>
            <label className="flex flex-col gap-1">יציאות<input className={inputClass} value={circuit.outletCount ?? ''} onChange={(event) => patch(circuit.id, { outletCount: event.target.value === '' ? null : Number(event.target.value) })} /></label>
            <label className="flex flex-col gap-1">עותקים<input className={inputClass} value={circuit.copies ?? ''} onChange={(event) => patch(circuit.id, { copies: event.target.value === '' ? null : Number(event.target.value) })} /></label>
            <label className="flex flex-col gap-1">קבוצת פחת<input className={inputClass} value={circuit.rcdGroupKey ?? ''} onChange={(event) => patch(circuit.id, { rcdGroupKey: event.target.value || null })} /></label>
            <label className="flex flex-col gap-1">פס מזין<input className={inputClass} value={circuit.busbarName ?? ''} onChange={(event) => patch(circuit.id, { busbarName: event.target.value || null })} /></label>
            <label className="flex flex-col gap-1">קבוצת פיקוד<input className={inputClass} value={circuit.controlGroupKey ?? ''} onChange={(event) => patch(circuit.id, { controlGroupKey: event.target.value || null })} /></label>
            <label className="flex flex-col gap-1">מתח פיקוד<input className={inputClass} value={circuit.controlVoltage ?? ''} onChange={(event) => patch(circuit.id, { controlVoltage: event.target.value || null })} /></label>
            <label className="flex flex-col gap-1">מתח סליל<input className={inputClass} value={circuit.coilVoltage ?? ''} onChange={(event) => patch(circuit.id, { coilVoltage: event.target.value || null })} /></label>
            <label className="flex flex-col gap-1">לוח מוזן<input className={inputClass} value={circuit.feedsBoardName ?? ''} onChange={(event) => patch(circuit.id, { feedsBoardName: event.target.value || null })} /></label>
            <label className="flex flex-col gap-1 sm:col-span-3">מאפייני תבנית<input className={inputClass} value={Object.entries(circuit.values ?? {}).map(([key, value]) => `${key}=${value}`).join(';')} onChange={(event) => {
              const values: Record<string, string> = {};
              for (const piece of event.target.value.split(';')) {
                const [key, raw] = piece.split('=');
                if (key?.trim() && raw != null) values[key.trim()] = raw.trim();
              }
              patch(circuit.id, { values });
            }} placeholder="contactor=yes;start=timer" /></label>
            <label className="flex flex-col gap-1">מעגל משויך<input className={inputClass} value={circuit.linkedCircuitNumber ?? ''} onChange={(event) => patch(circuit.id, { linkedCircuitNumber: event.target.value || null })} /></label>
            <label className="flex items-center gap-2">רזרבה<input type="checkbox" checked={circuit.reserve === true} onChange={(event) => patch(circuit.id, { reserve: event.target.checked })} /></label>
            <label className="flex items-center gap-2">רשימת פיקוד<input type="checkbox" checked={circuit.listKind === 'control'} onChange={(event) => patch(circuit.id, { listKind: event.target.checked ? 'control' : 'circuit' })} /></label>
            {(circuit.missingKeys ?? []).length > 0 ? <p className="sm:col-span-3 text-xs">חסר: {circuit.missingKeys?.join(', ')}</p> : null}
            {(circuit.raw ?? []).length > 0 ? <p className="sm:col-span-3 text-xs text-[var(--pf-text-secondary)]">מקור: {circuit.raw?.map((item) => `${item.field}=${item.raw}`).join(' · ')}</p> : null}
          </div>
        </details>
      ) : null}
      {preview ? (
        <div className="rounded border border-[var(--pf-border)] p-2 text-sm" data-testid="schedule-preview">
          <p>נדרש {preview.modulesNeeded} מודולים · פנוי {preview.modulesFree}. זו הצעת מקום, לא אימות תקן.</p>
          <ul className="max-h-40 overflow-auto text-xs">
            {preview.rows.map((row) => <li key={row.circuitId}>{row.circuitNumber}: {row.message}</li>)}
          </ul>
          {preview.shared.length > 0 ? <p className="text-xs">ציוד משותף: {preview.shared.join(', ')}</p> : null}
          {preview.reserves.length > 0 ? <p className="text-xs">רזרבות מסילה: {preview.reserves.length}</p> : null}
          {(preview.feedGaps ?? []).length > 0 ? (
            <div className="text-xs">
              <p>חסרים קשרי הזנה שהוגדרו. ברירת המחדל לא יוצרת לוח מלא.</p>
              <ul>
                {preview.feedGaps.map((gap) => (
                  <li key={`${gap.kind}:${gap.name}`}>{gap.kind === 'rcd' ? 'קבוצת פחת' : gap.kind === 'busbar' ? 'פס חלוקה' : gap.kind === 'control' ? 'קבוצת פיקוד' : 'מקור הזנה'} {gap.name}: מעגלים {gap.circuitNumbers.join(', ')}</li>
                ))}
              </ul>
              <p>אפשר להשלים את השיוך בשדות הפחת, הפס או קבוצת הפיקוד, או לאשר יצירה עם קשרים חסרים.</p>
            </div>
          ) : null}
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={allowPartial} onChange={(event) => setAllowPartial(event.target.checked)} />יצירה חלקית רק לשורות שנבחרו ואפשר לבנות</label>
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={allowMissingFeeds} onChange={(event) => setAllowMissingFeeds(event.target.checked)} />יצירה גם כשקשרי הזנה שהוגדרו חסרים</label>
          <div className="mt-2 flex flex-wrap gap-1">
            <Button type="button" size="sm" onClick={() => run(previewMode ?? 'add')}>אישור</Button>
            {preview.canEnlarge ? <Button type="button" size="sm" variant="secondary" onClick={() => run(previewMode ?? 'add', true)}>הגדלת ארון ואישור</Button> : null}
            <Button type="button" size="sm" variant="secondary" onClick={() => setPreviewMode(null)}>ביטול</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
