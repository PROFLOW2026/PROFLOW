'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Library, Plus } from 'lucide-react';
import type {
  CatalogType,
  LibraryHistoryRow,
  MeasurementRule,
  MeasurementRuleSet,
  SymbolLibraryEntry,
  TakeoffDesignOffice,
} from '../domain/contracts';
import { isCatalogAssignedTypeKey } from '../domain/library';
import { DEFAULT_RULE_SET } from '../domain/measurement';
import { useTakeoffApi } from './api-provider';
import { blurSelectOnWheel } from './blur-select-on-wheel';
import { importLibraryFilesIndependent } from './library-import-client';
import { TakeoffBoqTemplateDialog } from './takeoff-boq-template-dialog';
import { TakeoffHelpButton } from './takeoff-help';
import { TakeoffTypePicker, type TakeoffCatalogMutations } from './takeoff-type-picker';

const RULE_MODES: MeasurementRule['mode'][] = ['count_each', 'group_by_proximity', 'exclude'];

export type OfficeLibraryRow = {
  id: string;
  label: string;
  typeKey: string;
  verificationStatus?: SymbolLibraryEntry['verificationStatus'];
  geometryHash?: string;
  signature?: string;
  version?: number;
};

export function TakeoffRuleSetDialog({
  projectId,
  open,
  ruleSet,
  officeId,
  onClose,
  onSaved,
}: {
  projectId: string;
  open: boolean;
  ruleSet: MeasurementRuleSet;
  officeId?: string | null;
  onClose: () => void;
  onSaved: (rs: MeasurementRuleSet) => void;
}) {
  const t = useTranslations('takeoff');
  const api = useTakeoffApi();
  const [draft, setDraft] = useState(ruleSet);
  const [templateOpen, setTemplateOpen] = useState(false);
  if (!open) return null;

  const updateRule = (id: string, patch: Partial<MeasurementRule>) => {
    setDraft({
      ...draft,
      rules: draft.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    });
  };

  const addRule = () => {
    const template = DEFAULT_RULE_SET.rules[0]!;
    const rule: MeasurementRule = {
      ...template,
      id: `rule-${Date.now()}`,
      label: t('rules.newRuleLabel'),
    };
    setDraft({ ...draft, rules: [...draft.rules, rule] });
  };

  const removeRule = (id: string) => {
    setDraft({ ...draft, rules: draft.rules.filter((r) => r.id !== id) });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-2 sm:items-center" role="dialog" aria-modal>
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col rounded-xl border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-4">
        <h2 className="text-base font-semibold">{t('rules.title')}</h2>
        <p className="mt-1 text-xs text-[var(--pf-text-muted)]">{t('rules.hint')}</p>
        <label className="mt-3 text-xs font-medium">{t('rules.name')}</label>
        <input
          className="min-h-11 w-full rounded-md border border-[var(--pf-border-default)] px-3 text-sm"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
        <ul className="mt-2 max-h-64 space-y-2 overflow-y-auto">
          {draft.rules.map((r) => (
            <li key={r.id} className="space-y-1 rounded-md border border-[var(--pf-border-default)] p-2 text-xs">
              <input
                className="min-h-11 w-full rounded-md border px-2 text-sm"
                value={r.label}
                onChange={(e) => updateRule(r.id, { label: e.target.value })}
              />
              <select
                className="min-h-11 w-full rounded-md border px-2 text-sm"
                value={r.mode}
                onWheel={blurSelectOnWheel}
                onChange={(e) => updateRule(r.id, { mode: e.target.value as MeasurementRule['mode'] })}
              >
                {RULE_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {t(`rules.mode.${mode}`)}
                  </option>
                ))}
              </select>
              {r.mode === 'group_by_proximity' ? (
                <input
                  className="min-h-11 w-full rounded-md border px-2 text-sm"
                  inputMode="decimal"
                  placeholder={t('rules.proximityPx')}
                  value={r.proximity?.radiusPx ?? ''}
                  onChange={(e) => {
                    const radiusPx = Number(e.target.value);
                    updateRule(r.id, {
                      proximity: Number.isFinite(radiusPx) ? { radiusPx } : undefined,
                    });
                  }}
                />
              ) : null}
              <input
                className="min-h-11 w-full rounded-md border px-2 text-sm"
                placeholder={t('rules.appliesTypes')}
                value={r.appliesTo.typeKeys?.join(', ') ?? ''}
                onChange={(e) =>
                  updateRule(r.id, {
                    appliesTo: {
                      ...r.appliesTo,
                      typeKeys: e.target.value
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean),
                    },
                  })
                }
              />
              <Button type="button" variant="danger" size="sm" className="min-h-11 w-full" onClick={() => removeRule(r.id)}>
                {t('rules.removeRule')}
              </Button>
            </li>
          ))}
        </ul>
        <Button type="button" variant="secondary" className="mt-2 min-h-11" onClick={addRule}>
          <Plus className="size-4" />
          {t('rules.addRule')}
        </Button>
        <Button type="button" variant="secondary" className="mt-2 min-h-11 w-full" onClick={() => setTemplateOpen(true)}>
          {t('boqTemplate.openFromRules')}
        </Button>
        <DialogFooter
          onClose={onClose}
          onSave={() => void api.saveRuleSet(projectId, draft).then(onSaved)}
          saveLabel={t('rules.save')}
          closeLabel={t('common.close')}
        />
        <TakeoffBoqTemplateDialog open={templateOpen} officeId={officeId} onClose={() => setTemplateOpen(false)} />
      </div>
    </div>
  );
}

function DialogFooter({
  onClose,
  onSave,
  saveLabel,
  closeLabel,
}: {
  onClose: () => void;
  onSave: () => void;
  saveLabel: string;
  closeLabel: string;
}) {
  return (
    <div className="mt-4 flex gap-2">
      <Button type="button" variant="secondary" className="min-h-11 flex-1" onClick={onClose}>
        {closeLabel}
      </Button>
      <Button type="button" className="min-h-11 flex-1" onClick={onSave}>
        {saveLabel}
      </Button>
    </div>
  );
}

function catalogLabel(catalog: readonly CatalogType[], typeKey: string, unclassified: string): string {
  if (!isCatalogAssignedTypeKey(typeKey)) return unclassified;
  return catalog.find((row) => row.key === typeKey)?.nameHe ?? typeKey;
}

function TakeoffOfficeLibraryShell({
  rows,
  query,
  onQuery,
  canManageLibrary,
  selectedIds,
  onToggleSelect,
  onImportAnalysis,
  onPickFiles,
  onBulkAssign,
  onRowAssign,
  onBulkVerify,
  importAnalysisDisabled,
  busy,
  catalog,
  bulkTypeKey,
  onBulkTypeKey,
  catalogMutations,
  onCatalogSaved,
  expandedId,
  onExpand,
  history,
  preview,
}: {
  rows: readonly OfficeLibraryRow[];
  query: string;
  onQuery: (q: string) => void;
  canManageLibrary?: boolean;
  selectedIds: ReadonlySet<string>;
  onToggleSelect: (id: string) => void;
  onImportAnalysis: () => void;
  onPickFiles: (files: FileList) => void;
  onBulkAssign: () => void;
  onRowAssign: (id: string, typeKey: string) => void;
  onBulkVerify: () => void;
  importAnalysisDisabled?: boolean;
  busy?: boolean;
  catalog: readonly CatalogType[];
  bulkTypeKey: string;
  onBulkTypeKey: (key: string) => void;
  catalogMutations?: TakeoffCatalogMutations;
  onCatalogSaved?: (type: CatalogType) => void;
  expandedId: string | null;
  onExpand: (id: string | null) => void;
  history: readonly LibraryHistoryRow[];
  preview: SymbolLibraryEntry | null;
}) {
  const t = useTranslations('takeoff');

  const filteredOffice = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((row) => {
      const blob = `${row.label} ${row.typeKey} ${row.signature ?? ''}`.toLowerCase();
      return blob.includes(q);
    });
  }, [query, rows]);

  const selectedAssignable = useMemo(() => {
    const selected = rows.filter((row) => selectedIds.has(row.id));
    return selected.length > 0 && selected.every((row) => isCatalogAssignedTypeKey(row.typeKey));
  }, [rows, selectedIds]);

  const statusLabel = (status: OfficeLibraryRow['verificationStatus']) => {
    if (status === 'verified') return t('library.statusVerified');
    if (status === 'proposed') return t('library.statusProposed');
    return t('library.statusUnverified');
  };

  return (
    <section
      className="mt-4 flex min-w-0 flex-col gap-2 border-t border-[var(--pf-border-default)] pt-4"
      data-testid="takeoff-office-library-shell"
      aria-labelledby="takeoff-office-library-heading"
    >
      <header className="flex min-w-0 flex-wrap items-center gap-2">
        <Library className="size-4 shrink-0 text-[var(--pf-text-muted)]" aria-hidden />
        <h3 id="takeoff-office-library-heading" className="min-w-0 flex-1 text-sm font-semibold text-[var(--pf-text-primary)]">
          {t('library.officeTitle')}
        </h3>
      </header>
      <p className="text-xs text-[var(--pf-text-muted)]">{t('library.officeWave2Hint')}</p>
      {canManageLibrary ? (
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-11 min-w-0 flex-1"
              data-testid="takeoff-office-library-import"
              disabled={importAnalysisDisabled || busy}
              onClick={onImportAnalysis}
            >
              {t('library.officeImport')}
            </Button>
            <label className="min-h-11 min-w-0 flex-1">
              <span className="sr-only">{t('library.officeImportFiles')}</span>
              <input
                type="file"
                accept=".dwg,.dxf,application/dxf,image/vnd.dxf,application/acad"
                multiple
                data-testid="takeoff-office-library-file"
                disabled={busy}
                className="min-h-11 w-full min-w-0 text-sm file:me-2 file:min-h-11 file:rounded-md file:border-0 file:bg-[var(--pf-bg-muted)] file:px-3 file:text-sm"
                onChange={(event) => {
                  const files = event.target.files;
                  if (files && files.length > 0) onPickFiles(files);
                  event.target.value = '';
                }}
              />
            </label>
          </div>
          <TakeoffTypePicker
            catalog={catalog}
            value={bulkTypeKey}
            onChange={onBulkTypeKey}
            disabled={busy}
            testId="takeoff-office-library-type"
            canManageCatalog={canManageLibrary}
            mutations={catalogMutations}
            onCatalogSaved={onCatalogSaved}
          />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="min-h-11 min-w-0 flex-1"
              data-testid="takeoff-office-library-assign"
              disabled={busy || selectedIds.size === 0 || !isCatalogAssignedTypeKey(bulkTypeKey)}
              onClick={onBulkAssign}
            >
              {t('library.officeBulkAssign', { count: selectedIds.size })}
            </Button>
            <Button
              type="button"
              size="sm"
              className="min-h-11 min-w-0 flex-1"
              data-testid="takeoff-office-library-verify"
              disabled={busy || selectedIds.size === 0 || !selectedAssignable}
              onClick={onBulkVerify}
            >
              {t('library.officeBulkVerify', { count: selectedIds.size })}
            </Button>
          </div>
          {selectedIds.size > 0 && !selectedAssignable ? (
            <p className="text-xs text-[var(--pf-status-danger-fg)]" data-testid="takeoff-office-library-verify-blocked">
              {t('library.officeVerifyNeedsType')}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-xs text-[var(--pf-text-secondary)]">{t('library.officeManageHint')}</p>
      )}
      <input
        type="search"
        data-testid="takeoff-office-library-search"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        placeholder={t('library.officeSearch')}
        className="min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] px-3 text-sm text-[var(--pf-text-primary)]"
      />
      <ul className="max-h-[40vh] min-h-[4.5rem] overflow-y-auto overflow-x-hidden rounded-md border border-dashed border-[var(--pf-border-default)] p-1">
        {filteredOffice.length === 0 ? (
          <li className="flex min-w-0 flex-col gap-1 px-2 py-3 text-center">
            <p className="text-sm font-medium text-[var(--pf-text-secondary)]">{t('library.officeEmptyTitle')}</p>
            <p className="text-xs text-[var(--pf-text-muted)]">
              {query.trim() ? t('library.officeEmptySearch') : t('library.officeEmptyBody')}
            </p>
          </li>
        ) : (
          filteredOffice.map((row) => {
            const open = expandedId === row.id;
            return (
              <li
                key={row.id}
                className="min-w-0 border-b border-[var(--pf-border-default)] px-2 py-2 text-sm last:border-b-0"
              >
                <div className="flex min-h-11 min-w-0 items-center gap-2">
                  {canManageLibrary && (row.verificationStatus === 'proposed' || row.verificationStatus === 'unverified') ? (
                    <input
                      type="checkbox"
                      className="size-5 shrink-0"
                      data-testid={`takeoff-office-library-select-${row.id}`}
                      aria-label={row.label}
                      checked={selectedIds.has(row.id)}
                      onChange={() => onToggleSelect(row.id)}
                    />
                  ) : (
                    <span className="size-5 shrink-0" aria-hidden />
                  )}
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 flex-col items-stretch gap-0.5 text-start"
                    data-testid={`takeoff-office-library-row-${row.id}`}
                    onClick={() => onExpand(open ? null : row.id)}
                  >
                    <span className="min-w-0 truncate font-medium text-[var(--pf-text-primary)]">{row.label}</span>
                    <span className="min-w-0 truncate text-xs text-[var(--pf-text-muted)]">
                      {catalogLabel(catalog, row.typeKey, t('library.officeUnclassified'))}
                    </span>
                  </button>
                  <span className="shrink-0 text-xs text-[var(--pf-text-muted)]">{statusLabel(row.verificationStatus)}</span>
                </div>
                {open ? (
                  <div className="mt-2 flex min-w-0 flex-col gap-2 overflow-x-hidden rounded-md bg-[var(--pf-bg-muted)] p-2" data-testid="takeoff-office-library-preview">
                    <p className="break-all text-xs text-[var(--pf-text-secondary)]">
                      {t('library.officePreview')}: {row.signature ?? '—'}
                    </p>
                    <p className="break-all text-xs text-[var(--pf-text-muted)]">
                      geometryHash {row.geometryHash ?? '—'}
                      {row.version ? ` · ${t('library.officeVersion', { version: row.version })}` : ''}
                    </p>
                    {preview?.template?.maskB64 ? (
                      <p className="text-xs text-[var(--pf-text-secondary)]">{t('library.officePreviewMask')}</p>
                    ) : null}
                    {canManageLibrary ? (
                      <TakeoffTypePicker
                        catalog={catalog}
                        value={isCatalogAssignedTypeKey(row.typeKey) ? row.typeKey : ''}
                        onChange={(typeKey) => onRowAssign(row.id, typeKey)}
                        disabled={busy}
                        testId={`takeoff-office-library-row-type-${row.id}`}
                        canManageCatalog={canManageLibrary}
                        mutations={catalogMutations}
                        onCatalogSaved={onCatalogSaved}
                      />
                    ) : null}
                    {history.length > 0 ? (
                      <ul className="max-h-24 overflow-y-auto overflow-x-hidden text-xs" data-testid="takeoff-office-library-history">
                        {history.map((item) => (
                          <li key={item.id} className="min-w-0 truncate text-[var(--pf-text-muted)]">
                            {item.createdAtIso.slice(0, 16)} · {item.action}
                            {item.fromStatus && item.toStatus ? ` (${item.fromStatus}→${item.toStatus})` : ''}
                            {typeof item.payload.learnedFromKind === 'string' ? ` · ${item.payload.learnedFromKind}` : ''}
                            {typeof item.payload.importSource === 'object' &&
                            item.payload.importSource &&
                            'fileName' in item.payload.importSource &&
                            typeof item.payload.importSource.fileName === 'string'
                              ? ` · ${item.payload.importSource.fileName}`
                              : ''}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-[var(--pf-text-muted)]">{t('library.officeHistoryEmpty')}</p>
                    )}
                  </div>
                ) : null}
              </li>
            );
          })
        )}
      </ul>
    </section>
  );
}

export function TakeoffLibraryDialog({
  plannerKey,
  open,
  onClose,
  canManageLibrary,
  onPlannerKeyChange,
  importFileIds,
  libraryImportPath = '/api/takeoff/library-import',
  allowPlannerKeyInput = false,
}: {
  plannerKey: string;
  open: boolean;
  onClose: () => void;
  canManageLibrary?: boolean;
  /** When opened from the analyses list — pick planner scope without an active analysis. */
  plannerKeyOptions?: readonly string[];
  onPlannerKeyChange?: (key: string) => void;
  /** DWG/DXF file ids available for office catalog import (e.g. from the open analysis). */
  importFileIds?: readonly string[];
  /** Same-origin POST for DWG/DXF import without an open analysis. */
  libraryImportPath?: string;
  allowPlannerKeyInput?: boolean;
}) {
  const t = useTranslations('takeoff');
  const api = useTakeoffApi();
  const [entries, setEntries] = useState<SymbolLibraryEntry[]>([]);
  const [catalog, setCatalog] = useState<CatalogType[]>([]);
  const [plannerQuery, setPlannerQuery] = useState('');
  const [officeQuery, setOfficeQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [bulkTypeKey, setBulkTypeKey] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [history, setHistory] = useState<LibraryHistoryRow[]>([]);
  const [typedPlannerKey, setTypedPlannerKey] = useState(plannerKey);
  const [actionError, setActionError] = useState<string | null>(null);
  const [importProgress, setImportProgress] = useState<string | null>(null);
  const [offices, setOffices] = useState<TakeoffDesignOffice[]>([]);
  const [selectedOfficeId, setSelectedOfficeId] = useState('');
  const [newOfficeName, setNewOfficeName] = useState('');

  const libraryScope = selectedOfficeId || plannerKey.trim();

  const reload = () => {
    const key = libraryScope;
    if (!key) return Promise.resolve();
    return Promise.all([api.listLibrary(key), api.listCatalog()])
      .then(([library, types]) => {
        setEntries(library);
        setCatalog(types);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    if (!open) return;
    void api.listDesignOffices().then((rows) => {
      setOffices(rows);
      setSelectedOfficeId((current) => current || rows.find((row) => row.isDefault)?.id || rows[0]?.id || '');
    }).catch(() => undefined);
  }, [api, open]);

  useEffect(() => {
    if (!open) return;
    const key = libraryScope;
    if (!key) return;
    void Promise.all([api.listLibrary(key), api.listCatalog()])
      .then(([library, types]) => {
        setEntries(library);
        setCatalog(types);
      })
      .catch(() => undefined);
  }, [api, libraryScope, open]);

  useEffect(() => {
    if (!expandedId) return;
    let cancelled = false;
    void api
      .listLibraryHistory(expandedId)
      .then((rows) => {
        if (!cancelled) setHistory(rows);
      })
      .catch(() => {
        if (!cancelled) setHistory([]);
      });
    return () => {
      cancelled = true;
    };
  }, [api, expandedId]);

  const officeRows: OfficeLibraryRow[] = useMemo(
    () =>
      entries.map((e) => ({
        id: e.id,
        label: e.label ?? e.typeKey,
        typeKey: e.typeKey,
        verificationStatus: e.verificationStatus,
        geometryHash: e.geometryHash,
        signature: e.signature,
        version: e.version,
      })),
    [entries],
  );

  const importIds = useMemo(() => (importFileIds ?? []).filter(Boolean), [importFileIds]);

  const filteredEntries = useMemo(() => {
    const q = plannerQuery.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => {
      const blob = `${e.label ?? ''} ${e.typeKey}`.toLowerCase();
      return blob.includes(q);
    });
  }, [entries, plannerQuery]);

  const catalogMutations: TakeoffCatalogMutations | undefined = canManageLibrary
    ? {
        create: (input) => api.createCatalogType(input),
        update: (input) => api.updateCatalogType(input),
        archive: (input) => api.archiveCatalogType(input),
      }
    : undefined;

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const runBusy = (work: () => Promise<unknown>) => {
    setBusy(true);
    setActionError(null);
    void work()
      .then(() => reload())
      .catch((caught: unknown) => {
        const rawMessage = caught instanceof Error ? caught.message : '';
        if (/[\u0590-\u05FF]/.test(rawMessage)) {
          setActionError(rawMessage);
          return;
        }
        const rawCode =
          caught && typeof caught === 'object' && 'takeoffCode' in caught
            ? String((caught as { takeoffCode: string }).takeoffCode)
            : rawMessage.startsWith('takeoff.errors.')
              ? rawMessage.slice('takeoff.errors.'.length)
              : rawMessage;
        const code = rawCode.replace(/^(takeoff\.errors\.|errors\.)+/, '');
        const translated = code ? t(`errors.${code}` as never) : '';
        setActionError(translated && !translated.startsWith('errors.') ? translated : t('library.importFailed'));
      })
      .finally(() => {
        setBusy(false);
        setImportProgress(null);
      });
  };

  if (!open) return null;
  const preview = entries.find((row) => row.id === expandedId) ?? null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center overflow-x-hidden bg-black/40 p-2 sm:items-center"
      role="dialog"
      aria-modal
      aria-labelledby="takeoff-library-dialog-title"
    >
      <div className="flex h-[min(90dvh,100%)] w-full min-w-0 max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)]">
        <div className="shrink-0 border-b border-[var(--pf-border-default)] p-4">
        <div className="flex min-w-0 items-start gap-2">
          <h2 id="takeoff-library-dialog-title" className="min-w-0 flex-1 text-base font-semibold text-[var(--pf-text-primary)]">
            {t('library.title')}
          </h2>
          <TakeoffHelpButton topic="library" />
        </div>
        <div className="mt-2 flex min-w-0 flex-col gap-2">
          {offices.length > 0 ? (
            <label className="flex min-w-0 flex-col gap-1 text-xs">
              <span className="font-medium text-[var(--pf-text-secondary)]">{t('library.plannerScope')}</span>
              <select
                data-testid="takeoff-library-planner-select"
                className="min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
                value={selectedOfficeId}
                onWheel={blurSelectOnWheel}
                onChange={(e) => {
                  setSelectedOfficeId(e.target.value);
                  const office = offices.find((row) => row.id === e.target.value);
                  if (office && onPlannerKeyChange) onPlannerKeyChange(office.id);
                }}
              >
                {offices.map((office) => (
                  <option key={office.id} value={office.id}>
                    {office.name}
                    {office.isDefault ? ` (${t('library.officeDefault')})` : ''}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="min-w-0 text-xs text-[var(--pf-text-muted)]">{t('library.officeNone')}</p>
          )}
          {allowPlannerKeyInput ? (
            <div className="flex min-w-0 flex-col gap-2 sm:flex-row">
              <input
                data-testid="takeoff-library-planner-input"
                className="min-h-11 min-w-0 flex-1 rounded-md border border-[var(--pf-border-default)] px-3 text-sm font-normal text-[var(--pf-text-primary)]"
                value={newOfficeName || typedPlannerKey}
                onChange={(e) => {
                  setNewOfficeName(e.target.value);
                  setTypedPlannerKey(e.target.value);
                }}
                placeholder={t('library.officePlannerKeyHint')}
              />
              <Button
                type="button"
                data-testid="takeoff-office-create"
                className="min-h-11 shrink-0"
                disabled={busy || !(newOfficeName || typedPlannerKey).trim()}
                onClick={() => {
                  const name = (newOfficeName || typedPlannerKey).trim();
                  if (!name) return;
                  runBusy(async () => {
                    const created = await api.createDesignOffice({ name });
                    setOffices((prev) => [...prev, created]);
                    setSelectedOfficeId(created.id);
                    setNewOfficeName('');
                    if (onPlannerKeyChange) onPlannerKeyChange(created.id);
                  });
                }}
              >
                {t('library.officeCreate')}
              </Button>
            </div>
          ) : null}
          {selectedOfficeId && canManageLibrary ? (
            <div className="flex min-w-0 flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                className="min-h-11"
                disabled={busy}
                onClick={() => {
                  const name = window.prompt(t('library.officeRename'), offices.find((row) => row.id === selectedOfficeId)?.name ?? '');
                  if (!name?.trim()) return;
                  runBusy(async () => {
                    const updated = await api.renameDesignOffice(selectedOfficeId, name.trim());
                    setOffices((prev) => prev.map((row) => (row.id === updated.id ? updated : row)));
                  });
                }}
              >
                {t('library.officeRename')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                className="min-h-11"
                disabled={busy || offices.find((row) => row.id === selectedOfficeId)?.isDefault}
                onClick={() => {
                  runBusy(async () => {
                    const updated = await api.setDefaultDesignOffice(selectedOfficeId);
                    setOffices((prev) => prev.map((row) => ({ ...row, isDefault: row.id === updated.id })));
                  });
                }}
              >
                {t('library.officeDefault')}
              </Button>
            </div>
          ) : null}
        </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-4">
        <label className="mt-3 flex min-w-0 flex-col gap-1 text-xs font-medium text-[var(--pf-text-secondary)]">
          {t('library.searchPlanner')}
          <input
            type="search"
            data-testid="takeoff-library-search"
            value={plannerQuery}
            onChange={(e) => setPlannerQuery(e.target.value)}
            placeholder={t('library.searchPlannerPlaceholder')}
            className="min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] px-3 text-sm font-normal text-[var(--pf-text-primary)]"
          />
        </label>
        <ul className="mt-2 min-h-[3rem] overflow-x-hidden rounded-md border border-[var(--pf-border-default)] p-1">
          {filteredEntries.length === 0 ? (
            <li className="flex min-w-0 flex-col gap-1 px-2 py-3">
              <p className="text-sm font-medium text-[var(--pf-text-secondary)]">
                {entries.length === 0 ? t('library.emptyTitle') : t('library.emptySearchTitle')}
              </p>
              <p className="text-xs text-[var(--pf-text-muted)]">
                {entries.length === 0 ? t('library.emptyBody') : t('library.emptySearchBody')}
              </p>
            </li>
          ) : (
            filteredEntries.map((e) => (
              <li
                key={e.id}
                className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--pf-border-default)] px-2 py-2 text-sm last:border-b-0"
              >
                <span className="min-w-0 flex-1 truncate">{e.label ?? e.typeKey}</span>
                {canManageLibrary ? (
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    className="min-h-11 shrink-0"
                    onClick={() =>
                      void api.deleteLibraryEntry(e.id).then(() => setEntries((prev) => prev.filter((x) => x.id !== e.id)))
                    }
                  >
                    {t('library.delete')}
                  </Button>
                ) : null}
              </li>
            ))
          )}
        </ul>
        {actionError ? (
          <p className="mt-2 text-xs text-[var(--pf-status-danger-fg)]" role="alert" data-testid="takeoff-office-library-action-error">
            {actionError}
          </p>
        ) : null}
        <TakeoffOfficeLibraryShell
          rows={officeRows}
          query={officeQuery}
          onQuery={setOfficeQuery}
          canManageLibrary={canManageLibrary}
          selectedIds={selectedIds}
          busy={busy}
          importAnalysisDisabled={importIds.length === 0}
          catalog={catalog}
          bulkTypeKey={bulkTypeKey}
          onBulkTypeKey={setBulkTypeKey}
          catalogMutations={catalogMutations}
          onCatalogSaved={(type) => setCatalog((prev) => {
            const rest = prev.filter((row) => row.key !== type.key);
            return [...rest, type];
          })}
          expandedId={expandedId}
          onExpand={setExpandedId}
          history={history}
          preview={preview}
          onToggleSelect={toggleSelect}
          onImportAnalysis={() => {
            if (importIds.length === 0) return;
            runBusy(() => api.importOfficeLibrary(libraryScope, [...importIds]).then(() => reload()));
          }}
          onPickFiles={(files) => {
            if (!selectedOfficeId && !plannerKey.trim()) {
              setActionError(t('errors.office_required'));
              return;
            }
            runBusy(async () => {
              setImportProgress(t('library.importing'));
              await importLibraryFilesIndependent({
                libraryImportPath,
                officeId: selectedOfficeId || undefined,
                plannerKey: plannerKey || undefined,
                files,
                onProgress: (state) => {
                  setImportProgress(state.message || t('library.importing'));
                },
              });
              setImportProgress(null);
              await reload();
            });
          }}
          onBulkAssign={() => {
            if (selectedIds.size === 0 || !isCatalogAssignedTypeKey(bulkTypeKey)) return;
            runBusy(() => api.assignLibraryTypes([...selectedIds], bulkTypeKey).then(() => reload()));
          }}
          onRowAssign={(id, typeKey) => {
            if (!isCatalogAssignedTypeKey(typeKey)) return;
            runBusy(() => api.assignLibraryTypes([id], typeKey));
          }}
          onBulkVerify={() => {
            const ids = [...selectedIds].filter((id) => {
              const row = entries.find((entry) => entry.id === id);
              return Boolean(row && isCatalogAssignedTypeKey(row.typeKey));
            });
            if (ids.length === 0) {
              setActionError(t('library.officeVerifyNeedsType'));
              return;
            }
            runBusy(async () => {
              await api.bulkVerifyLibrary(ids);
              setSelectedIds(new Set());
              await reload();
            });
          }}
        />
        </div>
        <div className="shrink-0 border-t border-[var(--pf-border-default)] p-4">
          {busy ? (
            <p className="mb-2 text-xs text-[var(--pf-text-muted)]" data-testid="takeoff-library-import-progress">
              {importProgress ?? t('library.importing')}
            </p>
          ) : null}
        <Button
          type="button"
          className="min-h-11 w-full"
          onClick={() => {
            setSelectedIds(new Set());
            setActionError(null);
            setExpandedId(null);
            setHistory([]);
            setBulkTypeKey('');
            onClose();
          }}
        >
          {t('common.close')}
        </Button>
        </div>
      </div>
    </div>
  );
}

export function TakeoffConflictBanner({ message, onDismiss }: { message: string; onDismiss: () => void }) {
  return (
    <div
      className="flex items-center justify-between gap-2 border-b border-[var(--pf-status-danger-border)] bg-[var(--pf-status-danger-bg)] px-3 py-2 text-sm text-[var(--pf-status-danger-fg)]"
      role="alert"
    >
      <span className="min-w-0">{message}</span>
      <Button type="button" variant="ghost" size="sm" className="min-h-11 shrink-0" onClick={onDismiss}>
        ✕
      </Button>
    </div>
  );
}
