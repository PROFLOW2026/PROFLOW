'use client';

import { useActionState, useState } from 'react';
import { useTranslations } from 'next-intl';
import { MainAppFormGrid, mainAppFieldSpan } from '@/components/patterns/main-app';
import { MoneyInput } from '@/components/patterns/money-input';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { createAdjustmentAction, type BillingFormState } from './actions';
import { employeeCreateAdjustmentAction } from '@/app/[locale]/employee/(shell)/billing/actions';
import type { OrgListSurface } from '@/modules/employee-app/application/org-list-permissions';

function resolveBillingMessage(
  key: string,
  tBilling: ReturnType<typeof useTranslations<'billing'>>,
  tErrors: ReturnType<typeof useTranslations<'errors'>>,
): string {
  if (key.startsWith('billing.')) {
    return tBilling(key.slice('billing.'.length));
  }
  if (key.startsWith('errors.')) {
    return tErrors(key.slice('errors.'.length));
  }
  return key;
}

export function IssueCreditNoteForm({
  billingRecordId,
  currency,
  defaultIssueDate,
  surface = 'owner',
}: {
  readonly billingRecordId: string;
  readonly currency: string;
  readonly defaultIssueDate: string;
  readonly surface?: OrgListSurface;
}) {
  const t = useTranslations('billing');
  const tCommon = useTranslations('common');
  const tErrors = useTranslations('errors');
  const [amount, setAmount] = useState('');
  const createAction =
    surface === 'employee' ? employeeCreateAdjustmentAction : createAdjustmentAction;
  const [state, formAction, pending] = useActionState<BillingFormState, FormData>(
    createAction.bind(null, billingRecordId),
    {},
  );

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="text-start">{t('creditNote.title')}</CardTitle>
      </CardHeader>
      <CardContent className="text-start">
        <form action={formAction} className="flex w-full min-w-0 flex-col gap-4">
          <p className="text-sm text-[var(--pf-text-secondary)]">{t('creditNote.description')}</p>
          <p className="text-sm text-[var(--pf-text-secondary)]">{t('creditNote.listHint')}</p>
          {state.error ? (
            <p className="text-sm text-[var(--pf-status-danger-fg)]">
              {resolveBillingMessage(state.error, t, tErrors)}
            </p>
          ) : null}
          <MainAppFormGrid dense>
            <Field label={t('creditNote.amount')} required className={mainAppFieldSpan.lg}>
              {(control) => (
                <>
                  <MoneyInput
                    {...control}
                    value={amount}
                    onValueChange={setAmount}
                    currency={currency}
                  />
                  <input type="hidden" name="amount" value={amount} />
                </>
              )}
            </Field>
            <Field label={t('creditNote.issueDate')} required className={mainAppFieldSpan.md}>
              {(control) => (
                <Input
                  {...control}
                  type="date"
                  name="issueDate"
                  required
                  defaultValue={defaultIssueDate}
                />
              )}
            </Field>
            <Field label={t('creditNote.notes')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.full}>
              {(control) => <Textarea {...control} name="notes" rows={2} />}
            </Field>
          </MainAppFormGrid>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" name="changeAcknowledged" value="true" />
            <span>{t('creditNote.confirmClosedMonth')}</span>
          </label>
          <div>
            <Button type="submit" disabled={pending || amount.trim().length === 0}>
              {t('creditNote.submit')}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
