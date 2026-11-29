'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import type { CatalogType, RevisionBoqDiffRow, TakeoffApprovalSummary } from '../domain/contracts';
import { useTakeoffApi } from './api-provider';
import {
  formatRevisionQuantity,
  revisionRowIsLength,
  revisionRowLabel,
} from './revision-boq-diff-format';

const KINDS = ['added', 'removed', 'qty_changed', 'length_changed'] as const;

export function TakeoffRevisionDiffPanel({
  analysisId,
  catalog,
}: {
  analysisId: string;
  catalog: readonly CatalogType[];
}) {
  const t = useTranslations('takeoff');
  const api = useTakeoffApi();
  const [approvals, setApprovals] = useState<TakeoffApprovalSummary[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [loadingApprovals, setLoadingApprovals] = useState(true);
  const [previousId, setPreviousId] = useState('');
  const [nextId, setNextId] = useState('');
  const [diffRows, setDiffRows] = useState<RevisionBoqDiffRow[] | null>(null);
  const [diffBusy, setDiffBusy] = useState(false);
  const [kindFilter, setKindFilter] = useState<string>('');

  useEffect(() => {
    let cancelled = false;
    setLoadingApprovals(true);
    setLoadError(false);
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
    if (!previousId || !nextId || previousId === nextId) {
      setDiffRows(null);
      return;
    }
    let cancelled = false;
    setDiffBusy(true);
    void api
      .compareApprovalBoq(analysisId, previousId, nextId)
      .then((rows) => {
        if (!cancelled) setDiffRows(rows);
      })
      .catch(() => {
        if (!cancelled) setDiffRows([]);
      })
      .finally(() => {
        if (!cancelled) setDiffBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [analysisId, api, nextId, previousId]);

  const filteredRows = useMemo(() => {
    if (!diffRows) return [];
    if (!kindFilter) return diffRows;
    return diffRows.filter((row) => row.kind === kindFilter);
  }, [diffRows, kindFilter]);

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
      <div className="min-w-0">
        <p className="text-xs font-semibold text-[var(--pf-text-primary)]">{t('revisions.title')}</p>
        <p className="text-[11px] text-[var(--pf-text-muted)]">{t('revisions.hint')}</p>
      </div>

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
                if (!previousId || !nextId || previousId === nextId) return;
                setDiffBusy(true);
                void api
                  .compareApprovalBoq(analysisId, previousId, nextId)
                  .then(setDiffRows)
                  .finally(() => setDiffBusy(false));
              }}
            >
              {t('revisions.refreshDiff')}
            </Button>
          </div>

          {diffBusy && diffRows === null ? (
            <p className="text-xs text-[var(--pf-text-muted)]">{t('revisions.diffLoading')}</p>
          ) : null}

          {diffRows && !diffBusy && filteredRows.length === 0 ? (
            <p className="text-xs text-[var(--pf-text-muted)]" data-testid="takeoff-revision-diff-no-changes">
              {diffRows.length === 0 ? t('revisions.noChanges') : t('revisions.noFilterMatches')}
            </p>
          ) : null}

          {filteredRows.length > 0 ? (
            <ul className="min-w-0 max-w-full space-y-2">
              {filteredRows.map((row, index) => {
                const length = revisionRowIsLength(row);
                const { primary, floor } = revisionRowLabel(row, catalog);
                const prev =
                  length && row.previousLengthMeters != null
                    ? row.previousLengthMeters
                    : row.previousQty;
                const next =
                  length && row.nextLengthMeters != null ? row.nextLengthMeters : row.nextQty;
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
                        previous: formatRevisionQuantity(prev, length),
                        next: formatRevisionQuantity(next, length),
                        unit: length ? t('revisions.unitMeters') : '',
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