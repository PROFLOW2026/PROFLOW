'use client';

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import { Button } from '@/components/ui/button';
import {
  CATALOG,
  catalogCategories,
  catalogFields,
  equipmentLabel,
  familyOf,
  type CatalogItem,
} from '../domain/catalog';
import { cabinetSize, resizeCabinet } from '../domain/cabinet';
import {
  activeBoard,
  addCircuit,
  commitHistory,
  deleteDevice,
  duplicateDevice,
  historyFrom,
  parsePanelDocument,
  moveDevice,
  placeDevice,
  redoHistory,
  setApproval,
  setPowerFeed,
  undoHistory,
  updateCircuit,
  updateDevice,
  type HistoryState,
} from '../domain/document';
import { drawingContext, pageToSvg, previewPages } from '../domain/drawing';
import { extractedSymbols, geometryGroups, symbolStatus } from '../domain/library';
import type { PanelDocument } from '../domain/types';
import { PanelFront } from './panel-front';
import { PanelBoq, PanelCircuits, PanelLabels, PanelSingleLine } from './panel-projections';
import { DeviceFace } from './device-glyph';

type View = 'front' | 'sld' | 'circuits' | 'boq' | 'labels' | 'library';
export type PanelExportKind = 'front' | 'sld' | 'circuits' | 'boq' | 'labels' | 'set';

const VIEWS: readonly { id: View; label: string }[] = [
  { id: 'front', label: 'חזית' },
  { id: 'sld', label: 'חד־קווי' },
  { id: 'circuits', label: 'מעגלים' },
  { id: 'boq', label: 'כמויות' },
  { id: 'labels', label: 'שילוט' },
  { id: 'library', label: 'ניהול ספרייה' },
];

const RECENT_KEY = 'exlfy.panel-designer.recent';
const FAVORITE_KEY = 'exlfy.panel-designer.favorites';

function readIds(key: string): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(key) ?? '[]');
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export function PanelDesignerScreen({
  initial,
  onSave,
  onExportPdf,
  onExportExcel,
  onBack,
  persistedInitially = false,
  companyName = 'הארגון',
  initialView = 'front',
  initialSelectedId = null,
}: {
  initial: PanelDocument;
  onSave?: (document: PanelDocument) => Promise<string | null>;
  onExportPdf?: (document: PanelDocument, kind: PanelExportKind) => Promise<string | null>;
  onExportExcel?: (document: PanelDocument) => Promise<string | null>;
  onBack?: () => void;
  persistedInitially?: boolean;
  companyName?: string;
  initialView?: View;
  initialSelectedId?: string | null;
}) {
  const [history, setHistory] = useState<HistoryState>(() => historyFrom(initial));
  const [view, setView] = useState<View>(initialView);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('הכל');
  const [poles, setPoles] = useState('הכל');
  const [scale, setScale] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [persisted, setPersisted] = useState(persistedInitially);
  const saveRef = useRef(onSave);
  const [expanded, setExpanded] = useState(false);
  const [armed, setArmed] = useState<CatalogItem | null>(null);
  const [dragWidth, setDragWidth] = useState(1);
  const [dragDeviceId, setDragDeviceId] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() => (typeof window === 'undefined' ? [] : readIds(FAVORITE_KEY)));
  const [recent, setRecent] = useState<string[]>(() => (typeof window === 'undefined' ? [] : readIds(RECENT_KEY)));
  const canvasRef = useRef<HTMLDivElement>(null);
  const document = history.present;
  const board = activeBoard(document);
  const selected = board.devices.find((device) => device.id === selectedId) ?? null;
  const size = cabinetSize(document);
  const used = board.devices.reduce((sum, device) => sum + device.widthModules, 0);
  const capacity = board.rails.reduce((sum, rail) => sum + rail.modules, 0);

  useEffect(() => {
    saveRef.current = onSave;
  });

  useEffect(() => {
    if (!persisted) return;
    const timer = window.setTimeout(() => {
      void saveRef.current?.(document).then((message) => {
        if (message) setNotice(message);
      });
    }, 900);
    return () => window.clearTimeout(timer);
  }, [document, persisted]);

  useEffect(() => {
    const node = canvasRef.current;
    if (!node) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      setScale((current) => Math.max(0.55, Math.min(2, current + (event.deltaY < 0 ? 0.08 : -0.08))));
    };
    node.addEventListener('wheel', onWheel, { passive: false });
    return () => node.removeEventListener('wheel', onWheel);
  }, [view]);

  const catalog = useMemo(() => {
    const text = query.trim().toLowerCase();
    return CATALOG.filter((entry) => {
      if (category !== 'הכל' && entry.category !== category) return false;
      if (poles !== 'הכל' && String(entry.poles) !== poles) return false;
      if (!text) return true;
      return `${entry.name} ${entry.category} ${entry.amps ?? ''} ${entry.curve ?? ''}`.toLowerCase().includes(text);
    });
  }, [query, category, poles]);

  function apply(result: { ok: boolean; document: PanelDocument; message?: string }) {
    if (!result.ok) {
      setNotice(result.message ?? 'הפעולה נדחתה');
      return;
    }
    setHistory((state) => commitHistory(state, result.document));
    setNotice(null);
  }

  function remember(item: CatalogItem) {
    const next = [item.id, ...recent.filter((id) => id !== item.id)].slice(0, 8);
    setRecent(next);
    window.localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  }

  function place(item: CatalogItem, railId?: string, moduleIndex?: number) {
    remember(item);
    const result = placeDevice(document, {
      libraryItemId: item.id,
      poles: item.poles,
      widthModules: item.widthModules,
      railId,
      moduleIndex,
      amps: item.amps,
      curve: item.curve,
      residualMa: item.residualMa,
      description: '',
    });
    apply(result);
    if (result.ok) {
      const added = activeBoard(result.document).devices.at(-1);
      if (added) setSelectedId(added.id);
      setArmed(null);
    }
  }

  function fit() {
    const node = canvasRef.current;
    const widest = Math.max(...board.rails.map((rail) => rail.modules), 1);
    if (!node) return;
    setScale(Math.max(0.55, Math.min(1.6, (node.clientWidth - 48) / (widest * 52))));
  }

  async function save() {
    if (!onSave) return;
    setSaving(true);
    const message = await onSave(document);
    setSaving(false);
    if (message === 'הלוח נשמר') setPersisted(true);
    setNotice(message);
  }

  const fields = selected ? catalogFields(familyOf(selected)) : null;

  return (
    <div className={`${expanded ? 'fixed inset-0 z-50 overflow-auto bg-[var(--pf-surface)] p-3' : ''} flex min-w-0 flex-col gap-3 overflow-x-hidden`} dir="rtl" data-testid="panel-designer">
      <header className="flex min-w-0 flex-wrap items-center gap-2">
        {onBack ? <Button type="button" variant="secondary" size="sm" onClick={onBack}>הלוחות</Button> : null}
        <input
          aria-label="שם הלוח"
          className="min-w-0 flex-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-2 py-1 text-lg font-semibold"
          value={document.name}
          onChange={(event) => setHistory((state) => commitHistory(state, { ...state.present, name: event.target.value, boards: state.present.boards.map((item, index) => index === 0 ? { ...item, name: event.target.value } : item) }))}
        />
        <span className="text-xs text-[var(--pf-text-secondary)]" data-testid="module-count">{used} בשימוש · {Math.max(0, capacity - used)} פנויים</span>
        <Button type="button" variant="secondary" size="sm" onClick={() => setHistory((state) => undoHistory(state))} disabled={history.past.length === 0}>בטל</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => setHistory((state) => redoHistory(state))} disabled={history.future.length === 0}>חזור</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => setExpanded((value) => !value)}>{expanded ? 'יציאה ממסך מלא' : 'מסך מלא'}</Button>
        {onSave ? <Button type="button" size="sm" onClick={() => void save()} disabled={saving}>{saving ? 'שומר…' : 'שמירה'}</Button> : null}
        <details className="relative">
          <summary className="cursor-pointer list-none rounded border border-[var(--pf-border)] px-3 py-2 text-sm">מסמכים</summary>
          <div className="absolute z-10 mt-1 flex min-w-44 flex-col gap-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] p-2 shadow">
            <button type="button" className="text-start text-sm" onClick={() => downloadJson(document)}>ייצוא JSON</button>
            <label className="cursor-pointer text-start text-sm">
              ייבוא JSON
              <input type="file" accept="application/json" className="hidden" onChange={(event) => importJson(event, setHistory, setNotice)} />
            </label>
            <button type="button" className="text-start text-sm" onClick={() => setPreview(true)}>תצוגה מקדימה</button>
            {onExportPdf ? (
              <>
                <button type="button" className="text-start text-sm" onClick={() => void onExportPdf(document, 'front').then(setNotice)}>PDF חזית</button>
                <button type="button" className="text-start text-sm" onClick={() => void onExportPdf(document, 'sld').then(setNotice)}>PDF חד־קווי</button>
                <button type="button" className="text-start text-sm" onClick={() => void onExportPdf(document, 'boq').then(setNotice)}>PDF כמויות</button>
                <button type="button" className="text-start text-sm" onClick={() => void onExportPdf(document, 'set').then(setNotice)}>PDF סט מסמכים</button>
              </>
            ) : null}
            {onExportExcel ? <button type="button" className="text-start text-sm" onClick={() => void onExportExcel(document).then(setNotice)}>אקסל כמויות</button> : null}
          </div>
        </details>
      </header>
      {notice ? <p className="text-sm text-[var(--pf-text-secondary)]" role="status">{notice}</p> : null}
      <div className="flex min-w-0 flex-wrap gap-1">
        {VIEWS.map((item) => (
          <Button key={item.id} type="button" size="sm" variant={view === item.id ? 'primary' : 'secondary'} onClick={() => setView(item.id)}>
            {item.label}
          </Button>
        ))}
      </div>
      <div className="grid min-w-0 gap-3 lg:grid-cols-[240px_minmax(0,1fr)_260px]">
        <aside className="flex min-w-0 flex-col gap-2 rounded-lg border border-[var(--pf-border)] p-2">
          <input aria-label="חיפוש אביזר" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-2 py-1 text-sm" value={query} placeholder="חיפוש" onChange={(event) => setQuery(event.target.value)} />
          <div className="flex flex-wrap gap-1">
            <select aria-label="קטגוריה" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={category} onChange={(event) => setCategory(event.target.value)}>
              <option>הכל</option>
              {catalogCategories().map((item) => <option key={item}>{item}</option>)}
            </select>
            <select aria-label="קטבים" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={poles} onChange={(event) => setPoles(event.target.value)}>
              <option>הכל</option>
              <option value="1">1P</option>
              <option value="2">2P</option>
              <option value="3">3P</option>
              <option value="4">4P</option>
            </select>
          </div>
          <div className="flex max-h-[32rem] flex-col gap-1 overflow-auto">
            {recent.length > 0 ? <p className="text-xs text-[var(--pf-text-secondary)]">בשימוש לאחרונה</p> : null}
            {[...catalog].sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id))).map((item) => (
              <button
                key={item.id}
                type="button"
                draggable
                data-testid={`catalog-${item.id}`}
                className={`flex items-center gap-2 rounded border p-1 text-start text-xs ${armed?.id === item.id ? 'border-[var(--pf-text-brand)]' : 'border-[var(--pf-border)]'}`}
                onClick={() => setArmed(item)}
                onDragStart={(event) => {
                  setDragWidth(item.widthModules);
                  setDragDeviceId(null);
                  event.dataTransfer.setData('text/panel-symbol', item.id);
                  event.dataTransfer.setData('text/panel-width', String(item.widthModules));
                }}
              >
                <span className="h-14 w-10 shrink-0 text-[var(--pf-text-primary)]">
                  <DeviceFace family={item.family} tag="" poles={item.poles} rating="" />
                </span>
                <span>
                  <span className="block font-medium">{item.name}</span>
                  <span className="text-[var(--pf-text-secondary)]">{item.poles}P · רוחב משוער {item.widthModules}</span>
                </span>
              </button>
            ))}
          </div>
          {armed ? <Button type="button" variant="secondary" size="sm" onClick={() => place(armed)}>הצב במקום פנוי</Button> : null}
          <Button type="button" variant="secondary" size="sm" onClick={() => {
            if (!armed) return;
            const next = favorites.includes(armed.id) ? favorites.filter((id) => id !== armed.id) : [...favorites, armed.id];
            setFavorites(next);
            window.localStorage.setItem(FAVORITE_KEY, JSON.stringify(next));
          }}>מועדף</Button>
        </aside>
        <div ref={canvasRef} className="min-w-0" onDragStartCapture={(event) => {
          const id = (event.target as HTMLElement).closest('[data-testid^="device-"]')?.getAttribute('data-testid')?.replace('device-', '');
          if (id) {
            const device = board.devices.find((item) => item.id === id);
            setDragDeviceId(id);
            setDragWidth(device?.widthModules ?? 1);
          }
        }}>
          {view === 'front' ? (
            <>
              <div className="mb-2 flex flex-wrap items-center gap-2 text-xs">
                <Button type="button" variant="secondary" size="sm" onClick={fit}>התאמה למסך</Button>
                <span>זום {Math.round(scale * 100)}%</span>
                <label className="flex items-center gap-1">שורות
                  <input aria-label="שורות" className="w-14 rounded border border-[var(--pf-border)] px-1" defaultValue={size.rows} id="cabinet-rows" />
                </label>
                <label className="flex items-center gap-1">מודולים
                  <input aria-label="מודולים" className="w-14 rounded border border-[var(--pf-border)] px-1" defaultValue={size.modules} id="cabinet-modules" />
                </label>
                <Button type="button" variant="secondary" size="sm" onClick={() => {
                  const rows = Number((window.document.getElementById('cabinet-rows') as HTMLInputElement | null)?.value);
                  const modules = Number((window.document.getElementById('cabinet-modules') as HTMLInputElement | null)?.value);
                  apply(resizeCabinet(document, rows, modules, size.fields));
                }}>עדכון ארון</Button>
              </div>
              <PanelFront
                devices={board.devices}
                rails={[...board.rails].sort((a, b) => a.order - b.order)}
                selectedId={selectedId}
                scale={scale}
                armedId={armed?.id ?? null}
                dragWidth={dragWidth}
                dragDeviceId={dragDeviceId}
                onSelect={setSelectedId}
                onDropItem={(railId, moduleIndex, libraryItemId) => {
                  const item = CATALOG.find((entry) => entry.id === libraryItemId);
                  if (item) place(item, railId, moduleIndex);
                }}
                onMoveDevice={(deviceId, railId, moduleIndex) => apply(moveDevice(document, deviceId, railId, moduleIndex))}
                onArmSlot={(railId, moduleIndex) => {
                  if (armed) place(armed, railId, moduleIndex);
                }}
              />
            </>
          ) : null}
          {view === 'sld' ? <PanelSingleLine document={document} companyName={companyName} selectedId={selectedId} onSelect={setSelectedId} /> : null}
          {view === 'circuits' ? <PanelCircuits document={document} selectedId={selectedId} onSelect={setSelectedId} /> : null}
          {view === 'boq' ? <PanelBoq document={document} onSelect={setSelectedId} /> : null}
          {view === 'labels' ? <PanelLabels document={document} /> : null}
          {view === 'library' ? <LibraryAdmin document={document} onChange={(next) => setHistory((state) => commitHistory(state, next))} /> : null}
        </div>
        <aside className="flex min-w-0 flex-col gap-2 rounded-lg border border-[var(--pf-border)] p-3 text-sm">
          {selected && fields ? (
            <>
              <h2 className="font-medium">{equipmentLabel(selected)}</h2>
              <label className="flex flex-col gap-1">סימון
                <input data-testid="device-tag" className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.tag} onChange={(event) => apply(updateDevice(document, selected.id, { tag: event.target.value }))} />
              </label>
              <label className="flex flex-col gap-1">תיאור
                <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.rating.description} onChange={(event) => apply(updateDevice(document, selected.id, { rating: { ...selected.rating, description: event.target.value } }))} />
              </label>
              {fields.amps ? (
                <label className="flex flex-col gap-1">זרם
                  <input data-testid="device-amps" className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.rating.amps ?? ''} onChange={(event) => apply(updateDevice(document, selected.id, { rating: { ...selected.rating, amps: event.target.value === '' ? null : Number(event.target.value) } }))} />
                </label>
              ) : null}
              {fields.curve ? (
                <label className="flex flex-col gap-1">אופיין
                  <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.rating.curve ?? ''} onChange={(event) => apply(updateDevice(document, selected.id, { rating: { ...selected.rating, curve: event.target.value || null } }))} />
                </label>
              ) : null}
              {fields.breaking ? (
                <label className="flex flex-col gap-1">כושר ניתוק kA
                  <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.rating.kiloAmps ?? ''} onChange={(event) => apply(updateDevice(document, selected.id, { rating: { ...selected.rating, kiloAmps: event.target.value === '' ? null : Number(event.target.value) } }))} />
                </label>
              ) : null}
              {fields.residual ? (
                <label className="flex flex-col gap-1">רגישות mA
                  <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.rating.residualMa ?? ''} onChange={(event) => apply(updateDevice(document, selected.id, { rating: { ...selected.rating, residualMa: event.target.value === '' ? null : Number(event.target.value) } }))} />
                </label>
              ) : null}
              <p className="text-xs text-[var(--pf-text-secondary)]">רוחב {selected.widthModules} מודולים · {selected.widthSource === 'estimated' ? 'משוער, לא מידת יצרן' : 'מאומת'}</p>
              <label className="flex flex-col gap-1">מקור הזנה
                <select
                  className="rounded border border-[var(--pf-border)] px-2 py-1"
                  value={board.links.find((link) => link.toDeviceId === selected.id && link.role === 'power')?.fromId ?? ''}
                  onChange={(event) => {
                    const fromId = event.target.value;
                    if (!fromId) return;
                    const fromKind = document.sources.some((source) => source.id === fromId) ? 'source' as const : 'device' as const;
                    apply(setPowerFeed(document, selected.id, fromId, fromKind));
                  }}
                >
                  <option value="">לא הוגדר</option>
                  {document.sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
                  {board.devices.filter((device) => device.id !== selected.id).map((device) => <option key={device.id} value={device.id}>{device.tag}</option>)}
                </select>
              </label>
              {selected.circuitId ? (
                <label className="flex flex-col gap-1">כבל
                  <input
                    className="rounded border border-[var(--pf-border)] px-2 py-1"
                    value={board.circuits.find((circuit) => circuit.id === selected.circuitId)?.cable ?? ''}
                    onChange={(event) => apply(updateCircuit(document, selected.circuitId!, { cable: event.target.value }))}
                  />
                </label>
              ) : null}
              {fields.circuit ? (
                <label className="flex flex-col gap-1">מעגל
                  <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.circuitId ?? ''} onChange={(event) => apply(updateDevice(document, selected.id, { circuitId: event.target.value || null }))}>
                    <option value="">ללא</option>
                    {board.circuits.map((circuit) => <option key={circuit.id} value={circuit.id}>{circuit.name}</option>)}
                  </select>
                </label>
              ) : null}
              <div className="flex flex-wrap gap-1">
                <Button type="button" variant="secondary" size="sm" onClick={() => apply(duplicateDevice(document, selected.id))}>שכפול</Button>
                <Button type="button" variant="secondary" size="sm" onClick={() => { apply(deleteDevice(document, selected.id)); setSelectedId(null); }}>מחיקה</Button>
              </div>
            </>
          ) : (
            <p className="text-[var(--pf-text-secondary)]">בחרו אביזר כדי לערוך מאפיינים. גרירה משנה מיקום פיזי ולא את ההזנה.</p>
          )}
          <form className="mt-2 flex flex-col gap-1 border-t border-[var(--pf-border)] pt-2" onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            apply(addCircuit(document, String(data.get('circuit') || 'מעגל')));
            event.currentTarget.reset();
          }}>
            <label className="text-xs">מעגל חדש
              <input name="circuit" className="mt-1 w-full rounded border border-[var(--pf-border)] px-2 py-1" />
            </label>
            <Button type="submit" variant="secondary" size="sm">הוספת מעגל</Button>
          </form>
        </aside>
      </div>
      {preview ? <SheetPreview document={document} companyName={companyName} onClose={() => setPreview(false)} /> : null}
    </div>
  );
}

function SheetPreview({ document, companyName, onClose }: { document: PanelDocument; companyName: string; onClose: () => void }) {
  const sheets = previewPages(document, drawingContext(companyName));
  const pages = [...sheets.front, ...sheets.sld];
  return (
    <div className="fixed inset-0 z-[60] overflow-auto bg-white p-4 text-black" data-testid="panel-preview">
      <Button type="button" variant="secondary" size="sm" onClick={onClose}>סגירה</Button>
      {pages.map((page, index) => (
        <div key={index} className="mx-auto my-4 max-w-full overflow-auto border border-black" dangerouslySetInnerHTML={{ __html: pageToSvg(page) }} />
      ))}
    </div>
  );
}

function downloadJson(document: PanelDocument) {
  const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = window.document.createElement('a');
  anchor.href = url;
  anchor.download = `${document.name}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function importJson(
  event: ChangeEvent<HTMLInputElement>,
  setHistory: (value: HistoryState) => void,
  setNotice: (value: string) => void,
) {
  const file = event.target.files?.[0];
  if (!file) return;
  void file.text().then((text) => {
    try {
      setHistory(historyFrom(parsePanelDocument(JSON.parse(text))));
      setNotice('הלוח יובא');
    } catch {
      setNotice('הקובץ אינו מסמך לוח בגרסה 1');
    }
  });
}

function LibraryAdmin({ document, onChange }: { document: PanelDocument; onChange: (document: PanelDocument) => void }) {
  const groups = geometryGroups();
  const symbols = extractedSymbols();
  return (
    <div className="flex flex-col gap-3" data-testid="panel-library">
      <p className="text-sm text-[var(--pf-text-secondary)]">בלוקים שחולצו מ־{symbols.length ? '3031-SW' : ''}. הם אינם הקטלוג. אישור הוא ידני, וטביעה זהה אינה איחוד.</p>
      {groups.map((group) => (
        <p key={group.hash} className="text-xs">טביעה משותפת, נשמרים בנפרד: {group.names.join(', ')}</p>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => {
          let next = document;
          for (const symbol of symbols) next = setApproval(next, symbol.name, 'approved');
          onChange(next);
        }}>אישור הכל כסמלים</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => {
          let next = document;
          for (const symbol of symbols) next = setApproval(next, symbol.name, 'not_a_symbol');
          onChange(next);
        }}>סימון הכל כלא־סמל</Button>
      </div>
      <ul className="flex max-h-[28rem] flex-col gap-2 overflow-auto">
        {symbols.map((symbol) => (
          <li key={symbol.name} className="rounded border border-[var(--pf-border)] p-2 text-xs">
            <div className="font-medium">{symbol.name}</div>
            <div>מקור: חילוץ · טביעה {symbol.geometryHash.slice(0, 12)} · {symbolStatus(document, symbol.name)}</div>
            {symbol.hint ? <div>{symbol.hint}</div> : null}
            <div className="mt-1 flex gap-1">
              <Button type="button" size="sm" variant="secondary" onClick={() => onChange(setApproval(document, symbol.name, 'approved'))}>אישור</Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => onChange(setApproval(document, symbol.name, 'not_a_symbol'))}>לא סמל</Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
