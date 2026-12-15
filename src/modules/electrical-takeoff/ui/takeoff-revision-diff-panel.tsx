'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { AnalysisSummary, CatalogType, RevisionBoqDiffRow, TakeoffApprovalSummary } from '../domain/contracts';
import { TakeoffRevisionCompare } from './takeoff-revision-compare';
import { TakeoffHelpButton } from './takeoff-help';
import { useTakeoffApi } from './api-provider';
import {
  formatRevisionQuantity,
  revisionRowIsArea,
  revisionRowIsLength,
  revisionRowLabel,
} from './revision-boq-diff-format';

const KINDS = ['added', 'removed', 'qty_changed', 'length_changed', 'area_changed'] as const;

export function TakeoffRevisionDiffPanel({
  analysisId,
  catalog,
  projectId,
}: {
  analysisId: string;
  catalog: readonly CatalogType[];
  projectId?: string;
}) {
  return <TakeoffRevisionDiffPanelInner key={analysisId} analysisId={analysisId} catalog={catalog} projectId={projectId} />;
}

function TakeoffRevisionDiffPanelInner({
  analysisId,
  catalog,
  projectId,
}: {
  analysisId: string;
  catalog: readonly CatalogType[];
  projectId?: string;
}) {
  const t = useTranslations('takeoff');
  const api = useTakeoffApi();
  const [approvals, setApprovals] = useState<TakeoffApprovalSummary[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [loadingApprovals, setLoadingApprovals] = useState(true);
  const [previousId, setPreviousId] = useState('');
  const [nextId, setNextId] = useState('');
  const [diffRows, setDiffRows] = useState<RevisionBoqDiffRow[] | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);
  const [responseKey, setResponseKey] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('');
  const [planCompare, setPlanCompare] = useState<AnalysisSummary[] | null>(null);
  const comparable = Boolean(previousId && nextId && previousId !== nextId);
  const requestKey = comparable ? `${previousId}::${nextId}::${refreshNonce}` : '';
  const diffBusy = Boolean(requestKey) && responseKey !== requestKey;
  const visibleDiffRows = requestKey && responseKey === requestKey ? diffRows : null;

  useEffect(() => {
    let cancelled = false;
    void api
      .listAnalysisApprovals(analysisId)
      .then((rows) => {
        if (cancelled) return;
        setApprovals(rows);
        if (rows.length >= 2) {
          setNextId(rows[0]!.id);
          setPreviousId(rows[1]!.id);
        } else if (rows.length === 1) {
          setNextId(rows[0]!.id);
          setPreviousId(rows[0]!.id);
        }
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      })
      .finally(() => {
        if (!cancelled) setLoadingApprovals(false);
      });
    return () => {
      cancelled = true;
    };
  }, [analysisId, api]);

  useEffect(() => {
    if (!requestKey) return;
    let cancelled = false;
    void api
      .compareApprovalBoq(analysisId, previousId, nextId)
      .then((rows) => {
        if (cancelled) return;
        setDiffRows(rows);
        setResponseKey(requestKey);
      })
      .catch(() => {
        if (cancelled) return;
        setDiffRows([]);
        setResponseKey(requestKey);
      });
    return () => {
      cancelled = true;
    };
  }, [analysisId, api, nextId, previousId, requestKey]);

  const filteredRows = useMemo(() => {
    if (!visibleDiffRows) return [];
    if (!kindFilter) return visibleDiffRows;
    return visibleDiffRows.filter((row) => row.kind === kindFilter);
  }, [kindFilter, visibleDiffRows]);

  const approvalLabel = (row: TakeoffApprovalSummary) =>
    t('revisions.approvalOption', {
      index: row.sequence,
      date: new Date(row.approvedAtIso).toLocaleString('he-IL'),
      reopened: row.reopenedAtIso ? t('revisions.reopenedTag') : '',
    });

  return (
    <section
      className="min-w-0 max-w-full space-y-2"
      data-testid="takeoff-revision-diff"
    >
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-[var(--pf-text-primary)]">{t('revisions.title')}</p>
          <p className="text-[11px] text-[var(--pf-text-muted)]">{t('revisions.hint')}</p>
        </div>
        <TakeoffHelpButton topic="revisions" size="sm" />
      </div>
      {projectId ? (
        <Button type="button" variant="secondary" className="min-h-11" onClick={() => void api.listAnalyses(projectId).then((rows) => setPlanCompare(rows.filter((row) => !row.archivedAtIso)))}>
          השוואת רוויזיות
        </Button>
      ) : null}
      {planCompare && projectId ? (
        <TakeoffRevisionCompare projectId={projectId} analyses={planCompare} onClose={() => setPlanCompare(null)} />
      ) : null}

      {loadingApprovals ? (
        <p className="text-xs text-[var(--pf-text-muted)]" role="status">
          {t('revisions.loadingApprovals')}
        </p>
      ) : loadError ? (
        <p className="text-xs text-[var(--pf-status-danger-fg)]">{t('revisions.loadFailed')}</p>
      ) : approvals.length === 0 ? (
        <p className="text-xs text-[var(--pf-text-muted)]" data-testid="takeoff-revision-diff-empty">
          {t('revisions.noApprovals')}
        </p>
      ) : (
        <>
          <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="min-w-0 text-[11px] text-[var(--pf-text-muted)]">
              {t('revisions.previousApproval')}
              <select
                className="mt-0.5 min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
                value={previousId}
                onChange={(e) => setPreviousId(e.target.value)}
                data-testid="takeoff-revision-previous"
              >
                <option value="">{t('revisions.pickApproval')}</option>
                {approvals.map((row) => (
                  <option key={row.id} value={row.id}>
                    {approvalLabel(row)}
                  </option>
                ))}
              </select>
            </label>
            <label className="min-w-0 text-[11px] text-[var(--pf-text-muted)]">
              {t('revisions.nextApproval')}
              <select
                className="mt-0.5 min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
                value={nextId}
                onChange={(e) => setNextId(e.target.value)}
                data-testid="takeoff-revision-next"
              >
                <option value="">{t('revisions.pickApproval')}</option>
                {approvals.map((row) => (
                  <option key={row.id} value={row.id}>
                    {approvalLabel(row)}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {previousId && nextId && previousId === nextId ? (
            <p className="text-xs text-[var(--pf-status-warning-fg)]">{t('revisions.sameApproval')}</p>
          ) : null}

          <div className="flex min-w-0 flex-wrap gap-2">
            <label className="min-w-0 flex-1 text-[11px] text-[var(--pf-text-muted)] sm:max-w-[12rem]">
              {t('revisions.filterKind')}
              <select
                className="mt-0.5 min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
                value={kindFilter}
                onChange={(e) => setKindFilter(e.target.value)}
              >
                <option value="">{t('exceptionQueue.filterAny')}</option>
                {KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(`revisions.kind.${kind}`)}
                  </option>
                ))}
              </select>
            </label>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="min-h-11 shrink-0 self-end"
              disabled={!previousId || !nextId || previousId === nextId || diffBusy}
              loading={diffBusy}
              onClick={() => {
                if (!requestKey) return;
                setRefreshNonce((n) => n + 1);
              }}
            >
              {t('revisions.refreshDiff')}
            </Button>
          </div>

          {diffBusy ? (
            <p className="text-xs text-[var(--pf-text-muted)]">{t('revisions.diffLoading')}</p>
          ) : null}

          {visibleDiffRows && !diffBusy && filteredRows.length === 0 ? (
            <p className="text-xs text-[var(--pf-text-muted)]" data-testid="takeoff-revision-diff-no-changes">
              {visibleDiffRows.length === 0 ? t('revisions.noChanges') : t('revisions.noFilterMatches')}
            </p>
          ) : null}

          {filteredRows.length > 0 ? (
            <ul className="min-w-0 max-w-full space-y-2">
              {filteredRows.map((row, index) => {
                const length = revisionRowIsLength(row);
                const area = revisionRowIsArea(row);
                const { primary, floor } = revisionRowLabel(row, catalog);
                const prev =
                  length && row.previousLengthMeters != null
                    ? row.previousLengthMeters
                    : area && row.previousAreaM2 != null
                      ? row.previousAreaM2
                      : row.previousQty;
                const next =
                  length && row.nextLengthMeters != null
                    ? row.nextLengthMeters
                    : area && row.nextAreaM2 != null
                      ? row.nextAreaM2
                      : row.nextQty;
                return (
                  <li
                    key={`${row.kind}-${row.itemKey}-${index}`}
                    className="min-w-0 rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-2"
                    data-testid="takeoff-revision-diff-row"
                  >
                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                      <span
                        className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                          row.kind === 'added'
                            ? 'bg-[var(--pf-status-success-bg)] text-[var(--pf-status-success-fg)]'
                            : row.kind === 'removed'
                              ? 'bg-[var(--pf-status-danger-bg)] text-[var(--pf-status-danger-fg)]'
                              : 'bg-[var(--pf-status-warning-bg)] text-[var(--pf-status-warning-fg)]'
                        }`}
                      >
                        {t(`revisions.kind.${row.kind}`)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-xs font-medium text-[var(--pf-text-primary)]">
                        {primary}
                      </span>
                    </div>
                    {floor ? (
                      <p className="mt-0.5 text-[10px] text-[var(--pf-text-muted)]">{floor}</p>
                    ) : null}
                    <p className="mt-1 text-xs text-[var(--pf-text-secondary)]">
                      {t('revisions.qtyChange', {
                        previous: formatRevisionQuantity(prev, length || area),
                        next: formatRevisionQuantity(next, length || area),
                        unit: length ? t('revisions.unitMeters') : area ? t('revisions.unitArea') : '',
                      })}
                    </p>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}