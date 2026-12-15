'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from '@/shared/i18n/navigation';
import { Button } from '@/components/ui/button';
import type { ProjectCloudFileBrowserActions } from '@/modules/external-storage/client/project-cloud-file-picker-types';
import type { AnalysisSummary, AnalysisView, BoqLine, TakeoffDesignOffice } from '../domain/contracts';
import { useTakeoffApi } from './api-provider';
import { TakeoffUploadWizard } from './takeoff-upload-wizard';
import { TakeoffExternalCompare } from './takeoff-external-compare';

type MemberDraft = {
  analysisId: string;
  included: boolean;
  building: string;
  floor: string;
  area: string;
  repeat: string;
  repeatFloors: string;
};

const GROUPS = [
  ['summary', 'סיכום'],
  ['building', 'לפי מבנה'],
  ['floor', 'לפי קומה'],
  ['plan', 'לפי תוכנית'],
  ['area', 'לפי אזור'],
  ['category', 'לפי קטגוריה'],
  ['type', 'לפי סוג'],
] as const;

function draftFrom(view: AnalysisView): MemberDraft[] {
  return (view.unified?.plans ?? []).map((plan) => ({
    analysisId: plan.analysisId,
    included: plan.included && !plan.blockedReason,
    building: plan.building,
    floor: plan.floor,
    area: plan.area,
    repeat: String(plan.repeat || 1),
    repeatFloors: plan.repeatFloors.join(', '),
  }));
}

const ANALYSIS_STATUS: Record<string, string> = {
  draft: 'טיוטה',
  processing: 'בעיבוד',
  in_review: 'בבקרה',
  approved: 'מאושר',
  failed: 'נכשל',
  missing: 'לא התקבל',
  cancelled: 'בוטל',
};

function analysisStatusLabel(status: string): string {
  return ANALYSIS_STATUS[status] ?? status;
}

function drawingRevision(name: string): string {
  const match = name.match(/(?:rev(?:ision)?|רוויזיה|רויזיה|\br)\s*[\d.]*/i);
  return match?.[0]?.trim() ?? '';
}

function formatQty(value: number): string {
  return new Intl.NumberFormat('he-IL', { maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(value);
}

export function TakeoffUnifiedPanel({
  view,
  projectId,
  listPath,
  uploadApiBase,
  cloudBrowserActions,
  onChanged,
}: {
  view: AnalysisView;
  projectId: string;
  listPath: string;
  uploadApiBase?: string;
  cloudBrowserActions?: ProjectCloudFileBrowserActions;
  onChanged: () => void;
}) {
  const api = useTakeoffApi();
  const router = useRouter();
  const locked = view.unified?.locked === true || view.summary.status === 'approved';
  const [members, setMembers] = useState<MemberDraft[]>(() => draftFrom(view));
  const [analyses, setAnalyses] = useState<AnalysisSummary[]>([]);
  const [offices, setOffices] = useState<TakeoffDesignOffice[]>([]);
  const [officeId, setOfficeId] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [selectedLine, setSelectedLine] = useState<string | null>(null);
  const [group, setGroup] = useState<(typeof GROUPS)[number][0]>('summary');
  const [busy, setBusy] = useState<'save' | 'assign' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([api.listAnalyses(projectId), api.listDesignOffices()])
      .then(([rows, officeRows]) => {
        if (cancelled) return;
        setAnalyses(rows.filter((row) => row.id !== view.summary.id && !row.archivedAtIso));
        setOffices(officeRows);
      })
      .catch(() => {
        if (!cancelled) setError('לא ניתן לטעון את רשימת הניתוחים.');
      });
    return () => {
      cancelled = true;
    };
  }, [api, projectId, view.summary.id]);

  const known = new Set(members.map((member) => member.analysisId));
  const available = analyses.filter((row) => !known.has(row.id));
  const selected = view.boq.lines.find((line) => line.key === selectedLine) ?? null;

  const grouped = useMemo(() => groupLines(view.boq.lines, group), [view.boq.lines, group]);
  const grand = view.boq.lines
    .filter((line) => !line.excluded)
    .reduce((sum, line) => sum + line.quantity, 0);

  const memberPayload = (drafts: MemberDraft[]) =>
    drafts.map((member) => ({
      analysisId: member.analysisId,
      included: member.included,
      building: member.building.trim() || undefined,
      floor: member.floor.trim() || undefined,
      area: member.area.trim() || undefined,
      repeat: Math.min(200, Math.max(0.01, Number(member.repeat) || 1)),
      repeatFloors: member.repeatFloors
        .split(',')
        .map((floor) => floor.trim())
        .filter(Boolean)
        .slice(0, 200),
    }));

  const attachPlans = (ids: string[]) => {
    const added = ids
      .filter((id) => !members.some((member) => member.analysisId === id) && id !== view.summary.id)
      .map((analysisId) => ({ analysisId, included: true, building: '', floor: '', area: '', repeat: '1', repeatFloors: '' }));
    if (added.length === 0 || locked) return;
    const next = [...members, ...added];
    setMembers(next);
    setBusy('save');
    void api
      .applyEdits(view.summary.id, [{ op: 'set_unified_members', members: memberPayload(next) }], view.summary.revision)
      .then(() => onChanged())
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'השמירה נכשלה'))
      .finally(() => setBusy(null));
  };

  const save = () => {
    if (busy || locked) return;
    setBusy('save');
    setError(null);
    void api
      .applyEdits(
        view.summary.id,
        [
          {
            op: 'set_unified_members',
            members: memberPayload(members),
          },
        ],
        view.summary.revision,
      )
      .then(() => onChanged())
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'השמירה נכשלה'))
      .finally(() => setBusy(null));
  };

  const assignOffice = () => {
    if (busy || locked || !officeId || picked.length === 0) return;
    setBusy('assign');
    setError(null);
    void Promise.all(
      picked.map(async (analysisId) => {
        const row = analyses.find((item) => item.id === analysisId);
        if (!row || row.status === 'approved') return;
        await api.assignAnalysisConsultant(analysisId, { officeId, useLibrary: true }, row.revision);
      }),
    )
      .then(() => {
        setPicked([]);
        onChanged();
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : 'שיוך היועץ נכשל'))
      .finally(() => setBusy(null));
  };

  return (
    <section className="flex min-w-0 flex-col gap-3 overflow-x-hidden rounded-lg border border-[var(--pf-border)] p-3" data-testid="takeoff-unified-panel">
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-base font-semibold">כתב כמויות מאוחד</h2>
        <p className="text-sm text-[var(--pf-text-secondary)]">
          {locked ? 'המסמך אושר. שינוי בניתוח מקור לא משנה את הכמויות שנשמרו.' : 'טיוטה. אפשר להוסיף ולהסיר תוכניות לפני האישור.'}
        </p>
      </div>

      <ul className="flex min-w-0 flex-col gap-3">
        {(view.unified?.plans ?? []).map((plan) => {
          const draft = members.find((member) => member.analysisId === plan.analysisId);
          return (
            <li key={plan.analysisId} className="flex min-w-0 flex-col gap-2 rounded-md bg-[var(--pf-surface-muted)] p-2 text-sm">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={draft?.included ?? false}
                    disabled={locked || Boolean(plan.blockedReason)}
                    onChange={(event) => updateMember(setMembers, plan.analysisId, { included: event.target.checked })}
                  />
                  <span className="break-words">{plan.fileName}</span>
                </label>
                <Button type="button" variant="secondary" className="min-h-11" onClick={() => router.push(`${listPath}/${plan.analysisId}`)}>
                  פתיחת התוכנית
                </Button>
              </div>
              <p className="break-words text-[var(--pf-text-secondary)]">
                יועץ: {plan.officeName || plan.plannerKey || 'לא ידוע'} · מקצוע: {plan.trade}
                {drawingRevision(plan.fileName) ? ` · רוויזיה: ${drawingRevision(plan.fileName)}` : ''}
                {' · '}ניתוח: {plan.status === 'failed' || plan.status === 'missing' ? 'לא התקבל' : analysisStatusLabel(plan.status)}
                {' · '}אביזרים: {plan.counted} · לבדיקה: {plan.needsReview}
                {plan.blockedReason ? ' · לא נכלל בספירה' : draft?.included ? ' · כלול' : ' · לא כלול'}
              </p>
              {draft && !locked ? (
                <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
                  <Field label="מבנה" value={draft.building} onChange={(building) => updateMember(setMembers, plan.analysisId, { building })} />
                  <Field label="קומה" value={draft.floor} onChange={(floor) => updateMember(setMembers, plan.analysisId, { floor })} />
                  <Field label="אזור" value={draft.area} onChange={(area) => updateMember(setMembers, plan.analysisId, { area })} />
                  <Field label="מכפיל" value={draft.repeat} onChange={(repeat) => updateMember(setMembers, plan.analysisId, { repeat })} />
                  <label className="flex min-w-0 flex-col gap-1 sm:col-span-2">
                    <span>קומות שכלולות במכפיל</span>
                    <input className="min-h-11 w-full rounded border px-2" value={draft.repeatFloors} onChange={(event) => updateMember(setMembers, plan.analysisId, { repeatFloors: event.target.value })} placeholder="1, 2, 3" />
                  </label>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>

      {!locked ? (
        <div className="flex min-w-0 flex-col gap-2">
          <h3 className="text-sm font-semibold">הוספת ניתוח קיים</h3>
          {available.map((row) => (
            <label key={row.id} className="flex min-w-0 items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={picked.includes(row.id)}
                onChange={(event) => setPicked((current) => event.target.checked ? [...current, row.id] : current.filter((id) => id !== row.id))}
              />
              <span className="break-words">{row.name} · {row.officeName || 'יועץ לא ידוע'} · {analysisStatusLabel(row.status)}</span>
            </label>
          ))}
          <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
            <select className="min-h-11 min-w-0 flex-1 rounded border px-2" value={officeId} onChange={(event) => setOfficeId(event.target.value)}>
              <option value="">שיוך יועץ לנבחרים</option>
              {offices.map((office) => <option key={office.id} value={office.id}>{office.name}</option>)}
            </select>
            <Button type="button" variant="secondary" className="min-h-11" disabled={busy !== null || picked.length === 0 || !officeId} onClick={assignOffice}>
              {busy === 'assign' ? 'משייך…' : 'שייך יועץ'}
            </Button>
          </div>
          <Button
            type="button"
            variant="secondary"
            className="min-h-11"
            disabled={busy !== null}
            onClick={() => {
              const added = picked.filter((id) => !known.has(id)).map((analysisId) => ({
                analysisId,
                included: true,
                building: '',
                floor: '',
                area: '',
                repeat: '1',
                repeatFloors: '',
              }));
              if (added.length === 0) return;
              setMembers((current) => [...current, ...added]);
              setPicked([]);
            }}
          >
            הוסף לכתב
          </Button>
          <Button type="button" className="min-h-11" disabled={busy !== null} onClick={save}>
            {busy === 'save' ? 'שומר…' : 'עדכון הכתב'}
          </Button>
          {uploadApiBase ? (
            <Button type="button" variant="secondary" className="min-h-11" disabled={busy !== null} onClick={() => setUploadOpen(true)}>
              צירוף תוכניות חדשות
            </Button>
          ) : null}
        </div>
      ) : null}
      <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" onClick={() => setCompareOpen(true)}>
        בדיקת כתב כמויות חיצוני
      </Button>
      {uploadOpen && uploadApiBase ? (
        <TakeoffUploadWizard
          projectId={projectId}
          uploadApiBase={uploadApiBase}
          cloudBrowserActions={cloudBrowserActions}
          separatePlans
          onClose={() => setUploadOpen(false)}
          onStarted={() => setUploadOpen(false)}
          onPlansStarted={(ids) => {
            setUploadOpen(false);
            attachPlans(ids);
          }}
        />
      ) : null}
      {compareOpen ? (
        <TakeoffExternalCompare projectId={projectId} analyses={analyses} initialView={view} onClose={() => setCompareOpen(false)} />
      ) : null}

      {(view.unified?.warnings ?? []).map((warning) => (
        <p key={warning} className="break-words text-sm text-[var(--pf-status-warning-fg)]">{warning}</p>
      ))}
      {error ? <p className="break-words text-sm text-[var(--pf-status-danger-fg)]">{error}</p> : null}

      <div className="flex min-w-0 flex-wrap gap-2">
        {GROUPS.map(([id, label]) => (
          <Button key={id} type="button" variant={group === id ? 'primary' : 'secondary'} className="min-h-11" onClick={() => setGroup(id)}>
            {label}
          </Button>
        ))}
      </div>
      <p className="text-sm">סה״כ כמות במסמך: {formatQty(grand)}</p>
      <ul className="flex min-w-0 flex-col gap-2">
        {grouped.map((row) => (
          <li key={row.key}>
            <button type="button" className="flex min-h-11 w-full min-w-0 flex-col items-start rounded border px-2 py-2 text-start" onClick={() => setSelectedLine(row.lineKey)}>
              <span className="break-words font-medium">{row.title}</span>
              <span className="break-words text-sm">{row.detail}</span>
            </button>
          </li>
        ))}
      </ul>
      {selected ? <SourceList line={selected} onOpen={(analysisId) => router.push(`${listPath}/${analysisId}`)} /> : null}
    </section>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-sm">
      <span>{label}</span>
      <input className="min-h-11 w-full rounded border px-2" value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

function updateMember(setMembers: (value: (current: MemberDraft[]) => MemberDraft[]) => void, analysisId: string, patch: Partial<MemberDraft>) {
  setMembers((current) => current.map((member) => member.analysisId === analysisId ? { ...member, ...patch } : member));
}

function groupLines(lines: readonly BoqLine[], group: (typeof GROUPS)[number][0]) {
  const buckets = new Map<string, { title: string; quantity: number; unit: string; lineKey: string; parts: string[] }>();
  for (const line of lines) {
    if (line.excluded) continue;
    const sourceTitle = (line.sources ?? []).map((source) => {
      const formula = source.repeat === 1
        ? formatQty(source.total)
        : `${formatQty(source.measured)} × ${formatQty(source.repeat)} = ${formatQty(source.total)}`;
      return `${source.floor || source.fileName}: ${formula}`;
    });
    const bucketKey = group === 'summary' || group === 'type'
      ? `${line.typeKey ?? line.key}|${line.unit}`
      : group === 'category'
        ? line.category
        : group === 'plan'
          ? (line.sources ?? []).map((source) => source.analysisId).join(',') || line.key
          : group === 'building'
            ? (line.sources ?? []).map((source) => source.building || 'ללא מבנה').join(',')
            : group === 'area'
              ? line.areaId || 'ללא אזור'
              : line.floor || 'ללא קומה';
    const title = group === 'summary' || group === 'type'
      ? `${line.label} (${line.unit})`
      : group === 'category'
        ? line.category
        : bucketKey;
    const current = buckets.get(`${bucketKey}|${line.label}|${line.unit}`) ?? {
      title,
      quantity: 0,
      unit: line.unit,
      lineKey: line.key,
      parts: [],
    };
    current.quantity += line.quantity;
    current.parts.push(...sourceTitle);
    buckets.set(`${bucketKey}|${line.label}|${line.unit}`, current);
  }
  return [...buckets.entries()].map(([key, row]) => ({
    key,
    lineKey: row.lineKey,
    title: row.title,
    detail: `${row.parts.join(' · ')} · סה״כ ${formatQty(row.quantity)} ${row.unit}`,
  }));
}

function SourceList({ line, onOpen }: { line: BoqLine; onOpen: (analysisId: string) => void }) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded border p-2 text-sm">
      <p className="font-medium break-words">{line.label}</p>
      {(line.sources ?? []).map((source) => (
        <div key={`${source.analysisId}-${source.floor ?? ''}`} className="flex min-w-0 flex-col gap-1">
          <p className="break-words">
            {source.fileName} · {source.building || 'ללא מבנה'} · {source.floor || 'ללא קומה'} · {source.area || 'ללא אזור'}
          </p>
          <p>
            {source.approved ? 'כמות מאושרת' : 'כמות זמנית'}: {formatQty(source.measured)} × {formatQty(source.repeat)} = {formatQty(source.total)} {line.unit}
          </p>
          <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" onClick={() => onOpen(source.analysisId)}>
            הצגת האביזרים בתוכנית
          </Button>
        </div>
      ))}
    </div>
  );
}
