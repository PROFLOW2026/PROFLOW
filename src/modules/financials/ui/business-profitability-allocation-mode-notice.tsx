import { getTranslations } from 'next-intl/server';
import type { BusinessProfitabilityAllocationMode } from '../domain/business-profitability-allocation-mode';
export async function BusinessProfitabilityAllocationModeNotice({
  mode,
}: {
  readonly mode: BusinessProfitabilityAllocationMode;
}) {
  const t = await getTranslations('financial.businessProfitability.allocationMode');
  return (
    <p className="text-xs text-[var(--pf-text-muted)]">
      {t('activeOnScreen', { mode: t(`modes.${mode}`) })}
    </p>
  );
}