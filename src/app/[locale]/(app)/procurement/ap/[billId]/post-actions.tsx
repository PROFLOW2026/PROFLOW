'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { postApBillAction, type ApFormState } from '../actions';

/** Promote a draft vendor bill to open (Actual recognition) after approvals. */
export function PostApBillPanel({
  billId,
  canManage,
  billStatus,
}: {
  billId: string;
  canManage: boolean;
  billStatus: string;
}) {
  const t = useTranslations('ap.post');
  const tCreate = useTranslations('ap.create');
  const [state, action, pending] = useActionState<ApFormState, FormData>(postApBillAction, {});

  if (!canManage || billStatus !== 'draft') return null;

  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-lg border border-[var(--pf-border-default)] p-4">
      <h2 className="text-sm font-semibold">{t('title')}</h2>
      <p className="text-xs text-[var(--pf-text-muted)]">{t('note')}</p>
      <form action={action} className="flex flex-col gap-3">
        <input type="hidden" name="apBillId" value={billId} />
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="confirmDistinctCosts" value="true" className="mt-1" />
          <span>{t('confirmDistinct')}</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="acknowledgeDuplicateVendorReference" value="true" className="mt-1" />
          <span>{tCreate('duplicateReferenceAck')}</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="changeAcknowledged" value="true" className="mt-1" />
          <span>{t('confirmClosedMonth')}</span>
        </label>
        <p className="text-xs text-[var(--pf-text-secondary)]">{t('inventoryStockHint')}</p>
        <Button type="submit" loading={pending} size="lg" block className="sm:w-auto">
          {t('action')}
        </Button>
      </form>
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}
      {state.success ? <Alert tone="success">{t('success')}</Alert> : null}
    </section>
  );
}
