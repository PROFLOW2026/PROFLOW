'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { TakeoffHelpButton } from '@/modules/electrical-takeoff/ui/takeoff-help';
import { PanelCalculatorArena } from '@/modules/panel-designer/ui/panel-calculator-arena';
import { pressableClassName } from '@/components/ui/pressable';
import { cn } from '@/shared/ui/cn';
import {
  indexLocalFiles,
  isDrawingName,
  type IndexedLocalFile,
  type LocalFileRow,
} from '../domain/local-files';
import { analysisDrawingsOf, resolveExternalTakeoffHost } from '../domain/takeoff-host';
import { formatElapsedClock } from '@/modules/electrical-takeoff/ui/takeoff-job-progress-logic';
import { applyXrefReportState, manualChoiceKey, xrefReportsEqual } from '../domain/identity';
import { PART_SIZE } from '../domain/session-rules';
import {
  decideExternalTakeoffPoll,
  EXTERNAL_TAKEOFF_POLL_LIMIT,
  EXTERNAL_TAKEOFF_POLL_MS,
  EXTERNAL_TAKEOFF_REVIEW_RETRIES,
} from '../domain/takeoff-poll';
import { ExternalReview } from './external-review';
import { ExternalFolderFilesPanel } from './external-folder-files-panel';
import { folderListOpenForPlan } from './folder-list-visibility';
import type { InflatedZipFile } from '../domain/inflate-zip';
import { zipEntryAllowed } from '../domain/zip-policy';
import { completeUploadErrorMessage } from '../domain/upload-errors';
import { collectExternalToolsCloudTreeAction } from './cloud-source-actions';
import { ExternalCloudPicker, type ExternalCloudPick } from './external-cloud-picker';
import { bindFileInputChange } from '@/shared/ui/bind-file-input-change';
import { useClientReady } from '@/shared/ui/use-client-ready';
import { Link } from '@/shared/i18n/navigation';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function inflateInWorker(bytes: Uint8Array): Promise<InflatedZipFile[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./zip.worker.ts', import.meta.url));
    worker.onmessage = (event: MessageEvent<{ ok: boolean; files?: InflatedZipFile[]; message?: string }>) => {
      worker.terminate();
      if (!event.data.ok || !event.data.files) reject(new Error(event.data.message ?? 'zip_failed'));
      else resolve(event.data.files);
    };
    worker.onerror = () => {
      worker.terminate();
      reject(new Error('zip_failed'));
    };
    const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    worker.postMessage(copy, [copy]);
  });
}

const Viewer = dynamic(
  () => import('@/modules/external-storage/ui/cad/pf-dwg-versioned-viewer').then((mod) => mod.PfDwgVersionedViewer),
  { ssr: false },
);

function hostRows(list: readonly LocalFileRow[]) {
  return list.map((row) => ({ logicalId: row.logicalId, name: row.name }));
}

const fileAccept = '.dwg,.dxf,.pdf,.ctb,.stb,.pcp,.pc3,.bak,.zip';
const REVIEW_SESSION_KEY = 'exlfy-external-review';
const FOLDER_REATTACH_NOTICE =
  'כדי להציג את התוכנית והרקעים, בחרו שוב את אותה תיקייה. הסיווגים, העריכות והכמויות נשמרו.';

type StoredReview = { readonly sessionId: string; readonly hostName: string | null };

function readStoredReview(): StoredReview | null {
  try {
    const raw = sessionStorage.getItem(REVIEW_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredReview;
    if (!parsed?.sessionId) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeStoredReview(sessionId: string | null, hostName: string | null) {
  if (!sessionId) {
    sessionStorage.removeItem(REVIEW_SESSION_KEY);
    return;
  }
  sessionStorage.setItem(REVIEW_SESSION_KEY, JSON.stringify({ sessionId, hostName }));
}

export function ExternalToolsHome({
  canView,
  canTakeoff,
  wasmReady,
  canBrowseCloud = false,
  canDesignPanels = false,
}: {
  canView: boolean;
  canTakeoff: boolean;
  wasmReady: boolean;
  canBrowseCloud?: boolean;
  canDesignPanels?: boolean;
}) {
  const [rows, setRows] = useState<LocalFileRow[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [retryTakeoff, setRetryTakeoff] = useState(false);
  const [reviewSessionId, setReviewSessionId] = useState<string | null>(null);
  const [hostId, setHostId] = useState<string | null>(null);
  const [busy, setBusy] = useState<'view' | 'takeoff' | null>(null);
  const [reports, setReports] = useState<readonly { blockName: string; savedPath: string }[]>([]);
  const [choices, setChoices] = useState<
    readonly { parentLogicalId: string; blockName: string; savedPath: string; logicalId: string }[]
  >([]);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [hostPickPurpose, setHostPickPurpose] = useState<'view' | 'takeoff' | null>(null);
  const [takeoffStartedAt, setTakeoffStartedAt] = useState<string | null>(null);
  const [takeoffPercent, setTakeoffPercent] = useState<number | null>(null);
  const [clockMs, setClockMs] = useState(() => Date.now());
  const [folderListOverride, setFolderListOverride] = useState<{ key: string; open: boolean } | null>(null);
  const viewFilesRef = useRef<HTMLInputElement>(null);
  const viewFolderRef = useRef<HTMLInputElement>(null);
  const viewZipRef = useRef<HTMLInputElement>(null);
  const lastTakeoffRef = useRef<{
    source: LocalFileRow[];
    hostId: string;
    xrefChoices: readonly { parentLogicalId: string; blockName: string; savedPath: string; logicalId: string }[];
  } | null>(null);
  const takeoffFilesRef = useRef<HTMLInputElement>(null);
  const takeoffFolderRef = useRef<HTMLInputElement>(null);
  const takeoffZipRef = useRef<HTMLInputElement>(null);
  const cloudPurposeRef = useRef<'view' | 'takeoff'>('view');
  const startViewRef = useRef<(list?: FileList | File[]) => Promise<void>>(async () => undefined);
  const startTakeoffRef = useRef<(list?: FileList | File[]) => Promise<void>>(async () => undefined);
  const takeoffLockRef = useRef(false);
  const viewLockRef = useRef(false);
  const clientReady = useClientReady();
  const handleXrefReport = useCallback(
    (next: readonly { blockName: string; savedPath: string }[]) => {
      const files = rows.map((row) => ({ logicalId: row.logicalId, relativePath: row.relativePath }));
      setReports((current) => (xrefReportsEqual(current, next) ? current : next));
      setChoices((current) => applyXrefReportState(files, hostId, next, next, current).choices);
    },
    [hostId, rows],
  );
  const indexed = useMemo(() => indexLocalFiles(rows), [rows]);
  const collisions = indexed.some((row) => row.ambiguous);
  const analysisDrawings = useMemo(() => analysisDrawingsOf(hostRows(rows)), [rows]);
  const planSelected = Boolean(hostId || blobUrl);
  const workspaceLive = Boolean(reviewSessionId || (blobUrl && hostId));
  const folderListKey = hostId ?? (blobUrl ? 'view' : 'none');
  const folderListOpen =
    folderListOverride?.key === folderListKey
      ? folderListOverride.open
      : folderListOpenForPlan(planSelected);
  const selectedPlanName =
    rows.find((row) => row.logicalId === hostId)?.relativePath ??
    rows.find((row) => row.logicalId === hostId)?.name ??
    indexed[0]?.relativePath ??
    null;

  useEffect(() => {
    if (busy !== 'takeoff') return;
    const id = window.setInterval(() => setClockMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [busy]);

  async function collectFiles(list: FileList | File[]): Promise<LocalFileRow[]> {
    const next: LocalFileRow[] = [];
    for (const file of Array.from(list)) {
      const relativePath = file.webkitRelativePath || file.name;
      const archive = file.name.toLowerCase().endsWith('.zip');
      if (!zipEntryAllowed(relativePath) || (!archive && !isDrawingName(file.name))) continue;
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (file.name.toLowerCase().endsWith('.zip')) {
        let inflated: InflatedZipFile[] = [];
        try {
          inflated = await inflateInWorker(bytes);
        } catch {
          setNotice('לא ניתן לפתוח את הארכיון.');
          continue;
        }
        for (const entry of inflated) {
          next.push({
            logicalId: crypto.randomUUID(),
            relativePath: entry.name,
            name: entry.name.split(/[\\/]/).pop() || entry.name,
            bytes: entry.bytes,
          });
        }
        continue;
      }
      next.push({ logicalId: crypto.randomUUID(), relativePath, name: file.name, bytes });
    }
    return next;
  }

  function openHost(logicalId: string, source = rows) {
    const row = source.find((item) => item.logicalId === logicalId);
    if (!row) return;
    const copy = row.bytes.buffer.slice(row.bytes.byteOffset, row.bytes.byteOffset + row.bytes.byteLength) as ArrayBuffer;
    const url = URL.createObjectURL(new Blob([copy]));
    setBlobUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return url;
    });
    setHostId(logicalId);
  }

  useEffect(() => {
    const stored = readStoredReview();
    if (!stored) return;
    // sessionStorage is not available during SSR; restore the active review after mount.
    queueMicrotask(() => {
      setReviewSessionId(stored.sessionId);
      setNotice(FOLDER_REATTACH_NOTICE);
    });
  }, []);

  async function adoptRows(next: LocalFileRow[], options: { keepReview?: boolean } = {}): Promise<LocalFileRow[]> {
    setRows(next);
    setChoices([]);
    setReports([]);
    if (!options.keepReview) {
      setHostId(null);
      setReviewSessionId(null);
    }
    setBlobUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return null;
    });
    return next;
  }

  async function attachLocalFiles(list: FileList | File[]): Promise<LocalFileRow[]> {
    const loaded = await collectFiles(list);
    const stored = readStoredReview();
    const source = await adoptRows(loaded, { keepReview: Boolean(reviewSessionId || stored?.sessionId) });
    const preferredName = stored?.hostName;
    const preferredId = preferredName
      ? source.find((row) => row.name === preferredName || row.relativePath.endsWith(preferredName))?.logicalId ?? null
      : hostId;
    const resolved = resolveExternalTakeoffHost({ source: hostRows(source), currentHostId: preferredId });
    if (resolved.kind === 'host') setHostId(resolved.hostId);
    if (stored?.sessionId && !reviewSessionId) setReviewSessionId(stored.sessionId);
    setNotice(null);
    return source;
  }

  async function loadRows(list: FileList | File[]): Promise<LocalFileRow[]> {
    return adoptRows(await collectFiles(list));
  }

  async function startView(list?: FileList | File[]) {
    if (reviewSessionId && list && list.length > 0) {
      await attachLocalFiles(list);
      return;
    }
    if (!canView || viewLockRef.current) return;
    viewLockRef.current = true;
    setBusy('view');
    setNotice(null);
    try {
      const source = list ? await loadRows(list) : rows;
      const resolved = resolveExternalTakeoffHost({ source: hostRows(source), currentHostId: hostId });
      if (resolved.kind === 'none') {
        setNotice('בחרו תוכנית DWG, DXF או PDF לצפייה.');
        return;
      }
      if (resolved.kind === 'needs_pick') {
        setHostPickPurpose('view');
        setNotice('בחרו תוכנית ראשית אחת לצפייה. קבצי CTB ורקעים אינם תוכנית.');
        return;
      }
      setHostPickPurpose(null);
      openHost(resolved.hostId, source);
    } finally {
      viewLockRef.current = false;
      setBusy(null);
    }
  }

  async function runTakeoff(
    source: LocalFileRow[],
    nextHostId: string,
    xrefChoices: typeof choices,
  ) {
    lastTakeoffRef.current = { source, hostId: nextHostId, xrefChoices };
    setRetryTakeoff(false);
    setTakeoffStartedAt(new Date().toISOString());
    setTakeoffPercent(0);
    const fail = (message: string) => {
      setNotice(message);
      setRetryTakeoff(true);
    };
    setNotice('פותחים סשן זמני...');
    const response = await fetch('/api/tools/external/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ choices: xrefChoices }),
    });
    const payload = (await response.json().catch(() => null)) as { error?: string; sessionId?: string } | null;
    if (response.status === 503 || payload?.error === 'migration_required') {
      fail('סשן הניתוח מחכה לאישור SQL של מיגרציה 0217. לא נוצרה שורה.');
      return;
    }
    if (!response.ok || !payload?.sessionId) {
      fail('פתיחת הסשן נכשלה.');
      return;
    }
    const sessionId = payload.sessionId;
    const uploadSource = source.filter((row) => row.logicalId === nextHostId);
    if (uploadSource.length !== 1) {
      fail('יש לבחור תוכנית ראשית אחת לכתב הכמויות.');
      return;
    }
    for (const row of uploadSource) {
      const fileResponse = await fetch(`/api/tools/external/sessions/${sessionId}/files`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          logicalId: row.logicalId,
          relativePath: row.relativePath,
          role: row.logicalId === nextHostId ? 'host' : 'xref',
          size: row.bytes.byteLength,
        }),
      });
      if (!fileResponse.ok) {
        fail('רישום הקבצים נכשל. לא הופעל ניתוח.');
        return;
      }
    }
    for (const row of uploadSource) {
      const hash = await sha256Hex(row.bytes);
      const partTotal = Math.max(1, Math.ceil(row.bytes.byteLength / PART_SIZE));
      for (let index = 0; index < partTotal; index += 1) {
        const slice = row.bytes.subarray(index * PART_SIZE, (index + 1) * PART_SIZE);
        const copy = new Uint8Array(slice.byteLength);
        copy.set(slice);
        const partResponse = await fetch(
          `/api/tools/external/sessions/${sessionId}/files/${row.logicalId}/part?partIndex=${index}`,
          { method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, body: new Blob([copy]) },
        );
        if (!partResponse.ok) {
          fail(
            partResponse.status === 503
              ? 'תוכן הקובץ לא נשמר. לא הופעל ניתוח.'
              : 'העלאת חלק נכשלה. לא הופעל ניתוח.',
          );
          return;
        }
      }
      const completeResponse = await fetch(`/api/tools/external/sessions/${sessionId}/files/${row.logicalId}/complete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sha256: hash }),
      });
      if (!completeResponse.ok) {
        const payload = (await completeResponse.json().catch(() => null)) as { error?: string } | null;
        fail(completeUploadErrorMessage(payload?.error, completeResponse.status));
        return;
      }
    }
    const analyzeResponse = await fetch(`/api/tools/external/sessions/${sessionId}/analyze`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ requestId: crypto.randomUUID() }),
    });
    if (!analyzeResponse.ok) {
      const payload = (await analyzeResponse.json().catch(() => null)) as { error?: string } | null;
      fail(
        payload?.error === 'no_drawings'
          ? completeUploadErrorMessage('no_drawings', analyzeResponse.status)
          : payload?.error === 'worker_capability'
            ? 'שירות הניתוח אינו תומך בכלים החיצוניים כרגע.'
            : 'הקבצים ננעלו, והשיגור לניתוח נכשל.',
      );
      return;
    }
    for (let attempt = 0; attempt < EXTERNAL_TAKEOFF_POLL_LIMIT; attempt += 1) {
      const sessionResponse = await fetch(`/api/tools/external/sessions/${sessionId}`);
      const sessionBody = (await sessionResponse.json().catch(() => null)) as {
        status?: string;
        message?: string | null;
        percent?: number | null;
        error?: string;
      } | null;
      if (typeof sessionBody?.percent === 'number') setTakeoffPercent(sessionBody.percent);
      const decision = decideExternalTakeoffPoll({
        httpStatus: sessionResponse.status,
        status: sessionBody?.status,
        message: sessionBody?.message ?? sessionBody?.error,
      });
      if (decision.action === 'stop') {
        fail(decision.error);
        return;
      }
      if (decision.action === 'try_review') {
        let opened = false;
        for (let reviewAttempt = 0; reviewAttempt < EXTERNAL_TAKEOFF_REVIEW_RETRIES; reviewAttempt += 1) {
          const review = await fetch(`/api/tools/external/sessions/${sessionId}/review`);
          if (review.ok) {
            opened = true;
            break;
          }
          const reviewBody = (await review.json().catch(() => null)) as { error?: string; message?: string } | null;
          const reviewDecision = decideExternalTakeoffPoll({
            httpStatus: review.status,
            status: sessionBody?.status,
            message: reviewBody?.message ?? sessionBody?.message,
            reviewError: reviewBody?.error,
          });
          if (reviewDecision.action === 'stop') {
            fail(reviewDecision.error);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 400));
        }
        if (opened) {
          const hostName = source.find((row) => row.logicalId === nextHostId)?.name ?? null;
          writeStoredReview(sessionId, hostName);
          setReviewSessionId(sessionId);
          setRetryTakeoff(false);
          setNotice('התוצאה נקלטת. מסך הסקירה הקיים מציג את הגיליונות ואת כתב הכמויות.');
          return;
        }
        fail('התוצאה לא נשמרה. אפשר לנסות שוב.');
        return;
      }
      if (attempt === 0 || attempt % 5 === 0) {
        setNotice(
          typeof sessionBody?.message === 'string' && sessionBody.message
            ? sessionBody.message
            : 'הניתוח רץ. הסקירה נפתחת כשהתוצאה נשמרת.',
        );
      }
      await new Promise((resolve) => setTimeout(resolve, EXTERNAL_TAKEOFF_POLL_MS));
    }
    fail('הניתוח לא הסתיים בזמן. אפשר לנסות שוב.');
  }

  async function retryLastTakeoff() {
    const last = lastTakeoffRef.current;
    if (!canTakeoff || busy || !last) return;
    setBusy('takeoff');
    setNotice(null);
    try {
      await runTakeoff(last.source, last.hostId, last.xrefChoices);
    } finally {
      setBusy(null);
    }
  }

  async function startTakeoff(list?: FileList | File[]) {
    if ((reviewSessionId || readStoredReview()) && list && list.length > 0) {
      await attachLocalFiles(list);
      return;
    }
    if (!canTakeoff || takeoffLockRef.current) return;
    const picked = list ? Array.from(list) : [];
    if (picked.length) {
      setRows(
        picked.map((file) => ({
          logicalId: crypto.randomUUID(),
          relativePath: file.webkitRelativePath || file.name,
          name: file.name,
          bytes: new Uint8Array(),
        })),
      );
    }
    takeoffLockRef.current = true;
    setBusy('takeoff');
    setNotice(null);
    try {
      const loaded = picked.length ? await collectFiles(picked) : rows;
      if (picked.length && loaded.length === 0) {
        setNotice('בחרו תוכנית כדי להפיק כתב כמויות.');
        return;
      }
      const source = picked.length ? await adoptRows(loaded) : loaded;
      const resolved = resolveExternalTakeoffHost({ source: hostRows(source), currentHostId: hostId });
      if (resolved.kind === 'none') {
        setNotice('בחרו תוכנית כדי להפיק כתב כמויות.');
        return;
      }
      if (resolved.kind === 'needs_pick') {
        setHostPickPurpose('takeoff');
        setNotice('בחרו תוכנית ראשית אחת. שאר הקבצים ישמשו כרקע בלבד.');
        return;
      }
      setHostPickPurpose(null);
      setHostId(resolved.hostId);
      await runTakeoff(source, resolved.hostId, list ? [] : choices);
    } finally {
      takeoffLockRef.current = false;
      setBusy(null);
    }
  }

  useEffect(() => {
    startViewRef.current = startView;
    startTakeoffRef.current = startTakeoff;
  });

  useEffect(() => {
    const unbind = [
      bindFileInputChange(viewFilesRef.current, (files) => void startViewRef.current(files)),
      bindFileInputChange(viewFolderRef.current, (files) => void startViewRef.current(files)),
      bindFileInputChange(viewZipRef.current, (files) => void startViewRef.current(files)),
      bindFileInputChange(takeoffFilesRef.current, (files) => void startTakeoffRef.current(files)),
      bindFileInputChange(takeoffFolderRef.current, (files) => void startTakeoffRef.current(files)),
      bindFileInputChange(takeoffZipRef.current, (files) => void startTakeoffRef.current(files)),
    ];
    return () => {
      for (const stop of unbind) stop();
    };
  }, [canView, canTakeoff]);

  function onViewCardClick() {
    if (rows.length > 0) {
      void startView();
      return;
    }
    viewFilesRef.current?.click();
  }

  function onTakeoffCardClick() {
    if (!reviewSessionId) {
      const stored = readStoredReview();
      if (stored && rows.length > 0) {
        setReviewSessionId(stored.sessionId);
        setNotice(null);
        return;
      }
    }
    if (rows.length > 0) {
      void startTakeoff();
      return;
    }
    takeoffFilesRef.current?.click();
  }

  function openCloudPicker(purpose: 'view' | 'takeoff') {
    if (!canBrowseCloud || busy) return;
    cloudPurposeRef.current = purpose;
    setCloudOpen(true);
  }

  async function startFromCloud(pick: ExternalCloudPick) {
    const purpose = cloudPurposeRef.current;
    if (busy) return;
    if (purpose === 'view' && !canView) return;
    if (purpose === 'takeoff' && !canTakeoff) return;
    setBusy(purpose);
    setNotice('אוספים את קבצי השרטוט מהענן...');
    try {
      const collected = await collectExternalToolsCloudTreeAction(
        pick.kind === 'folder'
          ? { folderId: pick.folderId, folderName: pick.folderName }
          : { fileId: pick.fileId },
      );
      if ('error' in collected && collected.error) {
        setNotice(collected.error);
        return;
      }
      if (!('files' in collected) || !collected.files) {
        setNotice('פתיחה מהענן נכשלה.');
        return;
      }
      const next: LocalFileRow[] = [];
      for (let index = 0; index < collected.files.length; index += 1) {
        const file = collected.files[index]!;
        setNotice(`מורידים קובץ ${index + 1} מתוך ${collected.files.length}...`);
        const response = await fetch(
          `/api/tools/external/cloud-file?fileId=${encodeURIComponent(file.fileId)}`,
        );
        if (!response.ok) {
          setNotice('ההורדה מהענן נכשלה. לא נפתח חלקית.');
          return;
        }
        next.push({
          logicalId: crypto.randomUUID(),
          relativePath: file.relativePath,
          name: file.name,
          bytes: new Uint8Array(await response.arrayBuffer()),
        });
      }
      const source = await adoptRows(next);
      const preferred = collected.hostRelativePath;
      const preferredId = preferred ? source.find((row) => row.relativePath === preferred)?.logicalId ?? null : null;
      const resolved = resolveExternalTakeoffHost({
        source: hostRows(source),
        currentHostId: preferredId,
      });
      if (resolved.kind === 'none') {
        setNotice('לא נמצאה תוכנית לפתיחה.');
        return;
      }
      if (resolved.kind === 'needs_pick') {
        setHostPickPurpose(purpose);
        setNotice('בחרו תוכנית ראשית אחת.');
        return;
      }
      const nextHost = resolved.hostId;
      if (purpose === 'view') {
        openHost(nextHost, source);
        setNotice(null);
        return;
      }
      setHostId(nextHost);
      await runTakeoff(source, nextHost, []);
    } catch {
      setNotice('ההורדה מהענן נכשלה. לא נפתח חלקית.');
    } finally {
      setBusy(null);
    }
  }

  const visibleIndex = wasmReady ? indexed : indexed.filter((row) => !row.ambiguous);
  const viewerFiles = useMemo(
    () =>
      visibleIndex.map((row) => {
        const source = rows.find((item) => item.logicalId === row.logicalId);
        return {
          name: row.relativePath,
          logicalId: row.logicalId,
          sizeBytes: row.size,
          getBytes: async () => source?.bytes ?? new Uint8Array(),
        };
      }),
    [rows, visibleIndex],
  );

  function candidatesFor(savedPath: string, blockName: string): IndexedLocalFile[] {
    const saved = savedPath.trim();
    const base = (saved || blockName).split(/[\\/]/).pop()?.toLowerCase() ?? '';
    const exact = indexed.filter((row) => saved.length > 0 && row.relativePath.replace(/\\/g, '/').toLowerCase() === saved.toLowerCase());
    if (exact.length === 1) return [];
    const named = indexed.filter((row) => base.length > 0 && row.name.toLowerCase() === base);
    if (named.length === 1) return [];
    if (named.length > 1) return named;
    return indexed;
  }

  useEffect(() => {
    return () => {
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [blobUrl]);

  const actionCardClass = cn(
    pressableClassName,
    'flex min-h-28 w-full min-w-0 flex-col items-stretch gap-1 rounded-lg border p-4 text-start',
    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--pf-focus-ring)]',
    'disabled:pointer-events-none disabled:opacity-60',
  );

  return (
    <div
      className={cn('flex min-w-0 flex-col gap-4 overflow-x-hidden', workspaceLive && 'lg:gap-2')}
      dir="rtl"
      data-testid="external-tools-home"
      data-client-ready={clientReady ? '1' : '0'}
    >
      <header className={`flex min-w-0 items-start gap-2 ${workspaceLive ? 'shrink-0' : ''}`}>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-semibold">כלים מקצועיים</h1>
          {workspaceLive ? null : (
            <p className="mt-1 text-sm text-[var(--pf-text-secondary)]">שתי פעולות נפרדות: צפייה בתוכנית, או הפקת כתב כמויות.</p>
          )}
        </div>
        <TakeoffHelpButton topic="tools" />
      </header>
      <div className={`grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 ${workspaceLive ? 'hidden' : ''}`}>
        {canDesignPanels ? (
          <Link
            href="/tools/panels"
            data-testid="panel-designer-entry"
            className={cn(
              actionCardClass,
              'border-[var(--pf-border-strong)] bg-[var(--pf-action-secondary)] text-[var(--pf-text-primary)]',
              'hover:bg-[var(--pf-action-secondary-hover)] active:bg-[var(--pf-action-secondary-active)]',
            )}
          >
            <span className="text-base font-semibold">תכנון לוחות</span>
            <span className="text-sm font-normal text-[var(--pf-text-secondary)]">
              חזית, חד־קווי, פלטה, פיקוד וכמויות מאותו לוח. הסמלים שחולצו אינם מאומתים עד אישור.
            </span>
          </Link>
        ) : null}
        {canView ? (
          <section
            className="min-w-0"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (event.dataTransfer.files.length > 0) void startView(event.dataTransfer.files);
            }}
          >
            <button
              type="button"
              data-pf="external-tools-view"
              className={cn(
                actionCardClass,
                'border-[var(--pf-border-strong)] bg-[var(--pf-action-secondary)] text-[var(--pf-text-primary)]',
                'hover:bg-[var(--pf-action-secondary-hover)] active:bg-[var(--pf-action-secondary-active)]',
              )}
              disabled={busy !== null}
              aria-busy={busy === 'view' || undefined}
              onClick={onViewCardClick}
            >
              <span className="flex items-center gap-2 text-base font-semibold">
                {busy === 'view' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                פתיחת תוכנית לצפייה
              </span>
              <span className="text-sm font-normal text-[var(--pf-text-secondary)]">
                הקובץ נשאר במכשיר. אין העלאה ואין פרויקט.
              </span>
            </button>
            <div className="mt-1 flex min-w-0 flex-wrap gap-1">
              <Button
                type="button"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => viewFolderRef.current?.click()}
              >
                בחירת תיקייה לצפייה
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => viewZipRef.current?.click()}
              >
                פתיחת ZIP לצפייה
              </Button>
              {canBrowseCloud ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => openCloudPicker('view')}
                >
                  פתיחה מהענן לצפייה
                </Button>
              ) : null}
            </div>
            <input
              ref={viewFilesRef}
              className="sr-only"
              type="file"
              multiple
              accept={fileAccept}
            />
            <input
              ref={viewFolderRef}
              className="sr-only"
              type="file"
              multiple
              {...{ webkitdirectory: '', directory: '' }}
            />
            <input
              ref={viewZipRef}
              className="sr-only"
              type="file"
              accept=".zip"
            />
          </section>
        ) : null}
        {canTakeoff ? (
          <section
            className="min-w-0"
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              if (event.dataTransfer.files.length > 0) void startTakeoff(event.dataTransfer.files);
            }}
          >
            <button
              type="button"
              data-pf="external-tools-takeoff"
              className={cn(
                actionCardClass,
                'border-transparent bg-[var(--pf-action-primary)] text-[var(--pf-action-primary-fg)]',
                'hover:bg-[var(--pf-action-primary-hover)] active:bg-[var(--pf-action-primary-active)]',
              )}
              disabled={busy !== null}
              aria-busy={busy === 'takeoff' || undefined}
              onClick={onTakeoffCardClick}
            >
              <span className="flex items-center gap-2 text-base font-semibold">
                {busy === 'takeoff' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                הפקת כתב כמויות
              </span>
              <span className="text-sm font-normal opacity-90">ניתוח זמני לשש שעות, בלי שורה בפרויקט.</span>
            </button>
            <div className="mt-1 flex min-w-0 flex-wrap gap-1">
              <Button
                type="button"
                variant="ghost"
                disabled={busy !== null}
                data-testid="external-tools-takeoff-folder"
                onClick={() => takeoffFolderRef.current?.click()}
              >
                בחירת תיקייה לכתב כמויות
              </Button>
              <Button
                type="button"
                variant="ghost"
                disabled={busy !== null}
                onClick={() => takeoffZipRef.current?.click()}
              >
                פתיחת ZIP לכתב כמויות
              </Button>
              {canBrowseCloud ? (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => openCloudPicker('takeoff')}
                >
                  פתיחה מהענן לכתב כמויות
                </Button>
              ) : null}
            </div>
            <input
              ref={takeoffFilesRef}
              data-testid="external-tools-takeoff-files"
              className="sr-only"
              type="file"
              multiple
              accept={fileAccept}
            />
            <input
              ref={takeoffFolderRef}
              data-testid="external-tools-takeoff-folder-input"
              className="sr-only"
              type="file"
              multiple
              {...{ webkitdirectory: '', directory: '' }}
            />
            <input
              ref={takeoffZipRef}
              className="sr-only"
              type="file"
              accept=".zip"
            />
          </section>
        ) : null}
      </div>
      {canDesignPanels && !workspaceLive ? <PanelCalculatorArena /> : null}
      {hostId
        ? reports.map((row) => {
            const options = candidatesFor(row.savedPath, row.blockName);
            if (options.length === 0) return null;
            const key = manualChoiceKey({ parentLogicalId: hostId, blockName: row.blockName, savedPath: row.savedPath });
            return (
              <label key={key} className="flex min-w-0 flex-col gap-1 text-sm">
                <span className="break-words">
                  בחירת רקע: {row.blockName} {row.savedPath ? `(${row.savedPath})` : '(נתיב ריק)'}
                </span>
                <select
                  className="min-h-11 max-w-full"
                  value={choices.find((choice) => manualChoiceKey(choice) === key)?.logicalId ?? ''}
                  onChange={(event) => {
                    const logicalId = event.target.value;
                    setChoices((current) => [
                      ...current.filter((choice) => manualChoiceKey(choice) !== key),
                      ...(logicalId
                        ? [{ parentLogicalId: hostId, blockName: row.blockName, savedPath: row.savedPath, logicalId }]
                        : []),
                    ]);
                  }}
                >
                  <option value="">בחרו קובץ. אין בחירה אוטומטית.</option>
                  {options.map((option) => (
                    <option key={option.logicalId} value={option.logicalId}>
                      {option.name} — {option.relativePath}
                    </option>
                  ))}
                </select>
              </label>
            );
          })
        : null}
      {collisions ? (
        <p className="min-w-0 text-sm text-[var(--pf-text-secondary)]">
          גרסה 3 הקפואה לא מבדילה בין קבצים באותו שם, והם לא נשלחים אליה.
        </p>
      ) : null}
      <ExternalFolderFilesPanel
        files={indexed}
        hostId={hostId}
        selectedPlanName={selectedPlanName}
        planSelected={planSelected}
        open={folderListOpen}
        onToggle={() => setFolderListOverride({ key: folderListKey, open: !folderListOpen })}
        canView={canView}
        canTakeoff={canTakeoff}
        busy={busy !== null}
        onOpenHost={(logicalId) => {
          setHostPickPurpose(null);
          openHost(logicalId);
        }}
        onPickHost={(logicalId) => {
          setHostPickPurpose(null);
          setHostId(logicalId);
          void (async () => {
            setBusy('takeoff');
            try {
              await runTakeoff(rows, logicalId, choices);
            } finally {
              setBusy(null);
            }
          })();
        }}
      />
      {hostPickPurpose ? (
        <div className="flex min-w-0 flex-col gap-2 rounded-md border border-[var(--pf-border-default)] p-3" data-testid="external-tools-host-pick">
          <p className="text-sm">
            {hostPickPurpose === 'takeoff'
              ? 'בחרו תוכנית ראשית אחת לניתוח. שאר הקבצים בתיקייה ישמשו כרקע בלבד.'
              : 'בחרו תוכנית ראשית אחת לצפייה.'}
          </p>
          <div className="flex min-w-0 flex-wrap gap-2">
            {analysisDrawings.map((drawing) => (
              <Button
                key={drawing.logicalId}
                type="button"
                variant="secondary"
                className="min-h-11"
                onClick={() => {
                  const purpose = hostPickPurpose;
                  setHostPickPurpose(null);
                  if (purpose === 'view') {
                    openHost(drawing.logicalId);
                    setNotice(null);
                    return;
                  }
                  setHostId(drawing.logicalId);
                  void (async () => {
                    setBusy('takeoff');
                    try {
                      await runTakeoff(rows, drawing.logicalId, choices);
                    } finally {
                      setBusy(null);
                    }
                  })();
                }}
              >
                {drawing.name}
              </Button>
            ))}
          </div>
        </div>
      ) : null}
      {busy === 'takeoff' ? (
        <div className="flex min-w-0 flex-col gap-1" data-testid="external-tools-takeoff-progress" role="status">
          <p className="text-sm">
            {typeof takeoffPercent === 'number' ? `${Math.round(takeoffPercent)}% · ` : null}
            {formatElapsedClock(takeoffStartedAt, clockMs) ? `${formatElapsedClock(takeoffStartedAt, clockMs)} · ` : null}
            {notice ?? 'הניתוח רץ'}
          </p>
        </div>
      ) : null}
      {notice ? (
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <p className="min-w-0 text-sm" role="status">
            {notice}
          </p>
          {retryTakeoff ? (
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 w-full min-w-0 sm:w-auto"
              disabled={busy !== null}
              onClick={() => void retryLastTakeoff()}
            >
              ניסיון חוזר
            </Button>
          ) : null}
        </div>
      ) : null}
      {reviewSessionId ? (
        <div className="flex min-w-0 flex-col gap-2">
          <div className="flex min-w-0 shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <Button
              type="button"
              variant="secondary"
              className="min-h-11 w-full min-w-0 sm:w-auto"
              data-testid="external-tools-close-review"
              onClick={() => {
                setReviewSessionId(null);
                setFolderListOverride({ key: folderListKey, open: true });
              }}
            >
              סגירת סקירה
            </Button>
            {rows.length === 0 ? (
              <Button
                type="button"
                variant="secondary"
                className="min-h-11 w-full min-w-0 sm:w-auto"
                data-testid="external-tools-reattach-folder"
                onClick={() => takeoffFolderRef.current?.click()}
              >
                בחירת תיקייה מחדש
              </Button>
            ) : null}
          </div>
          {rows.length === 0 ? (
            <p className="text-sm" role="status" data-testid="external-tools-folder-reattach-notice">
              {FOLDER_REATTACH_NOTICE}
            </p>
          ) : null}
          <div className="flex min-w-0 w-full flex-col">
            <ExternalReview
              sessionId={reviewSessionId}
              hostBytes={rows.find((row) => row.logicalId === hostId)?.bytes ?? rows[0]?.bytes ?? null}
              hostLogicalId={hostId ?? undefined}
              indexedFiles={viewerFiles}
              xrefChoices={choices}
              wasmReady={wasmReady}
            />
          </div>
        </div>
      ) : null}
      {blobUrl && hostId ? (
        <div className="flex min-w-0 flex-col overflow-hidden max-lg:h-[70dvh] max-lg:min-h-[420px] lg:h-[calc(100dvh-6rem)] lg:min-h-[42rem]">
          <Viewer
            url={blobUrl}
            fileName={rows.find((row) => row.logicalId === hostId)?.relativePath ?? 'plan.dwg'}
            reloadKey={1}
            onRetry={() => undefined}
            scope="org"
            wasmBaseUrl={wasmReady ? '/pf-cad/external/wasm' : undefined}
            hostLogicalId={hostId}
            xrefChoices={choices}
            onXrefReport={handleXrefReport}
            devCadIndexedFiles={viewerFiles}
          />
        </div>
      ) : null}
      {canBrowseCloud ? (
        <ExternalCloudPicker
          open={cloudOpen}
          onOpenChange={setCloudOpen}
          onPick={(pick) => void startFromCloud(pick)}
        />
      ) : null}
    </div>
  );
}
