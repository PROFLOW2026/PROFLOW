'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { boardKindLabel, boardKinds, duplicatePanelDocument, emptyPanelDocument } from '../domain/cabinet';
import { examplePanelDocument, EXAMPLE_PANELS } from '../domain/panel-templates';
import { applyWizardStructure, type WizardDeviceFamily, type WizardGear } from '../domain/wizard-structure';
import { applyFieldSizeLines } from '../domain/physical';
import { parsePanelDocument, setSupplyCable, setSupplySource } from '../domain/document';
import { feedTree, setBoardFeed, updateActiveBoard } from '../domain/multi-board';
import { commitScheduleBuild, importAcrossBoards, rowsFromImport, applyReserve } from '../domain/schedule';
import { PANEL_TEMPLATE_KEY, parseDelimited, parseScheduleMatrix, suggestHeaderMap, type ImportedScheduleRow } from '../domain/schedule-import';
import type { BoardKind, PanelDocument } from '../domain/types';
import { PanelBuildPreview } from './panel-build-preview';
import { PanelFileImport } from './panel-file-import';
import { PanelRegionImport } from './panel-region-import';
import { PanelSchedule } from './panel-schedule';

export type WizardMode = 'schedule' | 'import' | 'multi' | 'template';

const TITLES: Record<WizardMode, string> = {
  schedule: 'יצירה מרשימת מעגלים',
  import: 'ייבוא רשימה',
  multi: 'כמה לוחות מרשימה מרכזית',
  template: 'תבנית לוח שלמה',
};

function storedTemplates(): { name: string; document: PanelDocument }[] {
  try {
    const raw = JSON.parse(window.localStorage.getItem(PANEL_TEMPLATE_KEY) ?? '[]') as { name?: string; document?: unknown }[];
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((item) => {
      try {
        return [{ name: String(item.name ?? 'תבנית'), document: parsePanelDocument(item.document) }];
      } catch {
        return [];
      }
    });
  } catch {
    return [];
  }
}

export function PanelScheduleWizard({
  mode,
  projects,
  onCreate,
  onCancel,
}: {
  mode: WizardMode;
  projects: readonly { id: string; name: string }[];
  onCreate: (document: PanelDocument) => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<'details' | 'structure' | 'table' | 'preview'>('details');
  const [name, setName] = useState('לוח חדש');
  const [kind, setKind] = useState<BoardKind>('main');
  const [fields, setFields] = useState(2);
  const [rows, setRows] = useState(4);
  const [modules, setModules] = useState(18);
  const [sourceName, setSourceName] = useState('');
  const [cable, setCable] = useState('');
  const [projectId, setProjectId] = useState('');
  const [reserveMode, setReserveMode] = useState<'modules' | 'percent' | 'field' | 'rail'>('modules');
  const [reserve, setReserve] = useState(0);
  const [mainOn, setMainOn] = useState(false);
  const [mainFamily, setMainFamily] = useState<WizardDeviceFamily>('mcb');
  const [mainPoles, setMainPoles] = useState(3);
  const [mainAmps, setMainAmps] = useState('');
  const [protections, setProtections] = useState<WizardGear[]>([]);
  const [bars, setBars] = useState<string[]>([]);
  const [extraBars, setExtraBars] = useState('');
  const [controlName2, setControlName2] = useState('');
  const [meters, setMeters] = useState<Array<'multimeter' | 'ct' | 'phase-lamps'>>([]);
  const [extraSources, setExtraSources] = useState('');
  const [controlName, setControlName] = useState('');
  const [controlVoltage, setControlVoltage] = useState('');
  const [controlPoles, setControlPoles] = useState(1);
  const [controlAmps, setControlAmps] = useState('');
  const [supplyVoltage, setSupplyVoltage] = useState('');
  const [location, setLocation] = useState('');
  const [drawingNumber, setDrawingNumber] = useState('');
  const [revision, setRevision] = useState('');
  const [essentialBoard, setEssentialBoard] = useState(false);
  const [subfeedOn, setSubfeedOn] = useState(false);
  const [subfeedAmps, setSubfeedAmps] = useState('');
  const [fieldSizes, setFieldSizes] = useState('');
  const [document, setDocument] = useState<PanelDocument | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  const [importer, setImporter] = useState<'file' | 'region' | null>(mode === 'import' || mode === 'multi' ? 'file' : null);
  const [saved] = useState(() => (typeof window === 'undefined' ? [] : storedTemplates()));

  function blank(): PanelDocument {
    const project = projects.find((item) => item.id === projectId);
    let next = emptyPanelDocument({
      name,
      kind,
      rows,
      modules,
      fields,
      sourceName,
      projectId: project?.id ?? null,
      projectName: project?.name ?? null,
    });
    if (cable.trim()) {
      let base = next;
      if (base.sources.length === 0) {
        const sourced = setSupplySource(base, sourceName.trim() || 'הזנה');
        if (sourced.ok) base = sourced.document;
      }
      const fed = setSupplyCable(base, cable.trim());
      if (fed.ok) next = fed.document;
    }
    next = updateActiveBoard(next, {
      location: location.trim() || null,
      drawingNumber: drawingNumber.trim() || null,
      revision: revision.trim() || null,
    });
    if (reserve > 0) {
      const reserved = applyReserve(next, {
        mode: reserveMode,
        modules: reserveMode === 'percent' ? undefined : reserve,
        percent: reserveMode === 'percent' ? reserve : undefined,
        sectionId: reserveMode === 'field' ? next.boards[0]?.sections[0]?.id ?? null : null,
        railId: reserveMode === 'rail' ? next.boards[0]?.rails[0]?.id ?? null : null,
      });
      if (reserved.ok) next = reserved.document;
    }
    const structured = applyWizardStructure(next, {
      sources: [sourceName, ...extraSources.split(/\r?\n/)].map((item) => item.trim()).filter(Boolean),
      busbars: [...bars, ...extraBars.split(/\r?\n/).map((item) => item.trim()).filter(Boolean)],
      mainBreaker: mainOn ? { description: 'מפסק ראשי', family: mainFamily, poles: mainPoles, amps: mainAmps === '' ? null : Number(mainAmps) } : null,
      protections,
      controlFeed: null,
      controlFeeds: [controlName, controlName2].map((item) => item.trim()).filter(Boolean).map((description) => ({
        description,
        family: 'mcb' as const,
        poles: controlPoles,
        amps: controlAmps === '' ? null : Number(controlAmps),
        voltage: controlVoltage,
      })),
      metering: meters,
      supplyVoltage,
      essentialBoard,
      subfeed: subfeedOn ? { description: 'הזנה ללוח משנה', family: 'mccb', poles: 3, amps: subfeedAmps === '' ? null : Number(subfeedAmps) } : null,
    });
    const built = structured.ok ? structured.document : next;
    if (kind === 'apartment' || kind === 'floor' || !fieldSizes.trim()) return built;
    const sized = applyFieldSizeLines(built, fieldSizes);
    return sized.ok ? sized.document : built;
  }

  function adopt(rowsIn: readonly ImportedScheduleRow[], warnings: readonly string[]) {
    const base = document ?? blank();
    const imported = mode === 'multi' ? importAcrossBoards(base, rowsIn) : rowsFromImport(base, rowsIn);
    if (!imported.ok) {
      setNotice(imported.message ?? 'הייבוא נעצר');
      return;
    }
    setDocument(imported.document);
    setImporter(null);
    setStep('table');
    setNotice(warnings[0] ?? `${rowsIn.length} שורות נטענו. אפשר לערוך לפני יצירת הלוח.`);
  }

  function startTable() {
    let next = blank();
    if (paste.trim()) {
      const matrix = parseDelimited(paste);
      const map = suggestHeaderMap(matrix[0] ?? []);
      const mapped = Object.keys(map.columns).length > 0;
      const parsed = parseScheduleMatrix(mapped ? matrix.slice(1) : matrix, mapped ? map : { columns: { 0: 'circuitNumber', 1: 'description', 2: 'amps', 3: 'cable' }, name: 'paste' }, 'paste', 'wizard');
      const imported = mode === 'multi' ? importAcrossBoards(next, parsed.rows) : rowsFromImport(next, parsed.rows);
      if (imported.ok) next = imported.document;
      if (parsed.warnings[0]) setNotice(parsed.warnings[0]);
    }
    setDocument(next);
    setStep('table');
  }

  const feeds = document ? feedTree(document) : [];

  return (
    <section className="flex min-w-0 flex-col gap-3 overflow-x-hidden rounded-lg border border-[var(--pf-border)] p-3" data-testid="schedule-wizard">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold">{TITLES[mode]}</h2>
        <Button type="button" variant="secondary" size="sm" onClick={onCancel}>סגירה</Button>
      </div>
      {mode === 'template' ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <p className="text-sm text-[var(--pf-text-secondary)] sm:col-span-2">כל תבנית נפתחת עם שורות מעגל לעריכה. זרם שלא הוזן נשאר לבחירה. שמירת לוח שלם, כולל ציוד ופיקוד, נמצאת בלשונית רשימת המעגלים.</p>
          <Button type="button" variant="secondary" onClick={() => onCreate(duplicatePanelDocument(examplePanelDocument('apartment'), 'תבנית לוח דירה'))}>לוח דירה</Button>
          {EXAMPLE_PANELS.map((item) => (
            <Button key={item.id} type="button" variant="secondary" onClick={() => onCreate(duplicatePanelDocument(examplePanelDocument(item.id), item.title))}>
              {item.title}
            </Button>
          ))}
          {saved.map((item) => (
            <Button key={item.name} type="button" variant="secondary" onClick={() => onCreate(duplicatePanelDocument(item.document, item.name))}>
              {item.name}
            </Button>
          ))}
        </div>
      ) : null}
      {mode !== 'template' && step === 'details' && !document ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-sm">שם<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label className="flex flex-col gap-1 text-sm">סוג
            <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={kind} onChange={(event) => setKind(event.target.value as BoardKind)}>
              {boardKinds().map((item) => <option key={item} value={item}>{boardKindLabel(item)}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">שדות<input type="number" min={1} max={8} className="rounded border border-[var(--pf-border)] px-2 py-1" value={fields} onChange={(event) => setFields(Number(event.target.value))} /></label>
          <label className="flex flex-col gap-1 text-sm">מסילות<input type="number" min={1} max={24} className="rounded border border-[var(--pf-border)] px-2 py-1" value={rows} onChange={(event) => setRows(Number(event.target.value))} /></label>
          <label className="flex flex-col gap-1 text-sm">מודולים<input type="number" min={4} max={36} className="rounded border border-[var(--pf-border)] px-2 py-1" value={modules} onChange={(event) => setModules(Number(event.target.value))} /></label>
          <label className="flex flex-col gap-1 text-sm">רזרבה
            <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={reserveMode} onChange={(event) => setReserveMode(event.target.value as typeof reserveMode)}>
              <option value="modules">מודולים בכל המסילות</option>
              <option value="percent">אחוז מכל מסילה</option>
              <option value="field">מודולים בשדה הראשון</option>
              <option value="rail">מודולים במסילה הראשונה</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm">{reserveMode === 'percent' ? 'אחוז' : 'כמות'}<input type="number" min={0} max={reserveMode === 'percent' ? 90 : 12} className="rounded border border-[var(--pf-border)] px-2 py-1" value={reserve} onChange={(event) => setReserve(Number(event.target.value))} /></label>
          <label className="flex flex-col gap-1 text-sm">מקור הזנה<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={sourceName} onChange={(event) => setSourceName(event.target.value)} /></label>
          <label className="flex flex-col gap-1 text-sm">מתח הזנה, כטקסט<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={supplyVoltage} onChange={(event) => setSupplyVoltage(event.target.value)} placeholder="למשל 400V" /></label>
          <label className="flex flex-col gap-1 text-sm">מיקום<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={location} onChange={(event) => setLocation(event.target.value)} /></label>
          <label className="flex flex-col gap-1 text-sm">מספר תוכנית<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={drawingNumber} onChange={(event) => setDrawingNumber(event.target.value)} /></label>
          <label className="flex flex-col gap-1 text-sm">גרסה<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={revision} onChange={(event) => setRevision(event.target.value)} /></label>
          <label className="flex flex-col gap-1 text-sm">כבל הזנה<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={cable} onChange={(event) => setCable(event.target.value)} /></label>
          <label className="flex flex-col gap-1 text-sm sm:col-span-2">פרויקט
            <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={projectId} onChange={(event) => setProjectId(event.target.value)}>
              <option value="">ללא פרויקט</option>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-sm sm:col-span-2">הדבקה מטבלה או CSV
            <textarea className="min-h-24 rounded border border-[var(--pf-border)] px-2 py-1" value={paste} onChange={(event) => setPaste(event.target.value)} placeholder="מספר מעגל	תיאור	לוח	שדה	לוח מזין	זרם	כבל" />
          </label>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button type="button" onClick={() => setStep('structure')}>המשך למבנה הלוח</Button>
            <Button type="button" variant="secondary" onClick={() => setImporter('file')}>ייבוא XLSX / CSV</Button>
            <Button type="button" variant="secondary" onClick={() => setImporter('region')}>ייבוא מאזור בשרטוט</Button>
          </div>
        </div>
      ) : null}
      {mode !== 'template' && step === 'structure' ? (
        <div className="grid gap-2 text-sm sm:grid-cols-2" data-testid="wizard-structure">
          <p className="text-xs text-[var(--pf-text-secondary)] sm:col-span-2">מה שתסמנו כאן ייכנס ללוח. אין כאן התאמה הנדסית. זרם ריק נשאר לבחירה.</p>
          <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={mainOn} onChange={(event) => setMainOn(event.target.checked)} />מפסק ראשי</label>
          {mainOn ? (
            <>
              <label className="flex flex-col gap-1">סוג
                <select className="rounded border border-[var(--pf-border)] px-2 py-1" value={mainFamily} onChange={(event) => setMainFamily(event.target.value as WizardDeviceFamily)}>
                  <option value="mcb">מא״ז</option>
                  <option value="mccb">מפסק יצוק</option>
                  <option value="isolator">מנתק</option>
                  <option value="rcd">מפסק מגן</option>
                  <option value="main">מפסק ראשי</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">קטבים<input type="number" min={1} max={4} className="rounded border border-[var(--pf-border)] px-2 py-1" value={mainPoles} onChange={(event) => setMainPoles(Number(event.target.value))} /></label>
              <label className="flex flex-col gap-1">זרם<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={mainAmps} onChange={(event) => setMainAmps(event.target.value)} placeholder="ריק = לא הוגדר" /></label>
            </>
          ) : null}
          <div className="flex flex-col gap-1 sm:col-span-2">
            <span>מפסקי מגן וקבוצות הזנה</span>
            {protections.map((item, index) => (
              <div key={index} className="flex flex-wrap gap-1">
                <input aria-label="שם קבוצה" className="rounded border border-[var(--pf-border)] px-2 py-1" value={item.description} onChange={(event) => setProtections((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, description: event.target.value } : row))} />
                <select aria-label="סוג קבוצה" className="rounded border border-[var(--pf-border)] px-1" value={item.family} onChange={(event) => setProtections((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, family: event.target.value as WizardDeviceFamily } : row))}>
                  <option value="rcd">מפסק מגן</option>
                  <option value="rcbo">מפסק משולב</option>
                  <option value="mcb">מא״ז</option>
                  <option value="mccb">מפסק יצוק</option>
                </select>
                <input aria-label="קטבים" type="number" min={1} max={4} className="w-16 rounded border border-[var(--pf-border)] px-1" value={item.poles} onChange={(event) => setProtections((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, poles: Number(event.target.value) } : row))} />
                <input aria-label="זרם קבוצה" className="w-20 rounded border border-[var(--pf-border)] px-1" value={item.amps ?? ''} onChange={(event) => setProtections((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, amps: event.target.value === '' ? null : Number(event.target.value) } : row))} />
                <input aria-label="רגישות מיליאמפר" className="w-20 rounded border border-[var(--pf-border)] px-1" placeholder="mA" value={item.residualMa ?? ''} onChange={(event) => setProtections((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, residualMa: event.target.value === '' ? null : Number(event.target.value) } : row))} />
                <input aria-label="שדה הקבוצה" className="w-24 rounded border border-[var(--pf-border)] px-1" placeholder="שדה" value={item.sectionName ?? ''} onChange={(event) => setProtections((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, sectionName: event.target.value } : row))} />
                <input aria-label="פס מזין" className="w-24 rounded border border-[var(--pf-border)] px-1" placeholder="פס" value={item.busName ?? ''} onChange={(event) => setProtections((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, busName: event.target.value } : row))} />
                <Button type="button" size="sm" variant="ghost" onClick={() => setProtections((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}>הסרה</Button>
              </div>
            ))}
            <Button type="button" size="sm" variant="secondary" onClick={() => setProtections((rows) => [...rows, { description: 'קבוצת הזנה', family: 'rcd', poles: 4, amps: null, residualMa: null }])}>הוספת קבוצה</Button>
            <p className="text-xs text-[var(--pf-text-secondary)]">שם הקבוצה הוא השם שהמעגלים ישויכו אליו. אין כאן התאמה הנדסית של מפסק המגן. 2 קטבים או 4 קטבים לפי מה שהוקלד.</p>
          </div>
          <fieldset className="flex flex-col gap-1">
            <legend>פסים</legend>
            {['פס חלוקה', 'פס אפס', 'פס הארקה'].map((name) => (
              <label key={name} className="flex items-center gap-2"><input type="checkbox" checked={bars.includes(name)} onChange={(event) => setBars((current) => event.target.checked ? [...current, name] : current.filter((item) => item !== name))} />{name}</label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1">מקורות נוספים, שורה לכל מקור
            <textarea className="min-h-16 rounded border border-[var(--pf-border)] px-2 py-1" value={extraSources} onChange={(event) => setExtraSources(event.target.value)} placeholder="גנרטור" />
          </label>
          <label className="flex flex-col gap-1 sm:col-span-2">פסים נוספים, שורה לכל פס
            <textarea className="min-h-16 rounded border border-[var(--pf-border)] px-2 py-1" value={extraBars} onChange={(event) => setExtraBars(event.target.value)} placeholder="פס חלוקה א" />
          </label>
          <label className="flex flex-col gap-1">הזנת פיקוד<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={controlName} onChange={(event) => setControlName(event.target.value)} placeholder="ריק = בלי הזנת פיקוד" /></label>
          <label className="flex flex-col gap-1">הזנת פיקוד נוספת<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={controlName2} onChange={(event) => setControlName2(event.target.value)} placeholder="ריק = בלי הזנה שנייה" /></label>
          <div className="flex flex-col gap-1 sm:col-span-2">
            <span>ציוד מדידה וחיווי, נפרד ממעגלים יוצאים</span>
            {([['multimeter', 'רב־מודד'], ['ct', 'שנאי זרם'], ['phase-lamps', 'חיווי']] as const).map(([id, label]) => (
              <label key={id} className="flex items-center gap-2"><input type="checkbox" checked={meters.includes(id)} onChange={(event) => setMeters((current) => event.target.checked ? [...current, id] : current.filter((item) => item !== id))} />{label}</label>
            ))}
          </div>
          <label className="flex flex-col gap-1">מתח פיקוד, כטקסט<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={controlVoltage} onChange={(event) => setControlVoltage(event.target.value)} /></label>
          <label className="flex flex-col gap-1">קטבי פיקוד<input type="number" min={1} max={4} className="rounded border border-[var(--pf-border)] px-2 py-1" value={controlPoles} onChange={(event) => setControlPoles(Number(event.target.value))} /></label>
          <label className="flex flex-col gap-1">זרם פיקוד<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={controlAmps} onChange={(event) => setControlAmps(event.target.value)} /></label>
          <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" checked={essentialBoard} onChange={(event) => setEssentialBoard(event.target.checked)} />לוח חיוני נוסף, עם הזנה טיוטה מהלוח הזה. אין כאן חלוקה מחושבת לחיוני וללא חיוני.</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={subfeedOn} onChange={(event) => setSubfeedOn(event.target.checked)} />הזנה ללוח משנה</label>
          {subfeedOn ? <label className="flex flex-col gap-1">זרם ההזנה<input className="rounded border border-[var(--pf-border)] px-2 py-1" value={subfeedAmps} onChange={(event) => setSubfeedAmps(event.target.value)} placeholder="ריק = לא הוגדר" /></label> : null}
          {kind !== 'apartment' && kind !== 'floor' ? (
            <label className="flex flex-col gap-1 sm:col-span-2">מידות שדות, אפשר לדלג. שורה: שם, רוחב, גובה, עומק
              <textarea className="min-h-16 rounded border border-[var(--pf-border)] px-2 py-1" value={fieldSizes} onChange={(event) => setFieldSizes(event.target.value)} placeholder="הזנת רשת, 800, 2000, 600" />
            </label>
          ) : null}
          <div className="flex gap-2 sm:col-span-2">
            <Button type="button" onClick={startTable}>המשך לטבלה</Button>
            <Button type="button" variant="secondary" onClick={() => setStep('details')}>חזרה</Button>
          </div>
        </div>
      ) : null}
      {importer === 'file' ? <PanelFileImport onRows={adopt} onCancel={() => setImporter(null)} /> : null}
      {importer === 'region' ? <PanelRegionImport onRows={adopt} onCancel={() => setImporter(null)} /> : null}
      {document && feeds.length > 1 ? (
        <div className="flex flex-col gap-1 text-sm">
          <p className="font-medium">עץ הזנות</p>
          {document.boards.map((board) => (
            <label key={board.id} className="flex flex-wrap items-center gap-2">{board.name}
              <select className="rounded border border-[var(--pf-border)] px-1 py-1" value={board.fedFromBoardId ?? ''} onChange={(event) => {
                const next = setBoardFeed(document, board.id, event.target.value || null);
                if (next.ok) setDocument(next.document);
                else setNotice(next.message ?? 'ההזנה לא נשמרה');
              }}>
                <option value="">בלי לוח מזין</option>
                {document.boards.filter((item) => item.id !== board.id).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          ))}
        </div>
      ) : null}
      {document && step !== 'preview' ? (
        <PanelSchedule
          document={document}
          onApply={(result) => { if (result.ok) setDocument(result.document); setNotice(result.message ?? null); }}
          onNotice={setNotice}
        />
      ) : null}
      {notice ? <p className="text-sm" role="status">{notice}</p> : null}
      {document && step === 'table' ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => setStep('preview')}>תצוגה מקדימה מלאה</Button>
          <Button type="button" variant="secondary" onClick={() => onCreate(document)}>פתיחה בלי בנייה</Button>
        </div>
      ) : null}
      {document && step === 'preview' ? (
        <>
          <PanelBuildPreview document={document} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => {
              const built = commitScheduleBuild(document, { mode: 'initial', allowPartial: false });
              if (!built.ok) { setNotice(built.message ?? 'הבנייה לא הושלמה'); return; }
              onCreate(built.document);
            }}>יצירת הלוח</Button>
            <Button type="button" variant="secondary" onClick={() => setStep('table')}>חזרה לטבלה</Button>
          </div>
        </>
      ) : null}
    </section>
  );
}
