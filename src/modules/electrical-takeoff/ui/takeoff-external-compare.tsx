'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { AnalysisSummary, AnalysisView, CatalogType } from '../domain/contracts';
import {
  compareExternalBoq,
  type ComparisonReport,
  type ComparisonRow,
  type ComparisonStatus,
  type ExternalMapping,
  type ExternalRow,
} from '../domain/external-boq';
import { useTakeoffApi } from './api-provider';
import { applyExternalMapping, readExternalFile, type ExternalSheetMatrix } from './read-external-file';

const STATUS_HE: Record<ComparisonStatus, string> = {
  match: 'כמות תואמת',
  higher: 'כמות גבוהה יותר ב-EXLFY',
  lower: 'כמות נמוכה יותר ב-EXLFY',
  missing_external: 'סעיף חסר בכתב החיצוני',
  missing_internal: 'סעיף שלא נמצא ב-EXLFY',
  unit_mismatch: 'יחידת מידה שונה',
  needs_review: 'התאמה הדורשת בדיקה',
  insufficient: 'אין מספיק מידע להשוואה',
};

const COLUMNS: { key: keyof ExternalMapping; label: string }[] = [
  { key: 'item', label: 'מספר סעיף' },
  { key: 'description', label: 'תיאור' },
  { key: 'unit', label: 'יחידה' },
  { key: 'quantity', label: 'כמות' },
  { key: 'chapter', label: 'פרק' },
  { key: 'subchapter', label: 'תת פרק' },
  { key: 'building', label: 'מבנה' },
  { key: 'floor', label: 'קומה' },
  { key: 'notes', label: 'הערות' },
];

function downloadBase64(base64: string, fileName: string, mimeType: string) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function qty(value: number | null): string {
  if (value == null) return 'לא צוין';
  return new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2 }).format(value);
}

export function TakeoffExternalCompare({
  projectId,
  analyses,
  initialView,
  onClose,
}: {
  projectId: string;
  analyses: readonly AnalysisSummary[];
  initialView?: AnalysisView | null;
  onClose: () => void;
}) {
  const api = useTakeoffApi();
  const [view, setView] = useState<AnalysisView | null>(initialView ?? null);
  const [analysisId, setAnalysisId] = useState(initialView?.summary.id ?? '');
  const [rows, setRows] = useState<ExternalRow[]>([]);
  const [sheets, setSheets] = useState<ExternalSheetMatrix[]>([]);
  const [mapping, setMapping] = useState<ExternalMapping>({});
  const [ambiguous, setAmbiguous] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<Record<string, string>>({});
  const [scope, setScope] = useState('all');
  const [gapsOnly, setGapsOnly] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'load' | 'file' | 'xlsx' | 'pdf' | null>(null);
  const [frozen, setFrozen] = useState<ComparisonReport | null>(null);

  const report = useMemo<ComparisonReport | null>(() => {
    if (!view || rows.length === 0) return null;
    const [kind, value] = scope.split(':') as ['all' | 'building' | 'floor', string?];
    const plans = view.unified?.plans ?? [];
    const ready = view.summary.status !== 'processing' && plans.every((plan) => plan.status !== 'processing' && plan.status !== 'missing');
    return compareExternalBoq({
      rows,
      lines: view.boq.lines,
      catalog: view.catalog,
      scope: { kind: kind === 'building' || kind === 'floor' ? kind : 'all', value },
      draft: view.summary.status !== 'approved',
      ready,
      accepted,
    });
  }, [accepted, rows, scope, view]);

  const active = frozen ?? report;
  const visible = (active?.rows ?? []).filter((row) => !gapsOnly || row.status !== 'match');
  const header = sheets[0]?.matrix.find((line) => line.some((cell) => String(cell ?? '').trim())) ?? [];

  const loadView = (id: string) => {
    setAnalysisId(id);
    setBusy('load');
    setNotice(null);
    void api
      .getAnalysisView(id)
      .then((next) => setView(next))
      .catch(() => setNotice('לא ניתן לטעון את כתב הכמויות.'))
      .finally(() => setBusy(null));
  };

  const onFile = (file: File | undefined) => {
    if (!file) return;
    setBusy('file');
    setNotice(null);
    void readExternalFile(file)
      .then((parsed) => {
        setSheets(parsed.sheets);
        setMapping(parsed.mapping);
        setAmbiguous(parsed.ambiguous);
        setRows(parsed.ambiguous ? [] : parsed.rows);
        setAccepted({});
        setFrozen(null);
        if (parsed.unsupported) setNotice('קובץ XLS ישן לא נקרא. שמרו אותו כ-XLSX או CSV והעלו שוב. הקובץ המקורי לא שונה.');
        else if (parsed.ambiguous) setNotice('זיהוי העמודות אינו חד משמעי. בחרו תיאור וכמות.');
        else setNotice(`זוהו ${parsed.rows.length} סעיפים. הקובץ המקורי לא שונה.`);
      })
      .catch(() => setNotice('לא ניתן לקרוא את הקובץ. נסו XLSX או CSV.'))
      .finally(() => setBusy(null));
  };

  const applyMapping = () => {
    const next = applyExternalMapping(sheets, mapping);
    setRows(next);
    setAmbiguous(next.length === 0);
    setNotice(next.length ? `זוהו ${next.length} סעיפים.` : 'עדיין חסרים תיאור או כמות.');
  };

  const exportReport = (kind: 'xlsx' | 'boq-pdf') => {
    if (!active) return;
    setBusy(kind === 'xlsx' ? 'xlsx' : 'pdf');
    void api
      .exportExternalComparison(kind, active)
      .then((file) => downloadBase64(file.base64, file.fileName, file.mimeType))
      .catch(() => setNotice('ייצוא הדוח נכשל. כתב הכמויות לא שונה.'))
      .finally(() => setBusy(null));
  };

  const floors = unique(view?.boq.lines.flatMap((line) => [line.floor, ...(line.sources ?? []).map((source) => source.floor)]) ?? []);
  const buildings = unique(view?.boq.lines.flatMap((line) => (line.sources ?? []).map((source) => source.building)) ?? []);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" dir="rtl">
      <section className="flex max-h-[92vh] w-full min-w-0 max-w-5xl flex-col gap-3 overflow-x-hidden overflow-y-auto rounded-t-xl bg-[var(--pf-surface)] p-3 sm:rounded-xl" data-testid="takeoff-external-compare" data-project={projectId}>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <h2 className="text-base font-semibold">בדיקת כתב כמויות חיצוני</h2>
          <Button type="button" variant="secondary" className="min-h-11" onClick={onClose}>סגירה</Button>
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
          {initialView ? (
            <p className="text-sm">{view?.summary.name}</p>
          ) : (
            <label className="flex min-w-0 flex-col gap-1 text-sm">
              כתב הכמויות שלנו
              <select className="min-h-11 min-w-0 rounded-md border border-[var(--pf-border)] bg-transparent px-2" value={analysisId} onChange={(event) => loadView(event.target.value)}>
                <option value="">בחירה</option>
                {analyses.map((row) => (
                  <option key={row.id} value={row.id}>{row.name}</option>
                ))}
              </select>
            </label>
          )}
          <label className="flex min-w-0 flex-col gap-1 text-sm">
            קובץ Excel חיצוני
            <input className="min-h-11 min-w-0" type="file" accept=".xlsx,.csv,.xls" onChange={(event) => onFile(event.target.files?.[0])} />
          </label>
        </div>
        {notice ? <p className="break-words text-sm">{notice}</p> : null}
        {ambiguous && sheets.length > 0 ? (
          <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            {COLUMNS.map((column) => (
              <label key={column.key} className="flex min-w-0 flex-col gap-1 text-sm">
                {column.label}
                <select
                  className="min-h-11 min-w-0 rounded-md border border-[var(--pf-border)] bg-transparent px-2"
                  value={mapping[column.key] ?? ''}
                  onChange={(event) => setMapping((current) => ({ ...current, [column.key]: event.target.value === '' ? undefined : Number(event.target.value) }))}
                >
                  <option value="">לא ממופה</option>
                  {header.map((cell, index) => (
                    <option key={`${column.key}-${index}`} value={index}>{String(cell ?? `עמודה ${index + 1}`)}</option>
                  ))}
                </select>
              </label>
            ))}
            <Button type="button" className="min-h-11" onClick={applyMapping} disabled={mapping.description == null || mapping.quantity == null}>החלת המיפוי</Button>
          </div>
        ) : null}
        {active ? (
          <>
            {active.draft ? <p className="break-words rounded-md bg-[var(--pf-surface-muted)] p-2 text-sm">הכתב שלנו עדיין טיוטה. פער מול טיוטה אינו הוכחה לטעות בכתב החיצוני.</p> : null}
            <dl className="grid min-w-0 grid-cols-2 gap-2 text-sm sm:grid-cols-3">
              <Stat label="נבדקו" value={active.summary.checked} />
              <Stat label="תואמים" value={active.summary.matched} />
              <Stat label="פערים" value={active.summary.gaps} />
              <Stat label="חסרים" value={active.summary.missing} />
              <Stat label="לבדיקה" value={active.summary.review} />
              <Stat label="השוואה" value={active.summary.complete ? 'מלאה' : 'חלקית'} />
            </dl>
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                היקף
                <select className="min-h-11 min-w-0 rounded-md border border-[var(--pf-border)] bg-transparent px-2" value={scope} onChange={(event) => setScope(event.target.value)}>
                  <option value="all">כל הכתב</option>
                  {buildings.map((building) => <option key={building} value={`building:${building}`}>מבנה {building}</option>)}
                  {floors.map((floor) => <option key={floor} value={`floor:${floor}`}>קומה {floor}</option>)}
                </select>
              </label>
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={gapsOnly} onChange={(event) => setGapsOnly(event.target.checked)} />
                פערים בלבד
              </label>
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy != null} onClick={() => exportReport('xlsx')}>{busy === 'xlsx' ? 'מייצא' : 'ייצוא Excel'}</Button>
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy != null} onClick={() => exportReport('boq-pdf')}>{busy === 'pdf' ? 'מייצא' : 'ייצוא PDF'}</Button>
              <Button type="button" variant="secondary" className="min-h-11" disabled={!active || !view} onClick={() => { if (!active || !view) return; sessionStorage.setItem(`exlfy-external:${view.summary.id}`, JSON.stringify(active)); setNotice('הדוח נשמר בדפדפן זה. כתב הכמויות לא שונה.'); }}>שמירת הדוח</Button>
              <Button type="button" variant="secondary" className="min-h-11" disabled={!view} onClick={() => { if (!view) return; const raw = sessionStorage.getItem(`exlfy-external:${view.summary.id}`); if (!raw) { setNotice('אין דוח שמור לכתב הזה.'); return; } setFrozen(JSON.parse(raw) as ComparisonReport); setNotice('הדוח נפתח מחדש. כתב הכמויות לא שונה.'); }}>פתיחה מחדש</Button>
            </div>
            <ul className="flex min-w-0 flex-col gap-2">
              {visible.map((row) => (
                <CompareRow
                  key={row.id}
                  row={row}
                  open={openId === row.id}
                  catalog={view?.catalog ?? []}
                  onOpen={() => setOpenId((current) => (current === row.id ? null : row.id))}
                  onAccept={(typeKey) => setAccepted((current) => ({ ...current, ...Object.fromEntries(row.id.split(',').map((id) => [id, typeKey])) }))}
                />
              ))}
            </ul>
          </>
        ) : null}
        {busy === 'load' || busy === 'file' ? <p className="text-sm">טוען…</p> : null}
      </section>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="min-w-0 rounded-md bg-[var(--pf-surface-muted)] p-2">
      <dt className="text-[var(--pf-text-secondary)]">{label}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}

function CompareRow({
  row,
  open,
  catalog,
  onOpen,
  onAccept,
}: {
  row: ComparisonRow;
  open: boolean;
  catalog: readonly CatalogType[];
  onOpen: () => void;
  onAccept: (typeKey: string) => void;
}) {
  return (
    <li className="min-w-0 rounded-md border border-[var(--pf-border)] p-2 text-sm">
      <button type="button" className="flex min-h-11 w-full min-w-0 flex-col items-start gap-1 text-start" onClick={onOpen}>
        <span className="break-words font-medium">{row.externalDescription || row.internalLabel}</span>
        <span className="break-words text-[var(--pf-text-secondary)]">
          {row.externalItem ? `${row.externalItem} · ` : ''}{STATUS_HE[row.status]} · חיצוני {qty(row.externalQuantity)} · EXLFY {qty(row.internalQuantity)}
          {row.gap != null ? ` · פער ${qty(row.gap)}` : ''}
          {row.gapPercent != null ? ` (${qty(row.gapPercent)}%)` : ''}
        </span>
      </button>
      {open ? (
        <div className="mt-2 flex min-w-0 flex-col gap-2">
          <p className="break-words">במערכת: {row.internalLabel || 'לא הותאם'} · יחידה: {row.unit || 'לא צוינה'}</p>
          <p className="break-words">מקור: {row.source || 'אין מקור כמות'}</p>
          {row.status === 'needs_review' || row.status === 'missing_internal' || row.status === 'unit_mismatch' ? (
            <label className="flex min-w-0 flex-col gap-1">
              אישור התאמה
              <select className="min-h-11 min-w-0 rounded-md border border-[var(--pf-border)] bg-transparent px-2" defaultValue="" onChange={(event) => { if (event.target.value) onAccept(event.target.value); }}>
                <option value="">בחרו סוג</option>
                {catalog.filter((type) => !type.archived).map((type) => (
                  <option key={type.key} value={type.key}>{type.nameHe} ({type.unit})</option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function unique(values: readonly (string | null | undefined)[]): string[] {
  return [...new Set(values.map((value) => value?.trim() ?? '').filter(Boolean))];
}
