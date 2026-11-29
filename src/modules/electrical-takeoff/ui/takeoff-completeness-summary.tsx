'use client';

import { useTranslations } from 'next-intl';
import type { CompletenessSnapshotDto } from '../domain/contracts';
import { canProduceFinalBoq } from '../domain/produce-fail-closed';

const LAYER_KEYS = [
  'technical',
  'identification',
  'classification',
  'quantities',
  'autoConfirmEligible',
  'finalProduce',
] as const;

type LayerKey = (typeof LAYER_KEYS)[number];

function layerClass(status: string | undefined): string {
  if (status === 'green') return 'text-[var(--pf-status-success-fg)]';
  if (status === 'blocked') return 'text-[var(--pf-status-danger-fg)]';
  return 'text-[var(--pf-status-warning-fg)]';
}

export function TakeoffCompletenessSummary({
  completeness,
  exceptionCount,
  fullCheckMode,
  onToggleFullCheck,
  readOnly,
}: {
  completeness: CompletenessSnapshotDto | undefined;
  exceptionCount: number;
  fullCheckMode: boolean;
  onToggleFullCheck: (next: boolean) => void;
  readOnly?: boolean;
}) {
  const t = useTranslations('takeoff');
  if (!completeness) return null;

  const produceAllowed = canProduceFinalBoq(completeness);
  const layerSixBlocked = exceptionCount > 0 || completeness.finalProduce !== 'green';

  return (
    <section
      className="min-w-0 max-w-full rounded-lg border border-[var(--pf-border-default)] bg-[var(--pf-bg-muted)] p-2 text-xs"
      data-testid="takeoff-completeness-summary"
    >
      <p className="mb-1 font-semibold text-[var(--pf-text-primary)]">{t('completeness.title')}</p>
      <ul className="grid min-w-0 grid-cols-2 gap-x-2 gap-y-1 sm:grid-cols-3">
        {LAYER_KEYS.map((key) => {
          const status = completeness[key as LayerKey];
          const muted = key === 'finalProduce' && layerSixBlocked;
          return (
            <li key={key} className={`min-w-0 truncate ${muted ? 'opacity-90' : ''}`}>
              <span className="text-[var(--pf-text-muted)]">{t(`completeness.layer.${key}`)}: </span>
              <span className={layerClass(status)}>{t(`completeness.status.${status}`)}</span>
            </li>
          );
        })}
        <li className="min-w-0 sm:col-span-3">
          <span className="text-[var(--pf-text-muted)]">{t('completeness.conversionIntegrity')}: </span>
          <span className={layerClass(completeness.conversionIntegrity === 'ok' ? 'green' : 'unknown')}>
            {t(`completeness.conversion.${completeness.conversionIntegrity}`)}
          </span>
        </li>
      </ul>
      <p className="mt-2 text-[var(--pf-text-secondary)]">
        {t('completeness.exceptionCount', { count: exceptionCount })}
        {completeness.autoConfirmEligible === 'green'
          ? ` · ${t('completeness.autoConfirmEligible')}`
          : ` · ${t('completeness.autoConfirmBlocked')}`}
      </p>
      {produceAllowed ? (
        <p className="mt-1 text-[var(--pf-status-success-fg)]" data-testid="takeoff-produce-allowed">
          {t('completeness.produceAllowed')}
        </p>
      ) : (
        <p className="mt-1 text-[var(--pf-status-warning-fg)]" data-testid="takeoff-produce-blocked">
          {t('completeness.produceBlocked')}
          {exceptionCount > 0 ? ` · ${t('completeness.produceBlockedExceptions')}` : ''}
          {completeness.conversionIntegrity !== 'ok' ? ` · ${t('completeness.produceBlockedConversion')}` : ''}
        </p>
      )}
      <label className="mt-2 flex min-h-11 items-center gap-2 text-[var(--pf-text-primary)]">
        <input
          type="checkbox"
          className="size-4 shrink-0"
          checked={fullCheckMode}
          disabled={readOnly}
          data-testid="takeoff-full-check-mode"
          onChange={(e) => onToggleFullCheck(e.target.checked)}
        />
        <span title={t('completeness.fullCheckHint')}>{t('completeness.fullCheckLabel')}</span>
      </label>
    </section>
  );
}