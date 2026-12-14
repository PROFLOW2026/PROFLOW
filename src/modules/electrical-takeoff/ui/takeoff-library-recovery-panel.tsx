'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import type { CatalogType, TakeoffDesignOffice } from '../domain/contracts';
import type { LibraryRecoveryView } from '../domain/library-candidates';
import { isUnknownPlannerKey } from '../domain/planner-key';
import { useTakeoffApi } from './api-provider';
import { TakeoffSymbolGlyph } from './takeoff-symbol-glyph';

export function TakeoffLibraryRecoveryPanel({
  analysisId,
  revision,
  consultantName,
  plannerKey,
  useLibrary,
  canRecover,
  catalog,
  onLocate,
  onChanged,
}: {
  analysisId: string;
  revision: number;
  consultantName?: string | null;
  plannerKey: string;
  useLibrary?: boolean;
  canRecover: boolean;
  catalog: readonly CatalogType[];
  onLocate: (detectionId: string) => void;
  onChanged: () => void;
}) {
  const t = useTranslations('takeoff');
  const api = useTakeoffApi();
  const known = !isUnknownPlannerKey(plannerKey);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<LibraryRecoveryView | null>(null);
  const [offices, setOffices] = useState<TakeoffDesignOffice[]>([]);
  const [officeId, setOfficeId] = useState('');
  const [assignLibrary, setAssignLibrary] = useState(true);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [typeOverride, setTypeOverride] = useState<Record<string, string>>({});
  const [pending, setPending] = useState<'load' | 'assign' | 'save' | 'verify' | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    if (pending) return;
    setPending('load');
    setMessage(null);
    try {
      const [recovery, officeRows] = await Promise.all([api.getLibraryRecovery(analysisId), api.listDesignOffices()]);
      const real = officeRows.filter((row) => row.name.trim().toLowerCase() !== 'unknown');
      setView(recovery);
      setOffices(real);
      setOfficeId(real[0]?.id ?? '');
      setSelected(new Set());
    } catch {
      setMessage(t('recovery.failed'));
    } finally {
      setPending(null);
    }
  };

  const assign = async () => {
    if (pending || !officeId) return;
    setPending('assign');
    setMessage(null);
    try {
      await api.assignAnalysisConsultant(analysisId, { officeId, useLibrary: assignLibrary }, revision);
      onChanged();
      await load();
    } catch {
      setMessage(t('recovery.failed'));
    } finally {
      setPending(null);
    }
  };

  const save = async (verifyForFuture: boolean) => {
    if (pending || !view || selected.size === 0) return;
    setPending(verifyForFuture ? 'verify' : 'save');
    setMessage(null);
    const groups = view.ready
      .filter((group) => selected.has(`${group.signature}\n${group.geometryHash}`))
      .map((group) => ({
        signature: group.signature,
        geometryHash: group.geometryHash,
        typeKey: typeOverride[group.signature] || group.typeKey,
      }));
    try {
      const result = await api.saveLibraryCandidates(analysisId, { groups, verifyForFuture });
      setMessage(
        t('recovery.partial', {
          saved: result.saved.length,
          rejected: result.rejected.length,
        }),
      );
      await load();
      onChanged();
    } catch {
      setMessage(t('recovery.failed'));
    } finally {
      setPending(null);
    }
  };

  return (
    <section className="min-w-0 max-w-full overflow-x-hidden border-b border-[var(--pf-border-default)] px-3 py-2" data-testid="takeoff-consultant-status">
      <p className="text-sm text-[var(--pf-text-primary)]">
        {known ? t('recovery.consultant', { name: consultantName || plannerKey }) : t('recovery.consultantUnknown')}
        {' · '}
        {useLibrary ? t('recovery.useLibraryOn') : t('recovery.useLibraryOff')}
      </p>
      {canRecover ? (
        <details
          className="mt-2 min-w-0"
          onToggle={(event) => {
            const next = event.currentTarget.open;
            setOpen(next);
            if (next && !view && !pending) void load();
          }}
        >
          <summary className="min-h-11 cursor-pointer text-sm font-medium">{t('recovery.title')}</summary>
          {open ? (
            <div className="mt-2 flex min-w-0 flex-col gap-3" aria-busy={pending !== null}>
              <div className="flex min-w-0 flex-col gap-2 rounded-md border border-[var(--pf-border-default)] p-2">
                <p className="text-xs text-[var(--pf-text-secondary)]">{t('recovery.assignHint')}</p>
                <select
                  className="min-h-11 w-full min-w-0 rounded-md border px-2 text-sm"
                  value={officeId}
                  disabled={pending !== null}
                  onChange={(event) => setOfficeId(event.target.value)}
                  data-testid="takeoff-recovery-office"
                >
                  <option value="">{t('upload.officeSelectPlaceholder')}</option>
                  {offices.map((office) => (
                    <option key={office.id} value={office.id}>
                      {office.name}
                    </option>
                  ))}
                </select>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={assignLibrary}
                    disabled={pending !== null}
                    onChange={(event) => setAssignLibrary(event.target.checked)}
                  />
                  {t('upload.useLibrary')}
                </label>
                <button
                  type="button"
                  className="min-h-11 rounded-md border px-3 text-sm"
                  disabled={pending !== null || !officeId}
                  onClick={() => void assign()}
                >
                  {pending === 'assign' ? t('recovery.loading') : t('recovery.assign')}
                </button>
              </div>
              {view ? (
                <>
                  <p className="text-sm" data-testid="takeoff-recovery-counts">
                    {t('recovery.readyCount', { count: view.readyCount })}
                    {' · '}
                    {t('recovery.verifiedCount', { count: view.verifiedForNext })}
                    {' · '}
                    {t('recovery.conflictCount', { count: view.conflictCount })}
                    {' · '}
                    {view.verifiedForNext > 0 ? t('recovery.knowledgeReady') : t('recovery.knowledgeNotReady')}
                  </p>
                  <p className="text-xs text-[var(--pf-text-secondary)]">{t('recovery.noLegend')}</p>
                  {view.sourceFileName ? (
                    <p className="text-xs text-[var(--pf-text-muted)]">{t('recovery.source', { name: view.sourceFileName })}</p>
                  ) : null}
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      className="min-h-11 rounded-md border px-3 text-sm"
                      disabled={pending !== null || view.ready.length === 0}
                      onClick={() => setSelected(new Set(view.ready.map((group) => `${group.signature}\n${group.geometryHash}`)))}
                    >
                      {t('recovery.selectReady')}
                    </button>
                    <button
                      type="button"
                      className="min-h-11 rounded-md border px-3 text-sm"
                      disabled={pending !== null || selected.size === 0}
                      onClick={() => void save(false)}
                    >
                      {pending === 'save' ? t('recovery.loading') : t('recovery.saveCandidates')}
                    </button>
                    <button
                      type="button"
                      className="min-h-11 rounded-md bg-[var(--pf-action-primary)] px-3 text-sm text-white"
                      disabled={pending !== null || selected.size === 0 || !view.consultantKnown}
                      onClick={() => void save(true)}
                    >
                      {pending === 'verify' ? t('recovery.loading') : t('recovery.verifyFuture')}
                    </button>
                  </div>
                  <ul className="flex min-w-0 flex-col gap-2 overflow-x-hidden">
                    {view.ready.map((group) => {
                      const key = `${group.signature}\n${group.geometryHash}`;
                      return (
                        <li key={key} className="flex min-w-0 flex-col gap-1 rounded-md border p-2 text-sm">
                          <label className="flex min-h-11 min-w-0 items-center gap-2">
                            <input
                              type="checkbox"
                              checked={selected.has(key)}
                              disabled={pending !== null}
                              onChange={(event) => {
                                setSelected((current) => {
                                  const next = new Set(current);
                                  if (event.target.checked) next.add(key);
                                  else next.delete(key);
                                  return next;
                                });
                              }}
                            />
                            <TakeoffSymbolGlyph detection={{ id: group.signature, maskB64: group.maskB64, colorHex: group.colorHex }} />
                            <span className="min-w-0 break-words">
                              {group.blockName} · {group.typeName} · {group.unit} · {t('recovery.instances', { count: group.instanceCount })}
                            </span>
                          </label>
                          {!group.maskB64 ? <p className="text-xs text-[var(--pf-text-muted)]">{t('recovery.noImage')}</p> : null}
                          <p className="text-xs text-[var(--pf-text-muted)]">
                            {t('recovery.hashYes')}
                            {' · '}
                            {group.legendLinked ? t('recovery.legendYes') : t('recovery.legendNo')}
                            {' · '}
                            {group.approvalStatus === 'confirmed' ? t('recovery.allConfirmed') : t('recovery.notAllConfirmed')}
                          </p>
                          {group.sharedGeometryBlocks.length > 0 ? (
                            <p className="text-xs text-[var(--pf-status-warning-fg)]">
                              {t('recovery.sharedGeometry', { names: group.sharedGeometryBlocks.join(', ') })}
                            </p>
                          ) : null}
                          {group.groundingNameWarning ? (
                            <p className="text-xs text-[var(--pf-status-warning-fg)]" data-testid="takeoff-recovery-gnd44">
                              {t('recovery.gnd44')}
                            </p>
                          ) : null}
                          <label className="flex min-w-0 flex-col gap-1 text-xs">
                            {t('recovery.correctType')}
                            <select
                              className="min-h-11 w-full min-w-0 rounded-md border px-2 text-sm"
                              value={typeOverride[group.signature] || group.typeKey}
                              disabled={pending !== null}
                              onChange={(event) =>
                                setTypeOverride((current) => ({ ...current, [group.signature]: event.target.value }))
                              }
                            >
                              {catalog.some((type) => type.key === (typeOverride[group.signature] || group.typeKey)) ? null : (
                                <option value={group.typeKey}>{group.typeName}</option>
                              )}
                              {catalog.map((type) => (
                                <option key={type.key} value={type.key}>
                                  {type.nameHe}
                                </option>
                              ))}
                            </select>
                            <span className="text-[var(--pf-text-muted)]">{t('recovery.correctHint')}</span>
                          </label>
                          <button
                            type="button"
                            className="min-h-11 self-start rounded-md border px-3 text-sm"
                            onClick={() => onLocate(group.detectionIds[0] ?? '')}
                          >
                            {t('recovery.locate')}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {view.conflicts.length > 0 ? (
                    <div>
                      <p className="text-sm font-medium">{t('recovery.conflictTitle')}</p>
                      <ul className="mt-1 flex flex-col gap-1">
                        {view.conflicts.map((group) => (
                          <li key={group.signature} className="min-w-0 break-words text-sm text-[var(--pf-status-warning-fg)]">
                            {group.blockName} · {group.typeNames.join(' / ')} · {t('recovery.conflictBlocked')}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </>
              ) : (
                <p className="text-sm">{pending === 'load' ? t('recovery.loading') : null}</p>
              )}
              {message ? <p className="text-sm">{message}</p> : null}
            </div>
          ) : null}
        </details>
      ) : null}
    </section>
  );
}
