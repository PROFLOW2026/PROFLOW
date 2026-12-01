'use client';

import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { isAnalysisDrawingName, isCompanionName, type IndexedLocalFile } from '../domain/local-files';
import { FOLDER_FILES_LIST_SCROLL_CLASS } from './folder-list-visibility';

export function ExternalFolderFilesPanel({
  files,
  hostId,
  selectedPlanName,
  planSelected,
  open,
  onToggle,
  canView,
  canTakeoff,
  busy,
  onOpenHost,
  onPickHost,
}: {
  files: readonly IndexedLocalFile[];
  hostId: string | null;
  selectedPlanName: string | null;
  planSelected: boolean;
  open: boolean;
  onToggle: () => void;
  canView: boolean;
  canTakeoff: boolean;
  busy: boolean;
  onOpenHost: (logicalId: string) => void;
  onPickHost: (logicalId: string) => void;
}) {
  const t = useTranslations('takeoff');
  if (files.length === 0) return null;

  const listVisible = open || !planSelected;

  return (
    <div className={`flex min-w-0 flex-col gap-2 ${planSelected ? 'relative z-20 shrink-0' : ''}`} data-testid="external-tools-folder-files">
      {planSelected ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-2">
          <p
            className="min-w-0 flex-1 truncate text-sm text-[var(--pf-text-primary)]"
            data-testid="external-tools-selected-plan"
            title={selectedPlanName ?? undefined}
          >
            {t('workspace.selectedPlan', { name: selectedPlanName ?? '' })}
          </p>
          <Button
            type="button"
            variant="secondary"
            className="min-h-11 shrink-0"
            data-testid="external-tools-folder-files-toggle"
            aria-expanded={listVisible}
            aria-controls="external-tools-folder-files-list"
            aria-label={listVisible ? t('workspace.folderFilesCollapse') : t('workspace.folderFilesExpand')}
            onClick={onToggle}
          >
            {t('workspace.folderFilesToggle', { count: files.length })}
          </Button>
        </div>
      ) : null}
      <ul
        id="external-tools-folder-files-list"
        data-testid="external-tools-folder-files-list"
        hidden={!listVisible}
        className={`flex min-w-0 flex-col gap-2 ${FOLDER_FILES_LIST_SCROLL_CLASS} ${
          planSelected
            ? 'absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-2 shadow-lg'
            : ''
        }`}
      >
        {files.map((row) => (
          <li
            key={row.logicalId}
            data-testid="external-tools-selected-file"
            data-host={row.logicalId === hostId ? '1' : '0'}
            className="min-w-0 rounded-md border border-[var(--pf-border-default)] p-3"
          >
            <p className="break-words text-sm">{row.relativePath}</p>
            {canView && isAnalysisDrawingName(row.name) ? (
              <Button
                type="button"
                variant="secondary"
                className="mt-2"
                data-testid="external-tools-open-host"
                onClick={() => onOpenHost(row.logicalId)}
              >
                פתיחה לצפייה
              </Button>
            ) : null}
            {canTakeoff && isAnalysisDrawingName(row.name) ? (
              <Button
                type="button"
                variant="ghost"
                className="mt-2"
                data-testid="external-tools-pick-host"
                disabled={busy}
                onClick={() => onPickHost(row.logicalId)}
              >
                ניתוח תוכנית זו
              </Button>
            ) : null}
            {isCompanionName(row.name) ? (
              <p className="mt-2 text-xs text-[var(--pf-text-secondary)]">קובץ נלווה — לא נפתח במציג ולא מנותח.</p>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
}
