'use client';

import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import { TakeoffHelpButton } from './takeoff-help';
import type { EffectiveDetection, ExceptionQueueItem, TakeoffEdit } from '../domain/contracts';
import {
  emptyExceptionQueueFilter,
  filterExceptionQueue,
  groupExceptionQueueByKind,
  type ExceptionQueueFilter,
} from './exception-queue-fallback';

export function TakeoffExceptionQueuePanel({
  queue,
  orphans,
  detections,
  sheets,
  filter,
  onFilterChange,
  onFocusItem,
  activeItemId,
}: {
  queue: readonly ExceptionQueueItem[];
  orphans: readonly TakeoffEdit[] | undefined;
  detections: readonly EffectiveDetection[];
  sheets: readonly { sheetKey: string; name: string }[];
  filter: ExceptionQueueFilter;
  onFilterChange: (patch: Partial<ExceptionQueueFilter>) => void;
  onFocusItem: (item: ExceptionQueueItem) => void;
  activeItemId: string | null;
}) {
  const t = useTranslations('takeoff');
  const filtered = useMemo(
    () => filterExceptionQueue(queue, detections, filter),
    [queue, detections, filter],
  );
  const grouped = useMemo(() => groupExceptionQueueByKind(filtered), [filtered]);

  const typeOptions = useMemo(() => {
    const keys = new Set<string>();
    for (const d of detections) {
      if (d.typeKey) keys.add(d.typeKey);
    }
    return [...keys].sort((a, b) => a.localeCompare(b, 'en'));
  }, [detections]);

  const sheetOptions = useMemo(() => {
    const seen = new Set<string>();
    return sheets.filter((s) => {
      if (seen.has(s.sheetKey)) return false;
      seen.add(s.sheetKey);
      return true;
    });
  }, [sheets]);

  return (
    <div className="min-w-0 max-w-full space-y-2" data-testid="takeoff-exception-queue">
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-1">
        <div className="flex min-w-0 items-center gap-1">
          <p className="text-xs font-semibold text-[var(--pf-text-primary)]">{t('exceptionQueue.title')}</p>
          <TakeoffHelpButton topic="exceptions" size="sm" />
        </div>
        <p className="text-[10px] text-[var(--pf-text-muted)]">
          {t('exceptionQueue.queueCount', { shown: filtered.length, total: queue.length })}
        </p>
      </div>
      <div className="grid min-w-0 grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="min-w-0 text-[11px] text-[var(--pf-text-muted)]">
          {t('exceptionQueue.filterType')}
          <select
            className="mt-0.5 min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
            value={filter.typeKey}
            onChange={(e) => onFilterChange({ typeKey: e.target.value })}
          >
            <option value="">{t('exceptionQueue.filterAny')}</option>
            {typeOptions.map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-[11px] text-[var(--pf-text-muted)]">
          {t('exceptionQueue.filterStatus')}
          <select
            className="mt-0.5 min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
            value={filter.status}
            onChange={(e) => onFilterChange({ status: e.target.value as ExceptionQueueFilter['status'] })}
          >
            <option value="">{t('exceptionQueue.filterAny')}</option>
            <option value="suggested">{t('exceptionQueue.statusSuggested')}</option>
            <option value="confirmed">{t('exceptionQueue.statusConfirmed')}</option>
          </select>
        </label>
        <label className="min-w-0 text-[11px] text-[var(--pf-text-muted)]">
          {t('exceptionQueue.filterSheet')}
          <select
            className="mt-0.5 min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
            value={filter.sheetKey}
            onChange={(e) => onFilterChange({ sheetKey: e.target.value })}
          >
            <option value="">{t('exceptionQueue.filterAny')}</option>
            {sheetOptions.map((s) => (
              <option key={s.sheetKey} value={s.sheetKey}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-[11px] text-[var(--pf-text-muted)]">
          {t('exceptionQueue.filterKind')}
          <select
            className="mt-0.5 min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
            value={filter.kind}
            onChange={(e) => onFilterChange({ kind: e.target.value as ExceptionQueueFilter['kind'] })}
          >
            <option value="">{t('exceptionQueue.filterAny')}</option>
            {(
              [
                'hard_hold',
                'unclassified',
                'legend_conflict',
                'conversion',
                'orphan_edit',
                'linear_unscaled',
                'multi_accessory',
                'detail_duplicate',
                'install_unknown',
              ] as const
            ).map((kind) => (
              <option key={kind} value={kind}>
                {t(`exceptionQueue.kind.${kind}`)}
              </option>
            ))}
          </select>
        </label>
        <label className="min-w-0 text-[11px] text-[var(--pf-text-muted)] sm:col-span-2">
          {t('exceptionQueue.filterBoq')}
          <input
            className="mt-0.5 min-h-11 w-full min-w-0 rounded-md border border-[var(--pf-border-default)] px-2 text-sm"
            value={filter.boqQuery}
            placeholder={t('exceptionQueue.filterBoqPlaceholder')}
            onChange={(e) => onFilterChange({ boqQuery: e.target.value })}
          />
        </label>
      </div>

      {filtered.length === 0 ? (
        <p className="text-xs text-[var(--pf-text-muted)]" data-testid="takeoff-exception-queue-empty">
          {queue.length === 0 ? t('exceptionQueue.emptyClear') : t('exceptionQueue.emptyFilter')}
        </p>
      ) : (
        <ul className="min-w-0 max-w-full divide-y divide-[var(--pf-border-default)] overflow-hidden rounded-lg border border-[var(--pf-border-default)]">
          {[...grouped.entries()].map(([kind, items]) => (
            <li key={kind} className="min-w-0">
              <p className="bg-[var(--pf-bg-surface)] px-2 py-1 text-[11px] font-semibold text-[var(--pf-text-secondary)]">
                {t(`exceptionQueue.kind.${kind}`)} ({items.length})
              </p>
              <ul>
                {items.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      data-testid="takeoff-exception-queue-item"
                      className={`flex min-h-11 w-full min-w-0 items-center gap-2 px-2 py-1 text-start text-xs hover:bg-[var(--pf-action-subtle-hover)] ${
                        activeItemId === item.id ? 'bg-[var(--pf-action-subtle-active)]' : ''
                      }`}
                      onClick={() => onFocusItem(item)}
                    >
                      <span className="min-w-0 flex-1 truncate text-[var(--pf-text-primary)]">{item.message}</span>
                      {item.sheetKey ? (
                        <span className="shrink-0 text-[10px] text-[var(--pf-text-muted)]">{item.sheetKey}</span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      )}

      {orphans && orphans.length > 0 ? (
        <section className="min-w-0 rounded-lg border border-[var(--pf-border-default)] p-2" data-testid="takeoff-orphan-edits">
          <p className="text-xs font-semibold text-[var(--pf-status-warning-fg)]">{t('exceptionQueue.orphansTitle')}</p>
          <ul className="mt-1 space-y-1 text-[11px] text-[var(--pf-text-secondary)]">
            {orphans.map((edit, index) => (
              <li key={`${edit.op}-${index}`} className="break-words">
                {t('exceptionQueue.orphanRow', { op: edit.op })}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export { emptyExceptionQueueFilter };