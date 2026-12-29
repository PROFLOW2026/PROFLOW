import { getTranslations } from 'next-intl/server';
import type { BusinessProfitabilityAllocationMode } from '../domain/business-profitability-allocation-mode';
export async function BusinessProfitabilityAllocationModeNotice({
  mode,
  retiredStoredMode = false,
}: {
  readonly mode: BusinessProfitabilityAllocationMode;
  readonly retiredStoredMode?: boolean;
}) {
  const t = await getTranslations('financial.businessProfitability.allocationMode');
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className="text-xs text-[var(--pf-text-muted)]">
        {t('activeOnScreen', { mode: t(`modes.${mode}`) })}
      </p>
      {retiredStoredMode ? (
        <p className="text-xs text-[var(--pf-text-secondary)]">{t('retiredContractCcv')}</p>
      ) : null}
    </div>
  );
}
