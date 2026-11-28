'use client';

import { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { FileText, Folder } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { StorageLoadingOverlay } from '@/modules/external-storage/ui/storage-loading-overlay';
import type { ProviderFileItem, ProviderFolderItem } from '@/modules/external-storage/client';
import { isDrawingName } from '../domain/local-files';
import {
  browseExternalToolsCloudFolderAction,
  loadExternalToolsCloudBrowserAction,
} from './cloud-source-actions';

type BrowseSegment = { readonly id: string; readonly name: string };

export type ExternalCloudPick =
  | { readonly kind: 'folder'; readonly folderId: string; readonly folderName: string }
  | { readonly kind: 'file'; readonly fileId: string };

export function ExternalCloudPicker({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (pick: ExternalCloudPick) => void;
}) {
  const [rootName, setRootName] = useState('');
  const [rootId, setRootId] = useState<string | null>(null);
  const [browsePath, setBrowsePath] = useState<readonly BrowseSegment[]>([]);
  const [folders, setFolders] = useState<readonly ProviderFolderItem[]>([]);
  const [files, setFiles] = useState<readonly ProviderFileItem[]>([]);
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [currentFolderName, setCurrentFolderName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoad] = useTransition();
  const initialLoadStartedRef = useRef(false);
  const skipInitialRootBrowseRef = useRef(true);

  const drawingFiles = files.filter((file) => isDrawingName(file.name));

  const loadFolder = useCallback((path: readonly BrowseSegment[]) => {
    startLoad(async () => {
      setError(null);
      const segment = path.length > 0 ? path[path.length - 1] : null;
      const result = await browseExternalToolsCloudFolderAction({
        folderExternalId: segment?.id ?? rootId,
        folderName: segment?.name ?? rootName,
      });
      if (result.error) {
        setError(result.error);
        setFolders([]);
        setFiles([]);
        return;
      }
      setCurrentFolderId(result.folderExternalId ?? segment?.id ?? rootId);
      setCurrentFolderName(result.folderName ?? segment?.name ?? rootName);
      setFolders(result.folders ?? []);
      setFiles(result.files ?? []);
    });
  }, [rootId, rootName]);

  useEffect(() => {
    if (!open) {
      initialLoadStartedRef.current = false;
      skipInitialRootBrowseRef.current = true;
      void Promise.resolve().then(() => {
        setBrowsePath([]);
        setFolders([]);
        setFiles([]);
        setError(null);
        setRootId(null);
        setRootName('');
        setCurrentFolderId(null);
        setCurrentFolderName('');
      });
      return;
    }
    if (initialLoadStartedRef.current) return;
    initialLoadStartedRef.current = true;
    startLoad(async () => {
      setError(null);
      const result = await loadExternalToolsCloudBrowserAction();
      if (result.error || !result.context) {
        setError(result.error ?? 'פתיחה מהענן נכשלה.');
        return;
      }
      setRootId(result.context.organizationRootFolderId);
      setRootName(result.context.organizationRootFolderName);
      setCurrentFolderId(result.folderExternalId);
      setCurrentFolderName(result.folderName);
      setFolders(result.folders ?? []);
      setFiles(result.files ?? []);
    });
  }, [open]);

  useEffect(() => {
    if (!open || !rootId) return;
    if (browsePath.length === 0 && skipInitialRootBrowseRef.current) {
      skipInitialRootBrowseRef.current = false;
      return;
    }
    loadFolder(browsePath);
  }, [browsePath, loadFolder, open, rootId]);

  const folderId = currentFolderId;
  const folderName = currentFolderName || rootName;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl" dir="rtl">
        <DialogHeader>
          <DialogTitle>פתיחה מהענן</DialogTitle>
          <DialogDescription>
            בחרו תיקייה שלמה או קובץ שרטוט. תתי־התיקיות והרקעים נאספים אוטומטית.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="relative min-h-[16rem]">
          {loading ? <StorageLoadingOverlay label="טוענים תיקיות מהענן..." blocking /> : null}
          {error ? <p className="mb-3 text-sm text-[var(--pf-danger)]">{error}</p> : null}
          <nav className="mb-3 flex min-w-0 flex-wrap items-center gap-1 text-sm">
            <button
              type="button"
              className="min-h-11 text-[var(--pf-text-brand)] underline-offset-2 hover:underline"
              onClick={() => setBrowsePath([])}
            >
              {rootName || 'שורש'}
            </button>
            {browsePath.map((segment, index) => (
              <span key={segment.id} className="flex min-w-0 items-center gap-1">
                <span className="text-[var(--pf-text-muted)]">/</span>
                <button
                  type="button"
                  className="min-h-11 max-w-full break-words text-[var(--pf-text-brand)] underline-offset-2 hover:underline"
                  onClick={() => setBrowsePath((current) => current.slice(0, index + 1))}
                >
                  {segment.name}
                </button>
              </span>
            ))}
          </nav>
          <ul className="flex min-w-0 flex-col gap-1">
            {folders.map((folder) => (
              <li key={folder.id}>
                <button
                  type="button"
                  className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 text-start hover:bg-[var(--pf-bg-muted)]"
                  onClick={() => setBrowsePath((current) => [...current, { id: folder.id, name: folder.name }])}
                >
                  <Folder className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{folder.name}</span>
                </button>
              </li>
            ))}
            {drawingFiles.map((file) => (
              <li key={file.id}>
                <button
                  type="button"
                  className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md px-2 text-start hover:bg-[var(--pf-bg-muted)]"
                  onClick={() => {
                    onPick({ kind: 'file', fileId: file.id });
                    onOpenChange(false);
                  }}
                >
                  <FileText className="size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 break-words">{file.name}</span>
                </button>
              </li>
            ))}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            ביטול
          </Button>
          <Button
            type="button"
            disabled={!folderId || loading}
            onClick={() => {
              if (!folderId) return;
              onPick({ kind: 'folder', folderId, folderName });
              onOpenChange(false);
            }}
          >
            בחירת התיקייה הזו
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
