'use client';

import { useEffect, useMemo, useRef, useState, type ChangeEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { Maximize2, Minimize2, Minus, Plus, Redo2, Undo2 } from 'lucide-react';
import { createPortal } from 'react-dom';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  CATALOG,
  catalogById,
  catalogCategories,
  catalogFamilies,
  catalogFields,
  CATALOG_AMPS,
  CATALOG_CURVES,
  CATALOG_KA,
  CATALOG_POLES,
  CATALOG_RESIDUAL,
  composeCatalogItem,
  equipmentLabel,
  familyOf,
  type CatalogItem,
  type DeviceFamily,
} from '../domain/catalog';
import { boardKindLabel, boardKinds, cabinetSize, resizeCabinet } from '../domain/cabinet';
import { drawingContext, drawingGaps, pageToSvg, singleLinePages } from '../domain/drawing';
import { chooseFrontPages } from '../domain/physical-draw';
import { renderPanelDxf } from '../domain/dxf';
import { controlSheetViews, updateDraftNote, type TemplatePart } from '../domain/control-templates';
import type { FrontFit } from './front-fit';
import { addEmptyBoard, deleteBoard, duplicateBoard, duplicateTypical, feedTree, renameActiveBoard, selectBoard, setBoardFeed, updateActiveBoard } from '../domain/multi-board';
import { PanelAids } from './panel-aids';
import { PanelFeedPlan } from './panel-feed-plan';
import { PanelLineup } from './panel-lineup';
import { PanelStructure } from './panel-structure';
import {
  activeBoard,
  addCircuit,
  commitHistory,
  deleteDevice,
  duplicateDevice,
  duplicateDevices,
  historyFrom,
  parsePanelDocument,
  moveDevice,
  moveDevices,
  placeCopies,
  redoHistory,
  setApproval,
  setPowerFeed,
  setPowerFeeds,
  setSupplySource,
  setSupplyCable,
  setSupplyVoltage,
  clearPowerFeeds,
  suggestPowerFeeds,
  devicesWithoutSupply,
  toggleBusbar,
  undoHistory,
  updateCircuit,
  updateDevice,
  type HistoryState,
} from '../domain/document';
import { incomingFeed, setIncomingFeedCable } from '../domain/feed-structure';
import { preservePlacement, reflectDeviceRating, reflectDeviceRatings } from '../domain/schedule';
import { candidateSymbols } from '../domain/candidate-symbols';
import { extractedSymbols, geometryGroups, symbolStatus } from '../domain/library';
import type { PanelDocument } from '../domain/types';
import { ReadyCircuits } from './panel-ready-circuits';
import { PanelFront } from './panel-front';
import { PanelPlate } from './panel-plate';
import { FitSheet, PanelBoq, PanelCircuits, PanelLabels, PanelSingleLine } from './panel-projections';
import { PanelSchedule } from './panel-schedule';
import { PanelSchematic } from './panel-schematic';
import { DeviceFace } from './device-glyph';

type View = 'front' | 'sld' | 'split' | 'circuits' | 'schedule' | 'boq' | 'labels' | 'library' | 'plate' | 'control' | 'ready';
export type PanelExportKind = 'front' | 'sld' | 'circuits' | 'boq' | 'labels' | 'set' | 'cables' | 'terminals' | 'feeds' | 'controls' | 'plate' | 'assembly' | 'door' | 'fields' | 'interior' | 'side' | 'top' | 'section' | 'architecture';

const VIEWS: readonly { id: View; label: string }[] = [
  { id: 'front', label: 'חזית' },
  { id: 'sld', label: 'חד־קווי' },
  { id: 'split', label: 'משולב' },
  { id: 'plate', label: 'פלטת הרכבה' },
  { id: 'control', label: 'פיקוד' },
  { id: 'ready', label: 'מעגלים מוכנים' },
  { id: 'schedule', label: 'רשימת מעגלים' },
  { id: 'circuits', label: 'מעגלים' },
  { id: 'boq', label: 'כמויות' },
  { id: 'labels', label: 'שילוט' },
];

const RECENT_KEY = 'exlfy.panel-designer.recent';
const FAVORITE_KEY = 'exlfy.panel-designer.favorites';
const PERSONAL_KEY = 'exlfy.panel-designer.templates';
const VIEW_KEY = 'exlfy.panel-designer.view';

function readPrefs(): { catalogOpen: boolean; propertiesOpen: boolean; splitRatio: number; catalogWidth: number; propertiesWidth: number; view: View | null } {
  const fallback = { catalogOpen: true, propertiesOpen: true, splitRatio: 55, catalogWidth: 280, propertiesWidth: 260, view: null as View | null };
  if (typeof window === 'undefined') return fallback;
  try {
    const parsed = JSON.parse(window.localStorage.getItem(VIEW_KEY) ?? '{}') as Partial<typeof fallback> & { view?: string };
    const view = parsed.view === 'front' || parsed.view === 'sld' || parsed.view === 'split' ? parsed.view : null;
    return {
      catalogOpen: parsed.catalogOpen !== false,
      propertiesOpen: parsed.propertiesOpen !== false,
      splitRatio: typeof parsed.splitRatio === 'number' ? Math.min(75, Math.max(25, parsed.splitRatio)) : fallback.splitRatio,
      catalogWidth: typeof parsed.catalogWidth === 'number' ? parsed.catalogWidth : fallback.catalogWidth,
      propertiesWidth: typeof parsed.propertiesWidth === 'number' ? parsed.propertiesWidth : fallback.propertiesWidth,
      view,
    };
  } catch {
    return fallback;
  }
}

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
  const [view, setView] = useState<View>(() => (initialView === 'front' ? readPrefs().view ?? 'front' : initialView));
  const [fieldFocus, setFieldFocus] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId);
  const [selectedIds, setSelectedIds] = useState<string[]>(() => (initialSelectedId ? [initialSelectedId] : []));
  const [pickFeed, setPickFeed] = useState(false);
  const [copies, setCopies] = useState(1);
  const [addRail, setAddRail] = useState('');
  const [catalogWidth, setCatalogWidth] = useState(() => readPrefs().catalogWidth);
  const [propertiesWidth, setPropertiesWidth] = useState(() => readPrefs().propertiesWidth);
  const [catalogOpen, setCatalogOpen] = useState(() => readPrefs().catalogOpen);
  const [propertiesOpen, setPropertiesOpen] = useState(() => readPrefs().propertiesOpen);
  const [splitRatio, setSplitRatio] = useState(() => readPrefs().splitRatio);
  const [exportKind, setExportKind] = useState<PanelExportKind | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('הכל');
  const [poles, setPoles] = useState('הכל');
  const [frontZoom, setFrontZoom] = useState(1);
  const [sldZoom, setSldZoom] = useState(1);
  const [frontFit, setFrontFit] = useState<FrontFit>('natural');
  const [sldFit, setSldFit] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [persisted, setPersisted] = useState(persistedInitially);
  const saveRef = useRef(onSave);
  const [expanded, setExpanded] = useState(false);
  const [aidsOpen, setAidsOpen] = useState(false);
  const [armed, setArmed] = useState<CatalogItem | null>(null);
  const [dragWidth, setDragWidth] = useState(1);
  const [dragDeviceId, setDragDeviceId] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [favorites, setFavorites] = useState<string[]>(() => (typeof window === 'undefined' ? [] : readIds(FAVORITE_KEY)));
  const [personalTemplates, setPersonalTemplates] = useState<{ id: string; title: string; parts: TemplatePart[] }[]>(() => {
    if (typeof window === 'undefined') return [];
    try {
      const parsed = JSON.parse(window.localStorage.getItem(PERSONAL_KEY) ?? '[]') as { id: string; title: string; parts: TemplatePart[] }[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [recent, setRecent] = useState<string[]>(() => (typeof window === 'undefined' ? [] : readIds(RECENT_KEY)));
  const frontRef = useRef<HTMLDivElement>(null);
  const sldRef = useRef<HTMLDivElement>(null);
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
    const drawing = view === 'front' || view === 'sld' || view === 'split' ? view : readPrefs().view;
    window.localStorage.setItem(VIEW_KEY, JSON.stringify({ catalogOpen, propertiesOpen, splitRatio, catalogWidth, propertiesWidth, view: drawing }));
  }, [catalogOpen, propertiesOpen, splitRatio, catalogWidth, propertiesWidth, view]);

  useEffect(() => {
    const bind = (node: HTMLElement | null, setZoom: (value: number | ((current: number) => number)) => void) => {
      if (!node) return () => undefined;
      const onWheel = (event: WheelEvent) => {
        if (!event.ctrlKey && !event.metaKey) return;
        event.preventDefault();
        setZoom((current) => Math.max(0.6, Math.min(2.4, current + (event.deltaY < 0 ? 0.08 : -0.08))));
      };
      node.addEventListener('wheel', onWheel, { passive: false });
      return () => node.removeEventListener('wheel', onWheel);
    };
    const stopFront = bind(frontRef.current, setFrontZoom);
    const stopSld = bind(sldRef.current, setSldZoom);
    return () => {
      stopFront();
      stopSld();
    };
  }, [view, expanded]);

  useEffect(() => {
    if (!expanded) return;
    const previous = window.document.body.style.overflow;
    window.document.body.style.overflow = 'hidden';
    return () => {
      window.document.body.style.overflow = previous;
    };
  }, [expanded]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing = target != null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT');
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' && !typing) {
        event.preventDefault();
        setHistory((state) => (event.shiftKey ? redoHistory(state) : undoHistory(state)));
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y' && !typing) {
        event.preventDefault();
        setHistory((state) => redoHistory(state));
      } else if (!typing && event.key === 'Escape') {
        setPickFeed(false);
        setSelectedIds([]);
        setSelectedId(null);
      } else if (!typing && (event.key === 'Delete' || event.key === 'Backspace') && selectedIds.length > 0) {
        event.preventDefault();
        let next = document;
        for (const id of selectedIds) {
          const result = deleteDevice(next, id);
          if (result.ok) next = result.document;
        }
        setHistory((state) => commitHistory(state, next));
        setSelectedIds([]);
        setSelectedId(null);
      } else if (!typing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        const ids = activeBoard(document).devices.map((device) => device.id);
        setSelectedIds(ids);
        setSelectedId(ids[0] ?? null);
      } else if (!typing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && selectedIds.length > 0) {
        event.preventDefault();
        const result = duplicateDevices(document, selectedIds);
        if (result.ok) setHistory((state) => commitHistory(state, result.document));
      }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [document, selectedIds]);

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

  function place(item: CatalogItem, railId?: string, moduleIndex?: number, count = 1) {
    remember(item);
    const result = placeCopies(document, {
      libraryItemId: item.id,
      poles: item.poles,
      widthModules: item.widthModules,
      railId: railId || addRail || undefined,
      moduleIndex,
      amps: item.amps,
      curve: item.curve,
      residualMa: item.residualMa,
      kiloAmps: item.kiloAmps,
      description: '',
    }, count);
    apply(result);
    if (result.ok) {
      const added = activeBoard(result.document).devices.at(-1);
      if (added) {
        setSelectedId(added.id);
        setSelectedIds([added.id]);
      }
    }
  }

  function choose(id: string, extend: boolean) {
    if (pickFeed) {
      const targets = selectedIds.filter((item) => item !== id);
      if (targets.length === 0) {
        setNotice('סמנו קודם את האביזרים שניזונים, ואז לחצו על המזין');
        setSelectedId(id);
        setSelectedIds([id]);
        return;
      }
      const fromKind = document.sources.some((source) => source.id === id) ? 'source' as const : 'device' as const;
      apply(setPowerFeeds(document, targets.map((toDeviceId) => ({ toDeviceId, fromId: id, fromKind }))));
      setPickFeed(false);
      return;
    }
    if (extend) {
      setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
    } else {
      setSelectedIds([id]);
    }
    setSelectedId(id);
  }

  function chooseMany(ids: readonly string[], extend: boolean) {
    if (ids.length === 0) return;
    setSelectedIds((current) => (extend ? [...new Set([...current, ...ids])] : [...ids]));
    setSelectedId(ids[0] ?? null);
  }

  function patchDocument(patch: Partial<PanelDocument>) {
    setHistory((state) => commitHistory(state, { ...state.present, ...patch }));
  }

  function connectSelection(fromId: string) {
    if (!fromId || selectedIds.length === 0) return;
    const targets = selectedIds.filter((id) => id !== fromId);
    if (targets.length === 0) return;
    const fromKind = document.sources.some((source) => source.id === fromId) ? 'source' as const : 'device' as const;
    apply(setPowerFeeds(document, targets.map((toDeviceId) => ({ toDeviceId, fromId, fromKind }))));
    setPickFeed(false);
  }

  function moveSelection(deviceId: string, railId: string, moduleIndex: number) {
    const device = board.devices.find((item) => item.id === deviceId);
    if (!device) return;
    const group = selectedIds.includes(deviceId) ? board.devices.filter((item) => selectedIds.includes(item.id)) : [device];
    const delta = moduleIndex - device.moduleIndex;
    const moved = group.length < 2
      ? moveDevice(document, deviceId, railId, moduleIndex)
      : moveDevices(document, group.map((item) => ({
        id: item.id,
        railId: item.railId === device.railId ? railId : item.railId,
        moduleIndex: item.railId === device.railId ? item.moduleIndex + delta : item.moduleIndex,
      })));
    if (!moved.ok) { apply(moved); return; }
    apply(preservePlacement(moved.document, group.map((item) => item.id)));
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
  const unfed = devicesWithoutSupply(document);
  const proposal = suggestPowerFeeds(document);
  const schematicOffer = suggestPowerFeeds(document.sources.length === 0
    ? { ...document, sources: [{ id: 'draft-src', kind: 'grid', name: 'מקור' }] }
    : document);
  const gaps = drawingGaps(document);
  const workStatus = board.devices.length === 0
    ? 'הזנה: הלוח ריק. הציבו אביזרים, ואז חברו הזנה. מיקום במסילה לא יוצר הזנה.'
    : document.sources.length === 0
      ? 'הזנה: לא הוגדר מקור. בלי מקור אין סכמה מחוברת.'
      : unfed.length > 0
        ? `הזנה: ${unfed.length} אביזרים בלי הזנה. סמנו אותם וחברו אותם למזין אחד, או אשרו הצעה.`
        : 'הזנה: כל האביזרים מחוברים למקור.';
  const dataStatus = gaps.length === 0
    ? 'נתונים: הדירוגים, התיאורים והסמלים שהוזנו שלמים. זו אינה בדיקת תקן.'
    : `נתונים: ${gaps.join(' · ')}`;
  const verifyStatus = 'אימות מקצועי: לא אומת. קווים מוצגים רק לקשרים שהוגדרו.';
  const feedShort = board.devices.length === 0
    ? 'לוח ריק'
    : document.sources.length === 0
      ? 'בלי מקור'
      : unfed.length > 0
        ? `${unfed.length} בלי הזנה`
        : 'הזנה מחוברת';
  const dataShort = gaps.length === 0 ? 'נתונים שלמים' : 'נתונים חסרים';
  const selectedDevices = board.devices.filter((device) => selectedIds.includes(device.id));
  const rcdFeed = selectedDevices.find((device) => familyOf(device) === 'rcd' || familyOf(device) === 'rcbo');
  const mainDevice = board.devices.find((device) => familyOf(device) === 'main');
  const rcdDevices = board.devices.filter((device) => familyOf(device) === 'rcd' || familyOf(device) === 'rcbo');
  const rcdTargets = rcdFeed ? selectedDevices.filter((device) => device.id !== rcdFeed.id) : [];

  const focusRails = fieldFocus ? board.rails.filter((rail) => rail.sectionId === fieldFocus) : board.rails;
  const focusRailIds = new Set(focusRails.map((rail) => rail.id));
  const focusDevices = fieldFocus
    ? board.devices.filter((device) => device.sectionId === fieldFocus || focusRailIds.has(device.railId))
    : board.devices;
  const frontPane = (
    <div className="flex min-w-0 flex-col gap-2">
      <PanelLineup board={board} activeId={fieldFocus} onSelect={setFieldFocus} />
      {fieldFocus ? <p className="text-xs" data-testid="field-front-label">חזית שדה {board.sections.find((section) => section.id === fieldFocus)?.name ?? ''}</p> : null}
      <PanelFront
      devices={focusDevices}
      rails={[...focusRails].sort((a, b) => a.order - b.order)}
      selectedId={selectedId}
      selectedIds={selectedIds}
      zoom={frontZoom}
      fit={frontFit}
      armedId={armed?.id ?? null}
      dragWidth={dragWidth}
      dragDeviceId={dragDeviceId}
      onSelect={choose}
      onSelectMany={chooseMany}
      onDropItem={(railId, moduleIndex, libraryItemId) => {
        const item = catalogById(libraryItemId);
        if (item) place(item, railId, moduleIndex, 1);
      }}
      onMoveDevice={moveSelection}
      onArmSlot={(railId, moduleIndex) => {
        if (armed) place(armed, railId, moduleIndex);
      }}
    />
    </div>
  );
  const sldPane = (
    <PanelSingleLine
      document={document}
      companyName={companyName}
      selectedId={selectedId}
      selectedIds={selectedIds}
      zoom={sldZoom}
      fitHeight={sldFit}
      onSelect={choose}
    />
  );

  const iconButton = 'px-2';
  const frontTools = (
    <div className="mb-1 flex flex-wrap items-center gap-1 text-xs">
      <Button type="button" variant="ghost" size="sm" className={iconButton} title="הקטנה" aria-label="הקטנה" onClick={() => setFrontZoom((value) => Math.max(0.6, value - 0.15))}><Minus /></Button>
      <span className="min-w-10 text-center tabular-nums" title="אחוז זום">{frontFit === 'natural' && frontZoom === 1 ? 'עבודה' : `${Math.round(frontZoom * 100)}%`}</span>
      <Button type="button" variant="ghost" size="sm" className={iconButton} title="הגדלה" aria-label="הגדלה" onClick={() => setFrontZoom((value) => Math.min(2.4, value + 0.15))}><Plus /></Button>
      <Button type="button" variant="ghost" size="sm" title="גודל עבודה" onClick={() => { setFrontFit('natural'); setFrontZoom(1); }}>גודל עבודה</Button>
      <Button type="button" variant="ghost" size="sm" aria-label="התאמת החזית לרוחב" title="התאמה לרוחב" onClick={() => { setFrontFit('width'); setFrontZoom(1); }}>רוחב</Button>
      <Button type="button" variant="ghost" size="sm" aria-label="התאמת החזית לחלון" title="התאמה לחלון" onClick={() => { setFrontFit('window'); setFrontZoom(1); }}>חלון</Button>
      <Button type="button" variant="ghost" size="sm" title="אחרי הגדלה או התאמה לחלון גוללים את שטח העבודה" onClick={() => { setFrontFit('window'); setFrontZoom(1); }}>ניווט</Button>
    </div>
  );

  const sldTools = (
    <div className="mb-1 flex flex-wrap items-center gap-1 text-xs">
      {schematicOffer && unfed.length > 0 ? (
        <Button type="button" size="sm" onClick={() => {
          const base = document.sources.length === 0 ? setSupplySource(document, 'רשת') : { ok: true as const, document };
          if (!base.ok) return;
          const offer = suggestPowerFeeds(base.document);
          if (!offer) return;
          apply(setPowerFeeds(base.document, offer.steps));
        }}>אשר את הצעת הסכמה</Button>
      ) : null}
      {schematicOffer && unfed.length > 0 ? <span className="text-[var(--pf-text-secondary)]">{schematicOffer.summary}</span> : null}
      <Button type="button" variant="ghost" size="sm" className={iconButton} title="הקטנה" aria-label="הקטנת החד־קווי" onClick={() => setSldZoom((value) => Math.max(0.6, value - 0.15))}><Minus /></Button>
      <span className="min-w-10 text-center tabular-nums">{sldZoom === 1 && !sldFit ? 'עמוד' : `${Math.round(sldZoom * 100)}%`}</span>
      <Button type="button" variant="ghost" size="sm" className={iconButton} title="הגדלה" aria-label="הגדלת החד־קווי" onClick={() => setSldZoom((value) => Math.min(2.4, value + 0.15))}><Plus /></Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => { setSldFit(false); setSldZoom(1); }}>גודל עמוד</Button>
      <Button type="button" variant="ghost" size="sm" aria-label="התאמת החד־קווי לרוחב" title="התאמה לרוחב" onClick={() => { setSldFit(false); setSldZoom(1); }}>רוחב</Button>
      <Button type="button" variant="ghost" size="sm" aria-label="התאמת החד־קווי לחלון" title="התאמה לחלון" onClick={() => { setSldFit(true); setSldZoom(1); }}>חלון</Button>
      <Button type="button" variant="ghost" size="sm" title="גלילה בתוך שטח החד־קווי" onClick={() => { setSldFit(true); setSldZoom(1); }}>ניווט</Button>
      <details className="text-xs">
        <summary className="cursor-pointer list-none rounded px-2 py-1 [&::-webkit-details-marker]:hidden">תצוגה</summary>
        <div className="mt-1 flex flex-col gap-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] p-2">
          <label className="flex items-center gap-1"><input type="checkbox" checked={document.showPhases === true} onChange={(event) => patchDocument({ showPhases: event.target.checked })} /> סימון פאזות</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={document.showBreaking === true} onChange={(event) => patchDocument({ showBreaking: event.target.checked })} /> כושר ניתוק</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={document.showCircuitIndex !== false} onChange={(event) => patchDocument({ showCircuitIndex: event.target.checked })} /> מספור מעגלים</label>
          <label className="flex items-center gap-1"><input type="checkbox" checked={document.showCircuitLabels !== false} onChange={(event) => patchDocument({ showCircuitLabels: event.target.checked })} /> תיאורי מעגלים</label>
          <label className="flex items-center gap-1">גיליון
            <select aria-label="גודל גיליון" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1" value={document.sheetSize ?? 'A3'} onChange={(event) => patchDocument({ sheetSize: event.target.value as PanelDocument['sheetSize'] })}>
              <option value="A4">A4</option>
              <option value="A3">A3</option>
              <option value="A2">A2</option>
              <option value="A1">A1</option>
            </select>
          </label>
        </div>
      </details>
      {view === 'split' ? <Button type="button" variant="ghost" size="sm" onClick={() => setView('sld')}>הרחבת חד־קווי</Button> : null}
    </div>
  );

  const shell = (
    <div
      className={`${expanded ? 'fixed inset-0 z-[70] overflow-hidden bg-[var(--pf-surface)] p-3' : 'overflow-x-hidden'} flex min-w-0 flex-col gap-1`}
      style={expanded ? { zIndex: 70 } : undefined}
      dir="rtl"
      data-testid="panel-designer"
    >
      <header className="sticky top-0 z-20 flex min-w-0 flex-wrap items-center gap-1 bg-[var(--pf-surface)] py-1">
        {onBack ? <Button type="button" variant="ghost" size="sm" onClick={onBack}>הלוחות</Button> : null}
        <input
          aria-label="שם הלוח"
          className="min-w-0 flex-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-2 py-1 text-base font-semibold"
          value={board.name}
          onChange={(event) => setHistory((state) => commitHistory(state, renameActiveBoard(state.present, event.target.value)))}
        />
        <span className="text-xs text-[var(--pf-text-secondary)]" data-testid="module-count" title={workStatus}>{used} בשימוש · {Math.max(0, capacity - used)} פנויים</span>
        <details className="relative text-xs text-[var(--pf-text-secondary)]">
          <summary className="cursor-pointer list-none rounded px-1 py-1 [&::-webkit-details-marker]:hidden">{feedShort} · {dataShort} · לא אומת</summary>
          <div className="absolute z-30 mt-1 flex w-72 max-w-[80vw] flex-col gap-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] p-2 text-[var(--pf-text-primary)] shadow">
            <span data-testid="work-status">{workStatus}</span>
            <span data-testid="data-status">{dataStatus}</span>
            <span data-testid="verify-status">{verifyStatus}</span>
          </div>
        </details>
        <Button type="button" variant="ghost" size="sm" className={iconButton} title="בטל" aria-label="בטל" onClick={() => setHistory((state) => undoHistory(state))} disabled={history.past.length === 0}><Undo2 /></Button>
        <Button type="button" variant="ghost" size="sm" className={iconButton} title="חזור" aria-label="חזור" onClick={() => setHistory((state) => redoHistory(state))} disabled={history.future.length === 0}><Redo2 /></Button>
        <Button type="button" variant="ghost" size="sm" className={iconButton} title={expanded ? 'יציאה ממסך מלא' : 'מסך מלא'} aria-label={expanded ? 'יציאה ממסך מלא' : 'מסך מלא'} onClick={() => setExpanded((value) => !value)}>{expanded ? <Minimize2 /> : <Maximize2 />}</Button>
        {onSave ? <Button type="button" size="sm" onClick={() => void save()} disabled={saving}>{saving ? 'שומר…' : 'שמירה'}</Button> : null}
        <DropdownMenu dir="rtl">
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="secondary" size="sm" data-testid="documents-menu">מסמכים</Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="z-[80] w-max min-w-64" data-testid="documents-panel">
            <DropdownMenuGroup>
              <DropdownMenuLabel>תוכניות</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setExportKind('front')}>חזית הלוח</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('sld')}>סכמה חד־קווית</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('circuits')}>טבלת מעגלים</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('controls')}>רשימת פיקודים</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('assembly')}>שרטוט הרכבה</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('plate')}>פלטת הרכבה</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('door')}>דלת הלוח</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('fields')}>חזית שדה</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('interior')}>פנים שדה</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('side')}>מבט צד</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('top')}>מבט על</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('section')}>חתך</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('architecture')}>ארכיטקטורת הזנות</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('cables')}>רשימת כבלים</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('terminals')}>רשימת מהדקים</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('feeds')}>רשימת הזנות</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('labels')}>שילוט</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setExportKind('set')}>סט תוכניות</DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>כמויות</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setExportKind('boq')}>כתב כמויות</DropdownMenuItem>
              {onExportExcel ? <DropdownMenuItem onSelect={() => void onExportExcel(document).then(setNotice)}>אקסל כמויות</DropdownMenuItem> : null}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel>ייבוא וייצוא</DropdownMenuLabel>
              <DropdownMenuItem onSelect={() => setPreview(true)}>תצוגה מקדימה</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => downloadJson(document)}>ייצוא JSON</DropdownMenuItem>
              <DropdownMenuItem onSelect={(event) => event.preventDefault()}>
                <label className="cursor-pointer">
                  ייבוא JSON
                  <input type="file" accept="application/json" className="sr-only" onChange={(event) => importJson(event, setHistory, setNotice)} />
                </label>
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="flex min-w-0 flex-wrap items-center gap-1" data-testid="board-bar">
        <details className="text-xs">
          <summary className="cursor-pointer list-none rounded border border-[var(--pf-border)] px-2 py-1 [&::-webkit-details-marker]:hidden">ניהול לוחות{document.boards.length > 1 ? ` · ${document.boards.length}` : ''}</summary>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] p-2">
            {document.boards.map((item) => (
              <Button key={item.id} type="button" size="sm" variant={item.id === board.id ? 'primary' : 'ghost'} onClick={() => apply(selectBoard(document, item.id))}>{item.name}</Button>
            ))}
            <Button type="button" variant="secondary" size="sm" onClick={() => apply(addEmptyBoard(document))}>לוח נוסף</Button>
            <Button type="button" variant="secondary" size="sm" aria-label="שכפול לוח" title="שכפול לוח" onClick={() => apply(duplicateBoard(document))}>שכפול</Button>
            <Button type="button" variant="secondary" size="sm" onClick={() => {
              const count = Number((window.document.getElementById('typical-count') as HTMLInputElement | null)?.value);
              const total = Math.max(1, Math.min(40, Math.floor(count) || 1));
              apply(duplicateTypical(document, Array.from({ length: total }, (_, index) => `${board.name} ${index + 1}`)));
            }}>שכפול טיפוסי</Button>
            <input id="typical-count" aria-label="מספר עותקים טיפוסיים" className="w-12 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" type="number" min={1} max={40} defaultValue={2} />
            <Button type="button" variant="secondary" size="sm" onClick={() => apply(deleteBoard(document, board.id))} disabled={document.boards.length < 2}>מחיקת לוח</Button>
            <select aria-label="כיוון סידור האביזרים" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={board.mountDirection === 'ltr' ? 'ltr' : 'rtl'} onChange={(event) => setHistory((state) => commitHistory(state, updateActiveBoard(state.present, { mountDirection: event.target.value === 'ltr' ? 'ltr' : 'rtl' })))}>
              <option value="rtl">סידור מימין לשמאל</option>
              <option value="ltr">סידור משמאל לימין</option>
            </select>
            <select aria-label="סוג לוח" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={board.kind} onChange={(event) => setHistory((state) => commitHistory(state, updateActiveBoard(state.present, { kind: event.target.value as typeof board.kind })))}>
              {boardKinds().map((kind) => <option key={kind} value={kind}>{boardKindLabel(kind)}</option>)}
            </select>
            <input aria-label="מיקום לוח" className="w-24 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" placeholder="מיקום" value={board.location ?? ''} onChange={(event) => setHistory((state) => commitHistory(state, updateActiveBoard(state.present, { location: event.target.value })))} />
            <input aria-label="מספר תוכנית ללוח" className="w-24 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" placeholder="מספר תוכנית" value={board.drawingNumber ?? ''} onChange={(event) => setHistory((state) => commitHistory(state, updateActiveBoard(state.present, { drawingNumber: event.target.value })))} />
            <input aria-label="גרסת לוח" className="w-14 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" placeholder="גרסה" value={board.revision ?? ''} onChange={(event) => setHistory((state) => commitHistory(state, updateActiveBoard(state.present, { revision: event.target.value })))} />
            <select aria-label="הזנה מלוח אחר" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={board.fedFromBoardId ?? ''} onChange={(event) => apply(setBoardFeed(document, board.id, event.target.value || null))}>
              <option value="">בלי הזנה מלוח</option>
              {document.boards.filter((item) => item.id !== board.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
            {document.boards.length > 1 ? (
              <ul className="flex w-full flex-wrap gap-2 text-[var(--pf-text-secondary)]" data-testid="feed-tree">
                {feedTree(document).map((node) => {
                  const parent = document.boards.find((item) => item.id === node.fedFromBoardId);
                  return <li key={node.id}>{parent ? `${node.name} מוזן מ${parent.name}` : `${node.name} עצמאי`}</li>;
                })}
              </ul>
            ) : null}
          </div>
        </details>
      </div>
      <details className="text-sm" data-testid="feed-bar">
        <summary className="cursor-pointer list-none text-xs text-[var(--pf-text-secondary)] [&::-webkit-details-marker]:hidden">הזנות · {feedShort}</summary>
      <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2 rounded border border-[var(--pf-border)] p-2">
        <label className="flex items-center gap-1">מקור
          <input
            aria-label="מקור הזנה"
            className="w-28 rounded border border-[var(--pf-border)] px-2 py-1"
            defaultValue={document.sources[0]?.name ?? ''}
            key={document.sources[0]?.id ?? 'none'}
            onBlur={(event) => apply(setSupplySource(document, event.target.value))}
          />
        </label>
        <label className="flex items-center gap-1">{incomingFeed(document, board) ? 'כבל מהמעגל' : 'כבל'}
          <input
            aria-label={incomingFeed(document, board) ? 'כבל הזנה מהמעגל המזין' : 'כבל הזנה'}
            className="w-28 rounded border border-[var(--pf-border)] px-2 py-1"
            placeholder="סוג וחתך"
            defaultValue={incomingFeed(document, board)?.cable ?? document.sources[0]?.cable ?? ''}
            key={incomingFeed(document, board)
              ? `feed-${board.fedFromCircuitId ?? ''}-${incomingFeed(document, board)?.cable ?? ''}`
              : `${document.sources[0]?.id ?? 'none'}-${document.sources[0]?.cable ?? ''}`}
            onBlur={(event) => apply(incomingFeed(document, board)
              ? setIncomingFeedCable(document, board.id, event.target.value)
              : setSupplyCable(document, event.target.value))}
          />
        </label>
        <label className="flex items-center gap-1">מתח
          <input
            aria-label="מתח הזנה"
            className="w-24 rounded border border-[var(--pf-border)] px-2 py-1"
            placeholder="כטקסט"
            defaultValue={document.sources[0]?.voltage ?? ''}
            key={`${document.sources[0]?.id ?? 'none'}-voltage`}
            onBlur={(event) => apply(setSupplyVoltage(document, event.target.value))}
          />
        </label>
        <Button type="button" variant="secondary" size="sm" onClick={() => setSelectedIds(unfed.map((device) => device.id))} disabled={unfed.length === 0}>סמן ללא הזנה</Button>
        <Button type="button" variant={pickFeed ? 'primary' : 'secondary'} size="sm" onClick={() => setPickFeed((value) => !value)} data-testid="pick-feed">{pickFeed ? 'לחצו על המזין' : 'חבר בלחיצה'}</Button>
        <label className="flex items-center gap-1">חבר את הסימון אל
          <select aria-label="מזין לקבוצה" className="rounded border border-[var(--pf-border)] px-1 py-1" value="" onChange={(event) => { connectSelection(event.target.value); event.target.value = ''; }}>
            <option value="">בחרו מזין</option>
            {document.sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
            {board.devices.map((device) => <option key={device.id} value={device.id}>{device.tag} · {equipmentLabel(device)}</option>)}
          </select>
        </label>
        <Button type="button" variant="secondary" size="sm" onClick={() => apply(clearPowerFeeds(document, selectedIds))} disabled={selectedIds.length === 0}>נתק הזנה</Button>
        {mainDevice ? <Button type="button" variant="secondary" size="sm" disabled={selectedIds.length === 0} onClick={() => connectSelection(mainDevice.id)}>שייך לפס אחרי הראשי</Button> : null}
        {rcdDevices.length > 0 ? (
          <label className="flex items-center gap-1">שייך לפחת
            <select aria-label="פחת לקבוצה" className="rounded border border-[var(--pf-border)] px-1 py-1" value="" onChange={(event) => { connectSelection(event.target.value); event.target.value = ''; }}>
              <option value="">בחרו פחת</option>
              {rcdDevices.map((device) => <option key={device.id} value={device.id}>{device.tag} · {equipmentLabel(device)}</option>)}
            </select>
          </label>
        ) : null}
        {proposal ? <Button type="button" size="sm" data-testid="approve-feed" onClick={() => apply(setPowerFeeds(document, proposal.steps))}>אשר הצעה</Button> : null}
        {rcdFeed && rcdTargets.length > 0 ? (
          <Button type="button" size="sm" onClick={() => apply(setPowerFeeds(document, rcdTargets.map((device) => ({ toDeviceId: device.id, fromId: rcdFeed.id, fromKind: 'device' as const }))))}>
            קבוצת פחת
          </Button>
        ) : null}
        {proposal ? <span className="text-xs text-[var(--pf-text-secondary)]">{proposal.summary}</span> : null}
      </div>
      </details>
      {notice ? <p className="text-sm text-[var(--pf-text-secondary)]" role="status">{notice}</p> : null}
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {VIEWS.map((item) => (
          <Button key={item.id} type="button" size="sm" variant={view === item.id ? 'primary' : 'ghost'} onClick={() => setView(item.id)}>
            {item.label}
          </Button>
        ))}
        <details className="text-xs">
          <summary className="cursor-pointer list-none rounded px-2 py-1 text-[var(--pf-text-secondary)] [&::-webkit-details-marker]:hidden">הגדרות ארון</summary>
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] p-2">
            <label className="flex items-center gap-1">מסילות
              <input aria-label="שורות" className="w-14 rounded border border-[var(--pf-border)] px-1" defaultValue={size.rows} id="cabinet-rows" />
            </label>
            <label className="flex items-center gap-1">מודולים
              <input aria-label="מודולים" className="w-14 rounded border border-[var(--pf-border)] px-1" defaultValue={size.modules} id="cabinet-modules" />
            </label>
            <label className="flex items-center gap-1">שדות
              <input aria-label="שדות" className="w-14 rounded border border-[var(--pf-border)] px-1" defaultValue={size.fields} id="cabinet-fields" />
            </label>
            <Button type="button" variant="secondary" size="sm" onClick={() => {
              const rows = Number((window.document.getElementById('cabinet-rows') as HTMLInputElement | null)?.value);
              const modules = Number((window.document.getElementById('cabinet-modules') as HTMLInputElement | null)?.value);
              const fields = Number((window.document.getElementById('cabinet-fields') as HTMLInputElement | null)?.value);
              apply(resizeCabinet(document, rows, modules, fields));
            }}>עדכון ארון</Button>
            <Button type="button" variant={board.busbars.some((bar) => bar.name === 'פס אפס') ? 'primary' : 'ghost'} size="sm" onClick={() => apply(toggleBusbar(document, 'פס אפס'))}>פס אפס</Button>
            <Button type="button" variant={board.busbars.some((bar) => bar.name === 'פס הארקה') ? 'primary' : 'ghost'} size="sm" onClick={() => apply(toggleBusbar(document, 'פס הארקה'))}>פס הארקה</Button>
            <PanelAids document={document} mode="envelope" onEnvelope={(envelope) => setHistory((state) => commitHistory(state, updateActiveBoard(state.present, { envelope })))} />
          </div>
        </details>
        <Button type="button" variant={aidsOpen ? 'secondary' : 'ghost'} size="sm" onClick={() => setAidsOpen((value) => !value)}>מחשבונים ותמחור</Button>
      </div>
      {aidsOpen ? (
        <div className="max-h-[50vh] overflow-auto rounded border border-[var(--pf-border)] p-2">
          <PanelAids document={document} mode="calculators" onEnvelope={(envelope) => setHistory((state) => commitHistory(state, updateActiveBoard(state.present, { envelope })))} />
        </div>
      ) : null}
      <details className="text-xs">
        <summary className="cursor-pointer list-none rounded border border-[var(--pf-border)] px-2 py-1 [&::-webkit-details-marker]:hidden">מבנה פיזי</summary>
        <div className="mt-1 rounded border border-[var(--pf-border)] p-2">
          <PanelStructure document={document} onApply={apply} />
        </div>
      </details>
      <details className="text-xs">
        <summary className="cursor-pointer list-none rounded border border-[var(--pf-border)] px-2 py-1 [&::-webkit-details-marker]:hidden">מערך הזנות</summary>
        <div className="mt-1 rounded border border-[var(--pf-border)] p-2">
          <PanelFeedPlan document={document} onApply={apply} />
        </div>
      </details>
      <div className="flex min-w-0 flex-col items-stretch gap-3 overflow-x-hidden lg:flex-row lg:items-start">
        {catalogOpen ? (
        <>
        <button type="button" aria-label="סגירת הקטלוג" className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setCatalogOpen(false)} />
        <aside aria-label="קטלוג" className="fixed inset-x-0 bottom-0 z-40 flex max-h-[70vh] w-full min-w-0 flex-col gap-2 overflow-hidden rounded-t-lg border border-[var(--pf-border)] bg-[var(--pf-surface)] p-2 text-[var(--pf-text-primary)] shadow-lg lg:sticky lg:top-2 lg:z-auto lg:max-h-[calc(100dvh-1rem)] lg:w-[var(--catalog-w)] lg:rounded-lg lg:shadow-none" style={{ ['--catalog-w' as string]: `${catalogWidth}px` }}>
          <div className="flex shrink-0 items-center justify-between gap-1">
            <span className="text-xs font-medium">קטלוג</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => setView('library')}>ניהול ספרייה</Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setCatalogOpen(false)}>סגירה</Button>
          </div>
          <FamilyPicker onChoose={setArmed} onDragItem={(item) => { setDragWidth(item.widthModules); setDragDeviceId(null); }} />
          <div className="flex shrink-0 flex-col gap-1">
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
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-auto">
            {recent.length > 0 ? <p className="text-xs text-[var(--pf-text-secondary)]">בשימוש לאחרונה</p> : null}
            {favorites.length > 0 ? <p className="text-xs text-[var(--pf-text-secondary)]">מועדפים</p> : null}
            {[...catalog].sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)) || Number(recent.includes(a.id)) - Number(recent.includes(b.id))).map((item) => (
              <button
                key={item.id}
                type="button"
                draggable
                data-testid={`catalog-${item.id}`}
                className={`flex min-h-14 shrink-0 cursor-grab items-center gap-2 rounded border bg-[var(--pf-surface)] p-1 text-start text-xs text-[var(--pf-text-primary)] ${armed?.id === item.id ? 'border-[var(--pf-text-brand)]' : 'border-[var(--pf-border)]'}`}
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
          <div className="flex shrink-0 flex-col gap-1 border-t border-[var(--pf-border)] pt-1">
            <p className="text-xs">{armed ? armed.name : 'לא נבחר אביזר'}</p>
            <div className="flex flex-wrap items-center gap-1">
              <label className="flex items-center gap-1 text-xs">כמות
                <input aria-label="כמות" className="w-14 rounded border border-[var(--pf-border)] px-1 py-1" type="number" min={1} max={40} value={copies} onChange={(event) => setCopies(Math.max(1, Math.min(40, Number(event.target.value) || 1)))} />
              </label>
              <select aria-label="מסילה להוספה" className="rounded border border-[var(--pf-border)] px-1 py-1 text-xs" value={addRail} onChange={(event) => setAddRail(event.target.value)}>
                <option value="">מקום פנוי</option>
                {[...board.rails].sort((a, b) => a.order - b.order).map((rail, index) => <option key={rail.id} value={rail.id}>מסילה {index + 1}</option>)}
              </select>
            </div>
            <div className="flex flex-wrap gap-1">
              <Button type="button" variant="secondary" size="sm" disabled={!armed} onClick={() => { if (armed) place(armed); }}>הצב במקום פנוי</Button>
              <Button type="button" size="sm" data-testid="catalog-add" disabled={!armed} onClick={() => { if (armed) place(armed, undefined, undefined, copies); }}>הוסף</Button>
              <Button type="button" variant="secondary" size="sm" disabled={!armed} onClick={() => {
                if (!armed) return;
                const next = favorites.includes(armed.id) ? favorites.filter((id) => id !== armed.id) : [...favorites, armed.id];
                setFavorites(next);
                window.localStorage.setItem(FAVORITE_KEY, JSON.stringify(next));
              }}>הוספה למועדפים</Button>
            </div>
          </div>
        </aside>
        </>
        ) : (
          <Button type="button" variant="secondary" size="sm" className="shrink-0" onClick={() => setCatalogOpen(true)}>קטלוג</Button>
        )}
        {catalogOpen ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="רוחב הקטלוג"
          className="hidden w-1.5 shrink-0 cursor-col-resize bg-[var(--pf-border)] lg:block"
          onPointerDown={(event) => startResize(event, catalogWidth, setCatalogWidth)}
        />
        ) : null}
        <div className="order-first flex min-h-72 min-w-0 w-full flex-col overflow-x-hidden lg:order-none lg:flex-1" onDragStartCapture={(event) => {
          const id = (event.target as HTMLElement).closest('[data-testid^="device-"]')?.getAttribute('data-testid')?.replace('device-', '');
          if (id) {
            const device = board.devices.find((item) => item.id === id);
            setDragDeviceId(id);
            setDragWidth(device?.widthModules ?? 1);
          }
        }}>
          {view === 'split' ? (
            <div className="flex min-w-0 flex-col gap-2 overflow-x-hidden lg:flex-row lg:items-start" data-testid="split-view">
              <div ref={frontRef} className="flex min-w-0 flex-col overflow-x-hidden lg:flex-none lg:basis-[var(--split)]" style={{ ['--split' as string]: `${splitRatio}%` }}>
                {frontTools}
                <div>{frontPane}</div>
              </div>
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="יחס התצוגה"
                className="hidden w-1.5 shrink-0 cursor-col-resize bg-[var(--pf-border)] lg:block"
                onPointerDown={(event) => startSplit(event, setSplitRatio)}
              />
              <div ref={sldRef} className="flex min-w-0 flex-1 flex-col overflow-x-hidden">
                {sldTools}
                <div>{sldPane}</div>
              </div>
            </div>
          ) : null}
          {view === 'front' ? <div ref={frontRef} className="flex flex-col overflow-x-hidden">{frontTools}<div>{frontPane}</div></div> : null}
          {view === 'sld' ? <div ref={sldRef} className="flex flex-col overflow-x-hidden">{sldTools}<div>{sldPane}</div></div> : null}
          {view === 'ready' ? (
            <ReadyCircuits
              document={document}
              personalTemplates={personalTemplates}
              selectedIds={selectedIds}
              onApply={apply}
              onPersonal={(next) => {
                setPersonalTemplates(next);
                window.localStorage.setItem(PERSONAL_KEY, JSON.stringify(next));
                setNotice('התבנית נשמרה בדפדפן. היא טיוטה אישית ולא סכמה מאומתת.');
              }}
            />
          ) : null}
          {view === 'circuits' ? <PanelCircuits document={document} selectedId={selectedId} onSelect={setSelectedId} /> : null}
          {view === 'schedule' ? <PanelSchedule document={document} onApply={apply} onNotice={setNotice} /> : null}
          {view === 'boq' ? <PanelBoq document={document} onSelect={setSelectedId} /> : null}
          {view === 'labels' ? <PanelLabels document={document} /> : null}
          {view === 'library' ? <LibraryAdmin document={document} onChange={(next) => setHistory((state) => commitHistory(state, next))} /> : null}
          {view === 'plate' ? <PanelPlate document={document} onApply={apply} /> : null}
          {view === 'control' ? (
            <div className="flex flex-col gap-2">
              {controlSheetViews(document).length > 0 ? (
                <div data-testid="control-sheet" className="rounded border border-[var(--pf-border)] p-2 text-xs">
                  {controlSheetViews(document).map((sheet) => (
                    <section key={sheet.title} className="mb-1">
                      <p className="font-medium">{sheet.title} · טיוטה לא מאומתת</p>
                      <p>{sheet.sourceNote}</p>
                      <p>קווים מקווקווים בגיליון הם טיוטה. אפשר להקליד סימון הדק, והוא נשאר לא מאומת.</p>
                      {board.links.filter((link) => link.draft).map((link) => (
                        <label key={link.id} className="mt-1 flex flex-col gap-1">
                          סימון הדק
                          <input
                            aria-label="סימון הדק"
                            className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1"
                            value={link.note ?? ''}
                            onChange={(event) => setHistory((state) => commitHistory(state, updateDraftNote(state.present, link.id, event.target.value)))}
                          />
                        </label>
                      ))}
                      <p>{sheet.devices.map((device) => `${device.tag} ${device.label}`).join(' · ')}</p>
                    </section>
                  ))}
                </div>
              ) : null}
              <PanelSchematic document={document} onApply={apply} />
            </div>
          ) : null}
        </div>
        {propertiesOpen ? (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="רוחב המאפיינים"
          className="hidden w-1.5 shrink-0 cursor-col-resize bg-[var(--pf-border)] lg:block"
          onPointerDown={(event) => startResize(event, propertiesWidth, setPropertiesWidth, true)}
        />
        ) : null}
        {propertiesOpen ? (
        <>
        <button type="button" aria-label="סגירת המאפיינים" className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setPropertiesOpen(false)} />
        <aside aria-label="מאפיינים" className="fixed inset-x-0 bottom-0 z-40 flex max-h-[70vh] w-full min-w-0 flex-col gap-2 overflow-auto rounded-t-lg border border-[var(--pf-border)] bg-[var(--pf-surface)] p-3 text-sm shadow-lg lg:sticky lg:top-2 lg:z-auto lg:max-h-[calc(100dvh-1rem)] lg:w-[var(--properties-w)] lg:rounded-lg lg:shadow-none" style={{ ['--properties-w' as string]: `${propertiesWidth}px` }}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium">מאפיינים</span>
            <Button type="button" variant="secondary" size="sm" onClick={() => setPropertiesOpen(false)}>סגירה</Button>
          </div>
          {selectedIds.length > 1 ? (
            <div className="flex flex-col gap-1 rounded border border-[var(--pf-border)] p-2">
              <p className="text-xs">עריכה ל־{selectedIds.length} אביזרים</p>
              <label className="flex flex-col gap-1 text-xs">זרם משותף
                <input className="rounded border border-[var(--pf-border)] px-2 py-1" onBlur={(event) => {
                  if (event.target.value === '') return;
                  apply(reflectDeviceRatings(document, selectedIds, { amps: Number(event.target.value) }));
                }} />
              </label>
              <label className="flex flex-col gap-1 text-xs">אופיין משותף
                <input className="rounded border border-[var(--pf-border)] px-2 py-1" onBlur={(event) => {
                  if (!event.target.value) return;
                  apply(reflectDeviceRatings(document, selectedIds, { curve: event.target.value }));
                }} />
              </label>
              <Button type="button" variant="secondary" size="sm" onClick={() => apply(duplicateDevices(document, selectedIds))}>שכפול הסימון</Button>
            </div>
          ) : null}
          {selected && fields ? (
            <>
              <h2 className="font-medium">{equipmentLabel(selected)}</h2>
              <label className="flex flex-col gap-1">סימון
                <input data-testid="device-tag" className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.tag} onChange={(event) => apply(updateDevice(document, selected.id, { tag: event.target.value }))} />
              </label>
              <label className="flex flex-col gap-1">תיאור
                <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.rating.description} onChange={(event) => apply(reflectDeviceRating(document, selected.id, { ...selected.rating, description: event.target.value }))} />
              </label>
              {fields.amps ? (
                <label className="flex flex-col gap-1">זרם
                  <input data-testid="device-amps" className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.rating.amps ?? ''} onChange={(event) => apply(reflectDeviceRating(document, selected.id, { ...selected.rating, amps: event.target.value === '' ? null : Number(event.target.value) }))} />
                </label>
              ) : null}
              {fields.curve ? (
                <label className="flex flex-col gap-1">אופיין
                  <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.rating.curve ?? ''} onChange={(event) => apply(reflectDeviceRating(document, selected.id, { ...selected.rating, curve: event.target.value || null }))} />
                </label>
              ) : null}
              {fields.breaking ? (
                <label className="flex flex-col gap-1">כושר ניתוק kA
                  <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={selected.rating.kiloAmps ?? ''} onChange={(event) => apply(reflectDeviceRating(document, selected.id, { ...selected.rating, kiloAmps: event.target.value === '' ? null : Number(event.target.value) }))} />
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
                    if (!fromId) {
                      apply(clearPowerFeeds(document, [selected.id]));
                      return;
                    }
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
                <>
                  <label className="flex flex-col gap-1">כבל
                    <input
                      className="rounded border border-[var(--pf-border)] px-2 py-1"
                      value={board.circuits.find((circuit) => circuit.id === selected.circuitId)?.cable ?? ''}
                      onChange={(event) => apply(updateCircuit(document, selected.circuitId!, { cable: event.target.value }))}
                    />
                  </label>
                  <label className="flex flex-col gap-1">פאזה
                    <select
                      aria-label="פאזת מעגל"
                      className="rounded border border-[var(--pf-border)] px-2 py-1"
                      value={board.circuits.find((circuit) => circuit.id === selected.circuitId)?.phase ?? ''}
                      onChange={(event) => apply(updateCircuit(document, selected.circuitId!, { phase: event.target.value === 'L1' || event.target.value === 'L2' || event.target.value === 'L3' || event.target.value === 'L1L2L3' ? event.target.value : null }))}
                    >
                      <option value="">בלי סימון</option>
                      <option value="L1">L1</option>
                      <option value="L2">L2</option>
                      <option value="L3">L3</option>
                      <option value="L1L2L3">L1 L2 L3</option>
                    </select>
                  </label>
                </>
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
        </>
        ) : (
          <Button type="button" variant="secondary" size="sm" className="shrink-0" onClick={() => setPropertiesOpen(true)}>מאפיינים</Button>
        )}
      </div>
      {preview ? <SheetPreview document={document} companyName={companyName} onClose={() => setPreview(false)} /> : null}
      {exportKind ? (
        <ExportDialog
          document={document}
          kind={exportKind}
          companyName={companyName}
          gaps={gaps}
          onClose={() => setExportKind(null)}
          onApply={(next) => setHistory((state) => commitHistory(state, next))}
          onPreview={() => setPreview(true)}
          onExport={onExportPdf ? async (next, kind) => setNotice(await onExportPdf(next, kind)) : undefined}
        />
      ) : null}
    </div>
  );
  if (expanded && typeof window !== 'undefined') return createPortal(shell, window.document.body);
  return shell;
}

function startSplit(event: ReactPointerEvent<HTMLDivElement>, setRatio: (value: number) => void) {
  event.preventDefault();
  const parent = event.currentTarget.parentElement;
  if (!parent) return;
  const rect = parent.getBoundingClientRect();
  const move = (ev: PointerEvent) => {
    const fromRight = rect.right - ev.clientX;
    setRatio(Math.min(75, Math.max(25, (fromRight / rect.width) * 100)));
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

function startResize(
  event: ReactPointerEvent<HTMLDivElement>,
  start: number,
  setWidth: (value: number) => void,
  invert = false,
) {
  event.preventDefault();
  const origin = event.clientX;
  const move = (ev: PointerEvent) => {
    const delta = invert ? ev.clientX - origin : origin - ev.clientX;
    setWidth(Math.min(480, Math.max(200, start + delta)));
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

function SheetPreview({ document, companyName, onClose }: { document: PanelDocument; companyName: string; onClose: () => void }) {
  const pages = [...chooseFrontPages(document, drawingContext(companyName)), ...singleLinePages(document, drawingContext(companyName))];
  return (
    <div className="fixed inset-0 overflow-auto bg-white p-4 text-black" style={{ zIndex: 100 }} data-testid="panel-preview">
      <Button type="button" variant="secondary" size="sm" onClick={onClose}>סגירה</Button>
      {pages.map((page, index) => (
        <div key={index} className="mx-auto my-4 max-w-full border border-black">
          <FitSheet width={page.width} height={page.height}>
            <div dangerouslySetInnerHTML={{ __html: pageToSvg(page) }} />
          </FitSheet>
        </div>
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

function FamilyPicker({ onChoose, onDragItem }: { onChoose: (item: CatalogItem) => void; onDragItem: (item: CatalogItem) => void }) {
  const families = catalogFamilies();
  const [family, setFamily] = useState<DeviceFamily>('mcb');
  const [pole, setPole] = useState(CATALOG_POLES.mcb[0] ?? 1);
  const [amps, setAmps] = useState<number | null>(16);
  const [curve, setCurve] = useState<string | null>(CATALOG_CURVES.mcb[0] ?? null);
  const [residual, setResidual] = useState<number | null>(null);
  const [kiloAmps, setKiloAmps] = useState<number | null>(CATALOG_KA.mcb[0] ?? null);
  const fields = catalogFields(family);
  const item = composeCatalogItem({ family, poles: pole, amps, curve, residualMa: residual, kiloAmps });

  function chooseFamily(next: DeviceFamily) {
    const nextFields = catalogFields(next);
    const nextPole = CATALOG_POLES[next][0] ?? 1;
    const nextAmps = nextFields.amps ? CATALOG_AMPS[next][0] ?? null : null;
    const nextCurve = nextFields.curve ? CATALOG_CURVES[next][0] ?? null : null;
    const nextResidual = nextFields.residual ? CATALOG_RESIDUAL[next][0] ?? null : null;
    const nextKa = nextFields.breaking ? CATALOG_KA[next][0] ?? null : null;
    setFamily(next);
    setPole(nextPole);
    setAmps(nextAmps);
    setCurve(nextCurve);
    setResidual(nextResidual);
    setKiloAmps(nextKa);
    onChoose(composeCatalogItem({ family: next, poles: nextPole, amps: nextAmps, curve: nextCurve, residualMa: nextResidual, kiloAmps: nextKa }));
  }

  function publish(patch: Partial<{ poles: number; amps: number | null; curve: string | null; residualMa: number | null; kiloAmps: number | null }>) {
    const next = composeCatalogItem({
      family,
      poles: patch.poles ?? pole,
      amps: patch.amps === undefined ? amps : patch.amps,
      curve: patch.curve === undefined ? curve : patch.curve,
      residualMa: patch.residualMa === undefined ? residual : patch.residualMa,
      kiloAmps: patch.kiloAmps === undefined ? kiloAmps : patch.kiloAmps,
    });
    if (patch.poles != null) setPole(patch.poles);
    if (patch.amps !== undefined) setAmps(patch.amps);
    if (patch.curve !== undefined) setCurve(patch.curve);
    if (patch.residualMa !== undefined) setResidual(patch.residualMa);
    if (patch.kiloAmps !== undefined) setKiloAmps(patch.kiloAmps);
    onChoose(next);
  }

  return (
    <div className="flex shrink-0 flex-col gap-1 rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] p-2 text-[var(--pf-text-primary)]">
      <p className="text-xs font-medium">משפחה ודירוג</p>
      <select aria-label="משפחת אביזר" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={family} onChange={(event) => chooseFamily(event.target.value as DeviceFamily)}>
        {families.map((entry) => <option key={entry.family} value={entry.family}>{entry.family === 'step' ? 'ממסר צעד' : entry.family === 'relay' ? 'ממסר' : entry.category}</option>)}
      </select>
      <div className="flex flex-wrap gap-1">
        {CATALOG_POLES[family].length > 1 ? (
          <select aria-label="מספר קטבים" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={String(pole)} onChange={(event) => publish({ poles: Number(event.target.value) })}>
            {CATALOG_POLES[family].map((value) => <option key={value} value={value}>{value}P</option>)}
          </select>
        ) : null}
        {fields.amps ? (
          <select aria-label="זרם אביזר" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={amps == null ? '' : String(amps)} onChange={(event) => publish({ amps: Number(event.target.value) })}>
            {CATALOG_AMPS[family].map((value) => <option key={value} value={value}>{value}A</option>)}
          </select>
        ) : null}
        {fields.curve ? (
          <select aria-label="אופיין" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={curve ?? ''} onChange={(event) => publish({ curve: event.target.value })}>
            {CATALOG_CURVES[family].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        ) : null}
        {fields.residual ? (
          <select aria-label="זרם פחת" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={residual == null ? '' : String(residual)} onChange={(event) => publish({ residualMa: Number(event.target.value) })}>
            {CATALOG_RESIDUAL[family].map((value) => <option key={value} value={value}>{value}mA</option>)}
          </select>
        ) : null}
        {fields.breaking ? (
          <select aria-label="כושר ניתוק" className="rounded border border-[var(--pf-border)] bg-[var(--pf-surface)] px-1 py-1 text-xs" value={kiloAmps == null ? '' : String(kiloAmps)} onChange={(event) => publish({ kiloAmps: Number(event.target.value) })}>
            {CATALOG_KA[family].map((value) => <option key={value} value={value}>{value}kA</option>)}
          </select>
        ) : null}
      </div>
      <button
        type="button"
        draggable
        data-testid="catalog-draft"
        className="flex cursor-grab items-center gap-2 rounded border border-[var(--pf-text-brand)] bg-[var(--pf-surface)] p-1 text-start text-xs text-[var(--pf-text-primary)]"
        onClick={() => onChoose(item)}
        onDragStart={(event) => {
          onDragItem(item);
          onChoose(item);
          event.dataTransfer.setData('text/panel-symbol', item.id);
          event.dataTransfer.setData('text/panel-width', String(item.widthModules));
          event.dataTransfer.effectAllowed = 'copy';
        }}
      >
        <span className="h-14 w-10 shrink-0">
          <DeviceFace family={item.family} tag="" poles={item.poles} rating={[item.curve ?? '', item.amps != null ? `${item.amps}A` : '', item.residualMa != null ? `${item.residualMa}mA` : ''].join(' ')} />
        </span>
        <span>
          <span className="block font-medium">{item.name}</span>
          <span className="text-[var(--pf-text-secondary)]">גרור אל המסילה · לא דגם מאומת</span>
        </span>
      </button>
    </div>
  );
}

function ExportDialog({
  document,
  kind,
  companyName,
  gaps,
  onClose,
  onApply,
  onPreview,
  onExport,
}: {
  document: PanelDocument;
  kind: PanelExportKind;
  companyName: string;
  gaps: readonly string[];
  onClose: () => void;
  onApply: (document: PanelDocument) => void;
  onPreview: () => void;
  onExport?: (document: PanelDocument, kind: PanelExportKind) => Promise<void>;
}) {
  const board = activeBoard(document);
  const [draft, setDraft] = useState(document);
  const drawing = kind === 'sld' || kind === 'set';
  function patch(next: Partial<PanelDocument>) {
    setDraft((current) => ({ ...current, ...next }));
  }
  const titles: Record<PanelExportKind, string> = {
    front: 'חזית הלוח',
    sld: 'סכמה חד־קווית',
    circuits: 'טבלת מעגלים',
    controls: 'רשימת פיקודים',
    cables: 'רשימת כבלים',
    terminals: 'רשימת מהדקים',
    feeds: 'רשימת הזנות',
    boq: 'כתב כמויות',
    labels: 'שילוט',
    set: 'סט תוכניות',
    plate: 'פלטת הרכבה',
    assembly: 'שרטוט הרכבה',
    door: 'דלת הלוח',
    fields: 'חזית שדה',
    interior: 'פנים שדה',
    side: 'מבט צד',
    top: 'מבט על',
    section: 'חתך',
    architecture: 'ארכיטקטורת הזנות',
  };
  return (
    <div className="fixed inset-0 flex items-start justify-center overflow-auto bg-black/40 p-4" style={{ zIndex: 90 }} data-testid="export-dialog">
      <form
        className="mt-6 flex w-full max-w-lg flex-col gap-2 rounded-lg bg-[var(--pf-surface)] p-4 text-sm"
        onSubmit={(event) => {
          event.preventDefault();
          onApply(draft);
          void onExport?.(draft, kind);
          onClose();
        }}
      >
        <h2 className="text-base font-semibold">{titles[kind]}</h2>
        <label className="flex flex-col gap-1">שם פרויקט
          <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={draft.projectName ?? ''} onChange={(event) => patch({ projectName: event.target.value })} />
        </label>
        <label className="flex flex-col gap-1">שם לוח
          <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={draft.name} onChange={(event) => patch({ name: event.target.value, boards: draft.boards.map((item, index) => index === 0 ? { ...item, name: event.target.value } : item) })} />
        </label>
        <div className="flex flex-wrap gap-2">
          <label className="flex flex-col gap-1">גודל גיליון
            <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={draft.sheetSize ?? 'A3'} onChange={(event) => patch({ sheetSize: event.target.value as PanelDocument['sheetSize'] })}>
              <option value="A4">A4</option>
              <option value="A3">A3</option>
              <option value="A2">A2</option>
              <option value="A1">A1</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">כיוון
            <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={draft.sheetOrientation ?? 'landscape'} onChange={(event) => patch({ sheetOrientation: event.target.value as PanelDocument['sheetOrientation'] })}>
              <option value="landscape">לרוחב</option>
              <option value="portrait">לאורך</option>
            </select>
          </label>
          <label className="flex flex-col gap-1">גרסה
            <input className="w-20 rounded border border-[var(--pf-border)] px-2 py-1" value={draft.revision ?? ''} onChange={(event) => patch({ revision: event.target.value })} />
          </label>
        </div>
        {kind === 'front' || kind === 'fields' || kind === 'assembly' || kind === 'plate' || kind === 'door' || kind === 'interior' ? (
          <div className="flex flex-col gap-1">
            <label className="flex flex-col gap-1">חזית
              <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={draft.frontLayout ?? 'both'} onChange={(event) => patch({ frontLayout: event.target.value as PanelDocument['frontLayout'] })}>
                <option value="both">כללית לרוחב ואחר כך שדה לאורך</option>
                <option value="overview">חזית כללית</option>
                <option value="fields">חזית לכל שדה</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">שדה בודד
              <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={draft.frontFieldId ?? ''} onChange={(event) => patch({ frontFieldId: event.target.value || null })}>
                <option value="">כל השדות</option>
                {activeBoard(draft).sections.filter((section) => (section.widthMm ?? 0) > 0).map((section) => (
                  <option key={section.id} value={section.id}>{section.name}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1">כיוון הגיליון המפורט
              <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={draft.frontDetailOrientation ?? 'portrait'} onChange={(event) => patch({ frontDetailOrientation: event.target.value as PanelDocument['frontDetailOrientation'] })}>
                <option value="portrait">לאורך</option>
                <option value="landscape">לרוחב</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">פריסת שדה
              <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={draft.frontBands ? 'bands' : 'full'} onChange={(event) => patch({ frontBands: event.target.value === 'bands' })}>
                <option value="full">שדה מלא בגיליון אחד</option>
                <option value="bands">רצועות גובה</option>
              </select>
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={draft.frontEnlargement === true} onChange={(event) => patch({ frontEnlargement: event.target.checked })} />
              גיליון הגדלה נוסף, באותו גודל דף
            </label>
            <p className="text-xs text-[var(--pf-text-secondary)]">ברירת המחדל היא חזית כללית לרוחב וחזית מלאה לכל שדה לאורך, בלי גיליון הגדלה ובלי החלפת גודל הדף. ההגדלה נוספת רק אם סומנה כאן.</p>
          </div>
        ) : null}
        <p className="text-xs text-[var(--pf-text-secondary)]">בלי מידות יצרן השרטוט מותאם לגיליון. קנה מידה הנדסי לא מוצג.</p>
        <label className="flex flex-col gap-1">מספר תוכנית לחזית
          <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={draft.drawingNumberFront ?? ''} onChange={(event) => patch({ drawingNumberFront: event.target.value })} />
        </label>
        <label className="flex flex-col gap-1">מספר תוכנית לחד־קווי
          <input className="rounded border border-[var(--pf-border)] px-2 py-1" value={draft.drawingNumberSld ?? ''} onChange={(event) => patch({ drawingNumberSld: event.target.value })} />
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.showCircuitLabels !== false} onChange={(event) => patch({ showCircuitLabels: event.target.checked })} />
          הצגת תיאורי מעגלים
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.showCircuitIndex !== false} onChange={(event) => patch({ showCircuitIndex: event.target.checked })} />
          מספור מעגלים
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.showPhases === true} onChange={(event) => patch({ showPhases: event.target.checked })} />
          סימון פאזות
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={draft.showBreaking === true} onChange={(event) => patch({ showBreaking: event.target.checked })} />
          כושר ניתוק
        </label>
        {gaps.length > 0 && kind !== 'boq' ? (
          <div className="rounded border border-[var(--pf-border)] p-2 text-xs" data-testid="export-gaps">
            <p className="font-medium">אפשר לייצא טיוטה. חסר מידע, וזו אינה בדיקת תקן:</p>
            <ul>{gaps.map((gap) => <li key={gap}>{gap}</li>)}</ul>
          </div>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => { onApply(draft); onPreview(); }}>תצוגה מקדימה</Button>
          <Button type="submit" size="sm">{gaps.length > 0 && drawing ? 'ייצוא טיוטה' : 'הפקה'}</Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => {
            onApply(draft);
            const text = renderPanelDxf(draft, kind, { companyName });
            const url = URL.createObjectURL(new Blob([text], { type: 'application/dxf;charset=utf-8' }));
            const link = window.document.createElement('a');
            link.href = url;
            link.download = `${draft.name || 'panel'}-${kind}.dxf`;
            link.click();
            URL.revokeObjectURL(url);
          }}>הורדת DXF</Button>
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>סגירה</Button>
        </div>
        <p className="sr-only">{board.name}</p>
      </form>
    </div>
  );
}

function LibraryAdmin({ document, onChange }: { document: PanelDocument; onChange: (document: PanelDocument) => void }) {
  const groups = geometryGroups();
  const symbols = extractedSymbols();
  return (
    <div className="flex flex-col gap-3" data-testid="panel-library">
      <p className="text-sm text-[var(--pf-text-secondary)]">בלוקים שחולצו מ־{symbols.length ? '3031-SW' : ''}. הם אינם הקטלוג. אישור הוא ידני, וטביעה זהה אינה איחוד.</p>
      <p className="text-sm text-[var(--pf-text-secondary)]">מועמדים שצוירו ולא אומתו: {candidateSymbols().map((symbol) => symbol.hint).join(' · ')}</p>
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
