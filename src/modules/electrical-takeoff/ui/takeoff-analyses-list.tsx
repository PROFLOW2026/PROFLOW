'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useClientReady } from '@/shared/ui/use-client-ready';
import { useTakeoffListDialog, writeTakeoffListDialog } from './takeoff-list-dialog-store';
import { useRouter } from '@/shared/i18n/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { Archive, ArchiveRestore, Library, MoreVertical, Pencil, Plus, Trash2, FileSpreadsheet } from 'lucide-react';
import type { AnalysisSummary } from '../domain/contracts';
import { useTakeoffApi } from './api-provider';
import type { ProjectCloudFileBrowserActions } from '@/modules/external-storage/client/project-cloud-file-picker-types';
import { TakeoffHelpButton } from './takeoff-help';
import { TakeoffUploadWizard } from './takeoff-upload-wizard';
import { TakeoffExternalCompare } from './takeoff-external-compare';
import { TakeoffRevisionCompare } from './takeoff-revision-compare';
import { disciplineLabel } from '../domain/discipline-profile';
import { TakeoffLibraryDialog } from './takeoff-workspace-panels';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

export interface TakeoffAnalysesListProps {
  projectId: string;
  basePath: string;
  uploadApiBase: string;
  libraryImportPath?: string;
  cloudBrowserActions?: ProjectCloudFileBrowserActions;
  initialDialog?: 'new' | 'library' | null;
}

export function TakeoffAnalysesList({
  projectId,
  basePath,
  uploadApiBase,
  libraryImportPath = '/api/takeoff/library-import',
  cloudBrowserActions,
  initialDialog = null,
}: TakeoffAnalysesListProps) {
  const t = useTranslations('takeoff');
  const api = useTakeoffApi();
  const router = useRouter();
  const [items, setItems] = useState<AnalysisSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [showArchived, setShowArchived] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  const [libraryPlannerKey, setLibraryPlannerKey] = useState('');
  const [canManageLibrary, setCanManageLibrary] = useState(false);
  const [openingUnified, setOpeningUnified] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const clientReady = useClientReady();
  const dialog = useTakeoffListDialog(initialDialog);
  const wizardOpen = dialog === 'new';
  const libraryOpen = dialog === 'library';
  const dialogOpenedAtRef = useRef(0);

  const setTakeoffDialog = (value: 'new' | 'library' | null) => {
    if (value === null && dialogOpenedAtRef.current > 0 && Date.now() - dialogOpenedAtRef.current < 450) {
      return;
    }
    if (value === 'new' || value === 'library') dialogOpenedAtRef.current = Date.now();
    writeTakeoffListDialog(value);
  };

  const plannerKeysForLibrary = useMemo(() => {
    const keys = new Set<string>();
    for (const row of items) {
      const pk = row.plannerKey?.trim();
      if (pk) keys.add(pk);
    }
    return [...keys].sort((a, b) => a.localeCompare(b, 'he'));
  }, [items]);
  const activeLibraryPlannerKey = libraryPlannerKey || plannerKeysForLibrary[0] || '';

  useEffect(() => {
    let cancelled = false;
    void api
      .getTakeoffInputCapabilities(projectId)
      .then((caps) => {
        if (!cancelled) setCanManageLibrary(Boolean(caps.canManageLibrary));
      })
      .catch(() => {
        if (!cancelled) setCanManageLibrary(false);
      });
    return () => {
      cancelled = true;
    };
  }, [api, projectId]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setListError(null);
    try {
      const list = await api.listAnalyses(projectId, { includeArchived: showArchived });
      const visible = showArchived ? list : list.filter((row) => !row.archivedAtIso);
      setItems(visible);
    } catch (error) {
      setListError(error instanceof Error ? error.message : 'list_failed');
    } finally {
      setLoading(false);
    }
  }, [api, projectId, showArchived]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      setListError(null);
      try {
        const list = await api.listAnalyses(projectId, { includeArchived: showArchived });
        if (cancelled) return;
        const visible = showArchived ? list : list.filter((row) => !row.archivedAtIso);
        setItems(visible);
      } catch (error) {
        if (cancelled) return;
        setListError(error instanceof Error ? error.message : 'list_failed');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, projectId, showArchived]);

  const startNew = () => {
    setTakeoffDialog('new');
  };

  const openUnified = () => {
    if (openingUnified) return;
    setOpeningUnified(true);
    setListError(null);
    void api
      .openUnifiedTakeoff(projectId)
      .then((opened) => router.push(`${basePath}/${opened.analysisId}`))
      .catch((error: unknown) => {
        setListError(error instanceof Error ? error.message : 'unified_failed');
        setOpeningUnified(false);
      });
  };

  const statusLabel = (status: AnalysisSummary['status']) => t(`status.${status}`);

  return (
    <div
      className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 overflow-x-hidden p-4"
      data-testid="takeoff-analyses-list"
      data-client-ready={clientReady ? '1' : '0'}
      data-library-open={libraryOpen ? '1' : '0'}
      data-wizard-open={wizardOpen ? '1' : '0'}
    >
      <header className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-start gap-2">
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-[var(--pf-text-primary)]">{t('list.title')}</h1>
            <p className="text-sm text-[var(--pf-text-secondary)]">{t('list.subtitle')}</p>
          </div>
          <TakeoffHelpButton topic="start" />
        </div>
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 w-full sm:w-auto"
            onClick={() => setShowArchived((v) => !v)}
          >
            {showArchived ? t('list.hideArchived') : t('list.showArchived')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            data-testid="takeoff-open-library-list"
            className="min-h-11 w-full sm:w-auto"
            onClick={() => setTakeoffDialog('library')}
          >
            <Library className="size-4 shrink-0" aria-hidden />
            {t('library.open')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            data-testid="takeoff-open-unified"
            className="min-h-11 w-full sm:w-auto"
            disabled={!clientReady || openingUnified}
            onClick={openUnified}
          >
            <FileSpreadsheet className="size-4 shrink-0" aria-hidden />
            {openingUnified ? t('common.loading') : t('list.unified')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            data-testid="takeoff-external-compare-open"
            className="min-h-11 w-full sm:w-auto"
            disabled={!clientReady}
            onClick={() => setCompareOpen(true)}
          >
            {t('list.externalCompare')}
          </Button>
          <Button
            type="button"
            variant="secondary"
            data-testid="takeoff-revision-compare-open"
            className="min-h-11 w-full sm:w-auto"
            disabled={!clientReady}
            onClick={() => setRevisionOpen(true)}
          >
            {t('list.revisionCompare')}
          </Button>
          <Button
            type="button"
            data-testid="takeoff-new-analysis"
            className="min-h-11 w-full sm:w-auto"
            disabled={!clientReady}
            onClick={startNew}
          >
            <Plus className="size-4" />
            {t('list.newAnalysis')}
          </Button>
        </div>
      </header>

      {listError ? (
        <p className="rounded-md border border-[var(--pf-status-danger-border)] bg-[var(--pf-status-danger-bg)] px-3 py-2 text-sm text-[var(--pf-status-danger-fg)]" role="alert">
          {listError}
        </p>
      ) : null}

      {loading ? (
        <p className="text-sm text-[var(--pf-text-muted)]" role="status">
          {t('common.loading')}
        </p>
      ) : items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-[var(--pf-border-default)] p-6 text-center">
          <FileSpreadsheet className="mx-auto mb-2 size-8 text-[var(--pf-text-muted)]" aria-hidden />
          <p className="text-sm text-[var(--pf-text-secondary)]">{t('list.empty')}</p>
        </div>
      ) : (
        <ul className="flex flex-col gap-2">
          {items.map((row) => (
            <li key={row.id}>
              <div className="flex min-h-11 w-full min-w-0 items-stretch gap-1 rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)]">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center justify-between gap-3 px-3 py-2 text-start hover:bg-[var(--pf-action-subtle-hover)]"
                  data-testid="takeoff-analysis-open"
                  onClick={() => router.push(`${basePath}/${row.id}`)}
                >
                  <span className="min-w-0 flex-1 truncate font-medium text-[var(--pf-text-primary)]">
                    {row.name}
                    {row.archivedAtIso ? (
                      <span className="ms-2 text-xs font-normal text-[var(--pf-text-muted)]">
                        {t('list.archivedBadge')}
                      </span>
                    ) : null}
                  </span>
                  <span className="shrink-0 rounded-md bg-[var(--pf-bg-muted)] px-2 py-0.5 text-xs text-[var(--pf-text-secondary)]">
                    {disciplineLabel(row.discipline)}
                  </span>
                  <span className="shrink-0 rounded-md bg-[var(--pf-bg-muted)] px-2 py-0.5 text-xs text-[var(--pf-text-secondary)]">
                    {statusLabel(row.status)}
                  </span>
                </button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="shrink-0 self-center"
                      aria-label={t('list.actionsMenu')}
                    >
                      <MoreVertical className="size-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[12rem]">
                    <DropdownMenuItem
                      onClick={async () => {
                        const next = window.prompt(t('list.renamePrompt'), row.name);
                        if (next == null || !next.trim()) return;
                        setListError(null);
                        await api.renameAnalysis(row.id, next.trim());
                        void refresh();
                      }}
                    >
                      <Pencil className="size-4" />
                      {t('list.rename')}
                    </DropdownMenuItem>
                    {row.archivedAtIso ? (
                      <DropdownMenuItem
                        onClick={async () => {
                          setListError(null);
                          await api.restoreAnalysis(row.id);
                          void refresh();
                        }}
                      >
                        <ArchiveRestore className="size-4" />
                        {t('list.restore')}
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem
                        onClick={async () => {
                          setListError(null);
                          await api.archiveAnalysis(row.id);
                          void refresh();
                        }}
                      >
                        <Archive className="size-4" />
                        {t('list.archive')}
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      destructive
                      onClick={async () => {
                        if (!window.confirm(t('list.deleteConfirm', { name: row.name }))) return;
                        try {
                          setListError(null);
                          await api.deleteAnalysis(row.id);
                          void refresh();
                        } catch {
                          setListError(t('list.deleteFailed'));
                        }
                      }}
                    >
                      <Trash2 className="size-4" />
                      {t('list.delete')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </li>
          ))}
        </ul>
      )}

      {wizardOpen ? (
        <TakeoffUploadWizard
          projectId={projectId}
          uploadApiBase={uploadApiBase}
          cloudBrowserActions={cloudBrowserActions}
          onClose={() => {
            setTakeoffDialog(null);
            void refresh();
          }}
          onStarted={(analysisId) => {
            setTakeoffDialog(null);
            router.push(`${basePath}/${analysisId}`);
          }}
        />
      ) : null}
      {compareOpen ? (
        <TakeoffExternalCompare
          projectId={projectId}
          analyses={items.filter((row) => !row.archivedAtIso)}
          onClose={() => setCompareOpen(false)}
        />
      ) : null}
      {revisionOpen ? (
        <TakeoffRevisionCompare
          projectId={projectId}
          analyses={items.filter((row) => !row.archivedAtIso)}
          onClose={() => setRevisionOpen(false)}
        />
      ) : null}

      <TakeoffLibraryDialog
        plannerKey={activeLibraryPlannerKey}
        open={libraryOpen}
        onClose={() => setTakeoffDialog(null)}
        canManageLibrary={canManageLibrary}
        plannerKeyOptions={plannerKeysForLibrary}
        onPlannerKeyChange={setLibraryPlannerKey}
        libraryImportPath={libraryImportPath}
        allowPlannerKeyInput
      />
    </div>
  );
}