'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { AnalysisSummary, AnalysisView } from '../domain/contracts';
import {
  compareRevisionMarks,
  markFromDetection,
  type RevisionAnchor,
  type RevisionCompareResult,
  type RevisionKind,
} from '../domain/revision-instances';
import { useTakeoffApi } from './api-provider';

const KIND_HE: Record<RevisionKind, string> = {
  unchanged: 'ללא שינוי',
  added: 'נוסף',
  removed: 'הוסר',
  moved: 'הוזז',
  type_changed: 'שינוי סוג',
  geometry_changed: 'שינוי גיאומטריה',
  renamed: 'שינוי שם',
  uncertain: 'לבדיקה',
};

const KIND_COLOR: Record<RevisionKind, string> = {
  unchanged: '#6b7280',
  added: '#15803d',
  removed: '#b91c1c',
  moved: '#c2410c',
  type_changed: '#1d4ed8',
  geometry_changed: '#1d4ed8',
  renamed: '#1d4ed8',
  uncertain: '#7c3aed',
};

function downloadBase64(base64: string, fileName: string, mimeType: string) {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  URL.revokeObjectURL(url);
}

function describe(view: AnalysisView | null): string {
  if (!view) return '';
  const file = view.files[0]?.name ?? view.summary.name;
  const floor = view.sheets.map((sheet) => sheet.floorLabel).filter(Boolean).join(', ');
  return `${file} · ${view.summary.updatedAtIso.slice(0, 10)} · רוויזיה ${view.summary.revision} · יועץ ${view.summary.officeName || view.summary.plannerKey || 'לא ידוע'}${floor ? ` · קומה ${floor}` : ''}`;
}

export function TakeoffRevisionCompare({
  projectId,
  analyses,
  onClose,
}: {
  projectId: string;
  analyses: readonly AnalysisSummary[];
  onClose: () => void;
}) {
  const api = useTakeoffApi();
  const [previousId, setPreviousId] = useState('');
  const [nextId, setNextId] = useState('');
  const [previous, setPrevious] = useState<AnalysisView | null>(null);
  const [next, setNext] = useState<AnalysisView | null>(null);
  const [kind, setKind] = useState<string>('');
  const [mode, setMode] = useState<'old' | 'new' | 'both' | 'changes'>('new');
  const [typeKey, setTypeKey] = useState('');
  const [focus, setFocus] = useState<string | null>(null);
  const [repeat, setRepeat] = useState('8');
  const [repeatApplies, setRepeatApplies] = useState(false);
  const [anchorPrev, setAnchorPrev] = useState('');
  const [anchorNext, setAnchorNext] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<'load' | 'xlsx' | 'pdf' | null>(null);
  const [saved, setSaved] = useState<RevisionCompareResult | null>(null);

  const load = (which: 'previous' | 'next', id: string) => {
    if (which === 'previous') setPreviousId(id);
    else setNextId(id);
    if (!id) return;
    setBusy('load');
    void api
      .getAnalysisView(id)
      .then((view) => {
        if (which === 'previous') setPrevious(view);
        else setNext(view);
        setSaved(null);
      })
      .catch(() => setNotice('לא ניתן לטעון את הניתוח. ניתוח קיים לא הופעל מחדש.'))
      .finally(() => setBusy(null));
  };

  const anchors = useMemo<RevisionAnchor[]>(() => {
    const left = previous?.detections.find((item) => item.id === anchorPrev);
    const right = next?.detections.find((item) => item.id === anchorNext);
    if (!left || !right) return [];
    return [{ previous: { x: left.native?.x ?? left.x, y: left.native?.y ?? left.y }, next: { x: right.native?.x ?? right.x, y: right.native?.y ?? right.y } }];
  }, [anchorNext, anchorPrev, next, previous]);

  const result = useMemo(() => {
    if (saved) return saved;
    if (!previous || !next) return null;
    const labels: Record<string, { label: string; unit: string }> = {};
    for (const type of [...previous.catalog, ...next.catalog]) labels[type.key] = { label: type.nameHe, unit: type.unit };
    const partial = previous.summary.status !== 'approved' || next.summary.status !== 'approved';
    return compareRevisionMarks({
      previous: previous.detections.map((item) => markFromDetection(item)),
      next: next.detections.map((item) => markFromDetection(item)),
      anchors,
      partial,
      repeat: Number(repeat) || 1,
      repeatApplies,
      labels,
    });
  }, [anchors, next, previous, repeat, repeatApplies, saved]);

  const visiblePairs = (result?.pairs ?? []).filter((pair) => {
    if (kind === 'changes' && pair.kind === 'unchanged') return false;
    if (kind !== 'changes' && kind !== '' && pair.kind !== kind) return false;
    if (!typeKey) return true;
    const mark = [...(previous?.detections ?? []), ...(next?.detections ?? [])].find((item) => item.id === pair.previousId || item.id === pair.nextId);
    return mark?.typeKey === typeKey;
  });

  const exportReport = (exportKind: 'xlsx' | 'boq-pdf') => {
    if (!result || !previous || !next) return;
    setBusy(exportKind === 'xlsx' ? 'xlsx' : 'pdf');
    void api
      .exportRevisionReport(exportKind, { result, previousName: describe(previous), nextName: describe(next) })
      .then((file) => downloadBase64(file.base64, file.fileName, file.mimeType))
      .catch(() => setNotice('ייצוא הדוח נכשל. כתבי הכמויות לא שונו.'))
      .finally(() => setBusy(null));
  };

  const sheet = (mode === 'old' ? previous : next)?.sheets[0];
  const shown = mode === 'old' ? previous : next;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center" dir="rtl">
      <section className="flex max-h-[92vh] w-full min-w-0 max-w-5xl flex-col gap-3 overflow-x-hidden overflow-y-auto rounded-t-xl bg-[var(--pf-surface)] p-3 sm:rounded-xl" data-testid="takeoff-revision-compare" data-project={projectId}>
        <div className="flex min-w-0 items-center justify-between gap-2">
          <h2 className="text-base font-semibold">השוואת רוויזיות</h2>
          <Button type="button" variant="secondary" className="min-h-11" onClick={onClose}>סגירה</Button>
        </div>
        <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
          <Picker label="תוכנית בסיס" value={previousId} analyses={analyses} onChange={(id) => load('previous', id)} />
          <Picker label="תוכנית מעודכנת" value={nextId} analyses={analyses} onChange={(id) => load('next', id)} />
        </div>
        <p className="break-words text-sm">{describe(previous)}</p>
        <p className="break-words text-sm">{describe(next)}</p>
        {previous && next && previous.summary.officeId && next.summary.officeId && previous.summary.officeId !== next.summary.officeId ? (
          <p className="break-words text-sm">התוכניות שייכות ליועצים שונים. ההשוואה לא מניחה יועץ משותף.</p>
        ) : null}
        {notice ? <p className="break-words text-sm">{notice}</p> : null}
        {busy === 'load' ? <p className="text-sm">טוען…</p> : null}
        {result ? (
          <>
            {result.partial ? <p className="break-words rounded-md bg-[var(--pf-surface-muted)] p-2 text-sm">ההשוואה חלקית או זמנית. אחד הניתוחים עדיין אינו מאושר, ולכן היא אינה הוכחה סופית.</p> : null}
            {result.alignment.warning ? <p className="break-words text-sm">{result.alignment.warning}</p> : null}
            <p className="break-words text-sm">התצוגה אינה מעדכנת כתב מאוחד מאושר ואינה משנה את הספרייה.</p>
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              {result.quantities.map((row) => (
                <button key={`${row.typeKey ?? row.label}`} type="button" className="min-w-0 rounded-md bg-[var(--pf-surface-muted)] p-2 text-start text-sm" onClick={() => setTypeKey(row.typeKey ?? '')}>
                  <span className="font-medium">{row.label}</span>
                  <span className="block break-words">ישן {row.previous} · חדש {row.next} · נוספו {row.added} · הוסרו {row.removed} · הוזזו {row.moved} · שינוי סוג {row.typeChanged}</span>
                  <span className="block">הפרש נטו {row.net} {row.unit}{row.netAfterRepeat != null ? ` · אחרי מכפיל ${row.netAfterRepeat}` : ''}</span>
                </button>
              ))}
            </div>
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
              <Select label="תצוגה" value={mode} onChange={(value) => setMode(value as typeof mode)} options={[['old', 'תוכנית ישנה'], ['new', 'תוכנית חדשה'], ['both', 'שתיהן'], ['changes', 'שינויים בלבד']]} />
              <Select label="סינון" value={kind} onChange={setKind} options={[['changes', 'שינויים בלבד'], ['', 'הכל'], ...Object.entries(KIND_HE)]} />
              <label className="flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" checked={repeatApplies} onChange={(event) => setRepeatApplies(event.target.checked)} />
                המכפיל חל על כל הקומות
              </label>
              <label className="flex min-w-0 flex-col gap-1 text-sm">
                מכפיל
                <input className="min-h-11 w-24 rounded-md border border-[var(--pf-border)] px-2" value={repeat} onChange={(event) => setRepeat(event.target.value)} />
              </label>
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy != null} onClick={() => exportReport('xlsx')}>{busy === 'xlsx' ? 'מייצא' : 'ייצוא Excel'}</Button>
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy != null} onClick={() => exportReport('boq-pdf')}>{busy === 'pdf' ? 'מייצא' : 'ייצוא PDF'}</Button>
              <Button type="button" variant="secondary" className="min-h-11" onClick={() => { sessionStorage.setItem(`exlfy-revision:${previousId}:${nextId}`, JSON.stringify(result)); setNotice('הדוח נשמר בדפדפן זה. כתבי הכמויות לא שונו.'); }}>שמירת הדוח</Button>
              <Button type="button" variant="secondary" className="min-h-11" onClick={() => { const raw = sessionStorage.getItem(`exlfy-revision:${previousId}:${nextId}`); if (!raw) { setNotice('אין דוח שמור לזוג הזה.'); return; } setSaved(JSON.parse(raw) as RevisionCompareResult); }}>פתיחה מחדש</Button>
            </div>
            <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
              <Select label="נקודת ייחוס בתוכנית הבסיס" value={anchorPrev} onChange={setAnchorPrev} options={[['', 'ללא'], ...(previous?.detections ?? []).slice(0, 80).map((item) => [item.id, item.userLabel || item.rawClass || item.id] as [string, string])]} />
              <Select label="אותה נקודה בתוכנית המעודכנת" value={anchorNext} onChange={setAnchorNext} options={[['', 'ללא'], ...(next?.detections ?? []).slice(0, 80).map((item) => [item.id, item.userLabel || item.rawClass || item.id] as [string, string])]} />
            </div>
            {shown && sheet ? (
              <PlanMarks view={shown} width={sheet.widthPx} height={sheet.heightPx} previewUrl={sheet.previewUrl} pairs={visiblePairs} focus={focus} side={mode === 'old' ? 'previous' : 'next'} />
            ) : null}
            {mode === 'both' && previous?.sheets[0] ? (
              <PlanMarks view={previous} width={previous.sheets[0].widthPx} height={previous.sheets[0].heightPx} previewUrl={previous.sheets[0].previewUrl} pairs={visiblePairs} focus={focus} side="previous" />
            ) : null}
            <ul className="flex min-w-0 flex-col gap-2">
              {visiblePairs.slice(0, 80).map((pair) => (
                <li key={`${pair.previousId ?? ''}:${pair.nextId ?? ''}`}>
                  <button type="button" className="flex min-h-11 w-full min-w-0 flex-col items-start text-start text-sm" onClick={() => setFocus(pair.nextId ?? pair.previousId)}>
                    <span style={{ color: KIND_COLOR[pair.kind] }}>{KIND_HE[pair.kind]} · {pair.certainty === 'certain' ? 'ודאי' : 'לבדיקה'}</span>
                    <span className="break-words text-[var(--pf-text-secondary)]">{pair.previousId ?? 'אין'} אל {pair.nextId ?? 'אין'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>
    </div>
  );
}

function Picker({ label, value, analyses, onChange }: { label: string; value: string; analyses: readonly AnalysisSummary[]; onChange: (id: string) => void }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      {label}
      <select className="min-h-11 min-w-0 rounded-md border border-[var(--pf-border)] bg-transparent px-2" value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">בחירה</option>
        {analyses.map((row) => <option key={row.id} value={row.id}>{row.name} · {row.officeName || 'יועץ לא ידוע'}</option>)}
      </select>
    </label>
  );
}

function Select({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: readonly (readonly [string, string])[] }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      {label}
      <select className="min-h-11 min-w-0 rounded-md border border-[var(--pf-border)] bg-transparent px-2" value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map(([id, text]) => <option key={id || text} value={id}>{text}</option>)}
      </select>
    </label>
  );
}

function PlanMarks({
  view,
  width,
  height,
  previewUrl,
  pairs,
  focus,
  side,
}: {
  view: AnalysisView;
  width: number;
  height: number;
  previewUrl: string | null;
  pairs: readonly { previousId: string | null; nextId: string | null; kind: RevisionKind }[];
  focus: string | null;
  side: 'previous' | 'next';
}) {
  const colorOf = new Map<string, RevisionKind>();
  for (const pair of pairs) {
    const id = side === 'previous' ? pair.previousId : pair.nextId;
    if (id) colorOf.set(id, pair.kind);
  }
  const safeW = width > 0 ? width : 1200;
  const safeH = height > 0 ? height : 800;
  return (
    <div className="relative min-h-64 w-full min-w-0 overflow-hidden rounded-md border border-[var(--pf-border)]" style={{ aspectRatio: `${safeW} / ${safeH}`, maxHeight: '70vh' }}>
      {previewUrl ? <div className="absolute inset-0 bg-contain bg-center bg-no-repeat" style={{ backgroundImage: `url(${previewUrl})` }} /> : null}
      {view.detections.map((mark) => {
        const change = colorOf.get(mark.id);
        if (!change) return null;
        const left = ((mark.x + mark.w / 2) / safeW) * 100;
        const top = ((mark.y + mark.h / 2) / safeH) * 100;
        return (
          <span
            key={mark.id}
            className="absolute flex h-4 w-4 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-[10px] text-white"
            style={{ left: `${left}%`, top: `${top}%`, background: KIND_COLOR[change], outline: focus === mark.id ? '2px solid black' : undefined }}
            title={KIND_HE[change]}
          >
            {KIND_HE[change].slice(0, 1)}
          </span>
        );
      })}
    </div>
  );
}
