'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { apartmentBoardDocument } from '../domain/apartment';
import {
  activeBoard,
  addCircuit,
  commitHistory,
  deleteDevice,
  duplicateCircuit,
  duplicateDevice,
  historyFrom,
  parsePanelDocument,
  placeDevice,
  redoHistory,
  setApproval,
  setPowerFeed,
  undoHistory,
  updateDevice,
  type HistoryState,
} from '../domain/document';
import { estimatedPlacement, extractedSymbols, geometryGroups, symbolByName, symbolStatus } from '../domain/library';
import type { PanelDocument } from '../domain/types';
import { PanelFront } from './panel-front';
import { PanelBoq, PanelCircuits, PanelSingleLine } from './panel-projections';

type View = 'front' | 'sld' | 'circuits' | 'boq' | 'library';

const LOCAL_DOCUMENT_KEY = 'exlfy.panel-designer.document';

const VIEWS: readonly { id: View; label: string }[] = [
  { id: 'front', label: 'חזית' },
  { id: 'sld', label: 'חד־קווי' },
  { id: 'circuits', label: 'מעגלים' },
  { id: 'boq', label: 'כמויות' },
  { id: 'library', label: 'ספרייה' },
];

export function PanelDesignerScreen({
  initial = apartmentBoardDocument(),
  onSave,
  onExportPdf,
}: {
  initial?: PanelDocument;
  onSave?: (document: PanelDocument) => Promise<string | null>;
  onExportPdf?: (document: PanelDocument) => Promise<string | null>;
}) {
  const [history, setHistory] = useState<HistoryState>(() => historyFrom(initial));
  const [view, setView] = useState<View>('front');
  const [selectedId, setSelectedId] = useState<string | null>('dev-main');
  const [query, setQuery] = useState('');
  const [scale, setScale] = useState(1);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const document = history.present;

  function saveOnDevice() {
    window.localStorage.setItem(LOCAL_DOCUMENT_KEY, JSON.stringify(document));
    setNotice('הלוח נשמר במכשיר');
  }

  function openFromDevice() {
    const raw = window.localStorage.getItem(LOCAL_DOCUMENT_KEY);
    if (!raw) {
      setNotice('אין לוח שמור במכשיר');
      return;
    }
    try {
      setHistory(historyFrom(parsePanelDocument(JSON.parse(raw))));
      setNotice('הלוח נפתח מהמכשיר');
    } catch {
      window.localStorage.removeItem(LOCAL_DOCUMENT_KEY);
      setNotice('השמירה במכשיר אינה מסמך לוח בגרסה 1');
    }
  }
  const board = activeBoard(document);
  const selected = board.devices.find((device) => device.id === selectedId) ?? null;
  const groups = useMemo(() => geometryGroups(), []);
  const symbols = useMemo(
    () => extractedSymbols().filter((symbol) => symbol.name.toLowerCase().includes(query.trim().toLowerCase())),
    [query],
  );

  function apply(result: { ok: boolean; document: PanelDocument; message?: string }) {
    if (!result.ok) {
      setNotice(result.message ?? 'הפעולה נדחתה');
      return;
    }
    setHistory((state) => commitHistory(state, result.document));
    setNotice(null);
  }

  function download() {
    const blob = new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = `${document.name}.json`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="flex min-w-0 flex-col gap-3 overflow-x-hidden" dir="rtl" data-testid="panel-designer">
      <header className="flex min-w-0 flex-wrap items-center gap-2">
        <h1 className="min-w-0 flex-1 text-xl font-semibold">{document.name}</h1>
        <Button type="button" variant="secondary" size="sm" onClick={() => setHistory((state) => undoHistory(state))} disabled={history.past.length === 0}>
          בטל
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => setHistory((state) => redoHistory(state))} disabled={history.future.length === 0}>
          חזור
        </Button>
        <Button type="button" variant="secondary" size="sm" onClick={download}>JSON</Button>
        <Button type="button" variant="secondary" size="sm" onClick={saveOnDevice}>שמירה במכשיר</Button>
        <Button type="button" variant="secondary" size="sm" onClick={openFromDevice}>פתיחה מהמכשיר</Button>
        {onExportPdf ? (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              void onExportPdf(document).then((message) => setNotice(message));
            }}
          >
            PDF
          </Button>
        ) : null}
        <label className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-[var(--pf-border-strong)] px-3 text-sm">
          טעינה
          <input
            className="sr-only"
            type="file"
            accept="application/json"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              void file.text().then((text) => {
                try {
                  const loaded = parsePanelDocument(JSON.parse(text));
                  setHistory(historyFrom(loaded));
                  setNotice(null);
                } catch {
                  setNotice('הקובץ אינו מסמך לוח בגרסה 1');
                }
              });
            }}
          />
        </label>
        {onSave ? (
          <Button
            type="button"
            size="sm"
            disabled={saving}
            onClick={() => {
              setSaving(true);
              void onSave(document).then((message) => {
                setNotice(message);
                setSaving(false);
              });
            }}
          >
            שמירה
          </Button>
        ) : null}
      </header>
      <p className="text-sm text-[var(--pf-text-secondary)]">
        רוחב בלי דגם מאומת הוא משוער. סמל שחולץ אינו אביזר מאומת עד אישור במסך הספרייה. זהו מודל מבני, לא בדיקת תקן.
      </p>
      {notice ? <p className="text-sm text-[var(--pf-status-warning-fg)]" role="status">{notice}</p> : null}
      <div className="flex min-w-0 flex-wrap gap-1" role="tablist">
        {VIEWS.map((item) => (
          <Button key={item.id} type="button" size="sm" variant={view === item.id ? 'primary' : 'secondary'} onClick={() => setView(item.id)}>
            {item.label}
          </Button>
        ))}
        {view === 'front' || view === 'sld' ? (
          <>
            <Button type="button" size="sm" variant="ghost" onClick={() => setScale((value) => Math.max(0.6, value - 0.2))}>הקטן</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setScale((value) => Math.min(2, value + 0.2))}>הגדל</Button>
          </>
        ) : null}
      </div>
      <div className="grid min-w-0 gap-3 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0">
          {view === 'front' ? (
            <PanelFront
              devices={board.devices}
              rails={board.rails}
              selectedId={selectedId}
              scale={scale}
              onSelect={setSelectedId}
              onDropItem={(railId, moduleIndex, libraryItemId) => {
                const placement = estimatedPlacement(libraryItemId);
                apply(placeDevice(document, { libraryItemId, ...placement, railId, moduleIndex }));
              }}
            />
          ) : null}
          {view === 'sld' ? (
            <PanelSingleLine document={document} selectedId={selectedId} onSelect={setSelectedId} scale={scale} />
          ) : null}
          {view === 'circuits' ? <PanelCircuits document={document} selectedId={selectedId} onSelect={setSelectedId} /> : null}
          {view === 'boq' ? <PanelBoq document={document} onSelect={setSelectedId} /> : null}
          {view === 'library' ? (
            <div className="flex min-w-0 flex-col gap-2" data-testid="panel-library">
              <input
                className="min-h-11 rounded border border-[var(--pf-border-strong)] bg-[var(--pf-surface)] px-3"
                value={query}
                placeholder="חיפוש סמל"
                onChange={(event) => setQuery(event.target.value)}
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  let next = document;
                  for (const symbol of symbols) {
                    if (symbolStatus(next, symbol.name) === 'extracted') next = setApproval(next, symbol.name, 'approved');
                  }
                  setHistory((state) => commitHistory(state, next));
                }}
              >
                אשר את הרשימה המוצגת
              </Button>
              <ul className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                {symbols.map((symbol) => {
                  const status = symbolStatus(document, symbol.name);
                  const peers = groups.find((group) => group.names.includes(symbol.name));
                  return (
                    <li key={symbol.name} className="flex min-w-0 flex-col gap-2 rounded border border-[var(--pf-border)] p-2">
                      <span
                        className="h-20 text-[var(--pf-text-primary)] [&_svg]:h-full [&_svg]:w-full"
                        dangerouslySetInnerHTML={{ __html: symbol.svg }}
                      />
                      <div className="text-sm font-medium">{symbol.name}</div>
                      <div className="text-xs text-[var(--pf-text-secondary)]">
                        3031-SW.dwg · {status === 'extracted' ? 'חולץ' : status === 'approved' ? 'אושר' : 'לא סמל'}
                        {symbol.hint ? ` · ${symbol.hint}` : ''}
                      </div>
                      {peers ? <div className="text-xs">הצעת טביעה, בלי איחוד: {peers.names.join(', ')}</div> : null}
                      <div className="flex flex-wrap gap-1">
                        <Button type="button" size="sm" variant="secondary" onClick={() => setHistory((state) => commitHistory(state, setApproval(document, symbol.name, 'approved')))}>אשר</Button>
                        <Button type="button" size="sm" variant="ghost" onClick={() => setHistory((state) => commitHistory(state, setApproval(document, symbol.name, 'not_a_symbol')))}>לא סמל</Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
        <aside className="flex min-w-0 flex-col gap-2">
          <div className="text-sm font-medium">ספריית הצבה</div>
          <div className="flex max-h-40 flex-col gap-1 overflow-auto">
            {extractedSymbols()
              .filter((symbol) => symbolStatus(document, symbol.name) !== 'not_a_symbol' && symbol.pathCount > 0)
              .map((symbol) => (
                <button
                  key={symbol.name}
                  type="button"
                  draggable
                  className="min-h-11 rounded border border-[var(--pf-border)] px-2 text-start text-sm"
                  onDragStart={(event) => event.dataTransfer.setData('text/panel-symbol', symbol.name)}
                  onClick={() => {
                    const placement = estimatedPlacement(symbol.name);
                    apply(placeDevice(document, { libraryItemId: symbol.name, ...placement, description: symbol.name }));
                  }}
                >
                  {symbol.name}
                  <span className="block text-xs text-[var(--pf-text-secondary)]">רוחב משוער {estimatedPlacement(symbol.name).widthModules}</span>
                </button>
              ))}
          </div>
          {selected ? (
            <form
              className="flex flex-col gap-2 rounded border border-[var(--pf-border)] p-2"
              data-testid="device-editor"
              onSubmit={(event) => event.preventDefault()}
            >
              <div className="text-sm font-medium">{selected.tag}</div>
              <label className="text-xs">
                תיאור
                <input
                  className="mt-1 min-h-11 w-full rounded border border-[var(--pf-border)] px-2"
                  value={selected.rating.description}
                  onChange={(event) =>
                    apply(updateDevice(document, selected.id, { rating: { ...selected.rating, description: event.target.value } }))
                  }
                />
              </label>
              <label className="text-xs">
                זרם
                <input
                  className="mt-1 min-h-11 w-full rounded border border-[var(--pf-border)] px-2"
                  data-testid="device-amps"
                  type="number"
                  value={selected.rating.amps ?? ''}
                  onChange={(event) =>
                    apply(
                      updateDevice(document, selected.id, {
                        rating: { ...selected.rating, amps: event.target.value === '' ? null : Number(event.target.value) },
                      }),
                    )
                  }
                />
              </label>
              <label className="text-xs">
                הזנה
                <select
                  className="mt-1 min-h-11 w-full rounded border border-[var(--pf-border)] px-2"
                  value={board.links.find((link) => link.toDeviceId === selected.id && link.role === 'power')?.fromId ?? ''}
                  onChange={(event) => {
                    const fromId = event.target.value;
                    const fromKind = document.sources.some((source) => source.id === fromId) ? 'source' : 'device';
                    apply(setPowerFeed(document, selected.id, fromId, fromKind));
                  }}
                >
                  {document.sources.map((source) => (
                    <option key={source.id} value={source.id}>{source.name}</option>
                  ))}
                  {board.devices
                    .filter((device) => device.id !== selected.id)
                    .map((device) => (
                      <option key={device.id} value={device.id}>{device.tag}</option>
                    ))}
                </select>
              </label>
              <div className="text-xs text-[var(--pf-text-secondary)]">
                {symbolByName(selected.libraryItemId)?.name} · {symbolStatus(document, selected.libraryItemId)} · הדקים לא מאומתים
              </div>
              <div className="flex flex-wrap gap-1">
                <Button type="button" size="sm" variant="secondary" onClick={() => apply(duplicateDevice(document, selected.id))}>שכפל</Button>
                <Button type="button" size="sm" variant="dangerGhost" onClick={() => apply(deleteDevice(document, selected.id))}>מחק</Button>
              </div>
            </form>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => apply(addCircuit(document, 'מעגל חדש'))}
          >
            מעגל חדש
          </Button>
          {selected?.circuitId ? (
            <Button type="button" size="sm" variant="ghost" onClick={() => apply(duplicateCircuit(document, selected.circuitId!))}>
              שכפל מעגל
            </Button>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
