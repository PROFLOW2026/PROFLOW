'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { BUSINESS_PROFITABILITY_ALLOCATION_MODES } from '../domain/business-profitability-allocation-mode';
import type { BusinessProfitabilityAllocationMode } from '../domain/business-profitability-allocation-mode';
import { saveBusinessProfitabilityAllocationModeAction } from '../application/save-business-profitability-allocation-mode-action';
import { useDelayedPending } from '@/components/ui/use-delayed-pending';

export function BusinessProfitabilityAllocationToggle({
  activeMode,
  disabled,
}: {
  readonly activeMode: BusinessProfitabilityAllocationMode;
  readonly disabled?: boolean;
}) {
  const t = useTranslations('financial.businessProfitability.allocationMode');
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const showPending = useDelayedPending(pending);

  return (
    <div className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3">
      <span className="text-sm font-medium text-[var(--pf-text-muted)]">{t('label')}</span>
      <Select
        value={activeMode}
        disabled={disabled || pending}
        onValueChange={(value) => {
          startTransition(async () => {
            await saveBusinessProfitabilityAllocationModeAction(value);
            router.refresh();
          });
        }}
      >
        <SelectTrigger className="min-h-11 w-full min-w-0 sm:w-[min(100%,20rem)]" aria-busy={pending}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {BUSINESS_PROFITABILITY_ALLOCATION_MODES.map((mode) => (
            <SelectItem key={mode} value={mode}>
              {t(`modes.${mode}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {showPending ? (
        <span className="text-xs text-[var(--pf-text-muted)]">{t('loading')}</span>
      ) : null}
    </div>
  );
}