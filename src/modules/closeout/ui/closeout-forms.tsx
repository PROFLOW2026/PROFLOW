'use client';

import { useActionState } from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { MainAppFormGrid, mainAppFieldSpan } from '@/components/patterns/main-app';
import { Textarea } from '@/components/ui/textarea';
import {
  closeProjectAction,
  correctCloseoutDatesAction,
  financialCloseAction,
  markCloseoutReadyAction,
  recordHandoverAction,
  reopenProjectAction,
  startCloseoutAction,
  type CloseoutFormState,
} from '@/app/[locale]/(app)/projects/closeout-actions';

function FormError({ state }: { state: CloseoutFormState }) {
  if (!state.error) return null;
  return <Alert tone="danger">{state.error}</Alert>;
}

export function CloseoutActions({
  projectId,
  lifecycle,
  canUpdate,
  canClose,
  hasHardBlockers,
  defaultExecutionEndDate,
  executionCompletedOn,
  handedOverOn,
  financiallyClosed,
  projectCompleted,
}: {
  readonly projectId: string;
  readonly lifecycle: 'open' | 'ready' | 'closed' | 'reopened' | 'none';
  readonly canUpdate: boolean;
  readonly canClose: boolean;
  readonly hasHardBlockers: boolean;
  readonly defaultExecutionEndDate: string;
  readonly executionCompletedOn: string | null;
  readonly handedOverOn: string | null;
  readonly financiallyClosed: boolean;
  readonly projectCompleted: boolean;
}) {
  const t = useTranslations('closeout');
  const [startState, startAction, startPending] = useActionState(startCloseoutAction, {});
  const [readyState, readyAction, readyPending] = useActionState(markCloseoutReadyAction, {});
  const [closeState, closeAction, closePending] = useActionState(closeProjectAction, {});
  const [reopenState, reopenAction, reopenPending] = useActionState(reopenProjectAction, {});
  const [handoverState, handoverAction, handoverPending] = useActionState(recordHandoverAction, {});
  const [financialState, financialAction, financialPending] = useActionState(financialCloseAction, {});
  const [correctState, correctAction, correctPending] = useActionState(correctCloseoutDatesAction, {});

  if (!canUpdate && !canClose) return null;

  const closed = lifecycle === 'closed';
  const started = lifecycle !== 'none';

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {canUpdate && !started ? (
        <form action={startAction} className="flex min-w-0 flex-col gap-2">
          <input type="hidden" name="projectId" value={projectId} />
          <FormError state={startState} />
          <Button type="submit" disabled={startPending}>
            {t('actions.start')}
          </Button>
        </form>
      ) : null}

      {canUpdate && started && !closed ? (
        <>
          {lifecycle !== 'ready' ? (
            <form action={readyAction} className="flex min-w-0 flex-col gap-2">
              <input type="hidden" name="projectId" value={projectId} />
              <FormError state={readyState} />
              <Button type="submit" variant="secondary" disabled={readyPending || hasHardBlockers}>
                {t('actions.markReady')}
              </Button>
            </form>
          ) : null}
        </>
      ) : null}

      {canClose && started && !closed ? (
        <form action={closeAction} className="flex w-full min-w-0 max-w-xl flex-col gap-3">
          <input type="hidden" name="projectId" value={projectId} />
          <FormError state={closeState} />
          {hasHardBlockers ? <Alert tone="warning">{t('actions.blocked')}</Alert> : null}
          <MainAppFormGrid dense>
            <Field label={t('lifecycleForm.executionEndDate')} required className={mainAppFieldSpan.full}>
              {(control) => (
                <Input
                  {...control}
                  name="executionEndDate"
                  type="date"
                  required
                  defaultValue={defaultExecutionEndDate}
                />
              )}
            </Field>
            <Field label={t('lifecycleForm.handoverDate')} className={mainAppFieldSpan.full}>
              {(control) => <Input {...control} name="handoverDate" type="date" />}
            </Field>
            <Field label={t('lifecycleForm.notes')} className={mainAppFieldSpan.full}>
              {(control) => <Textarea {...control} name="notes" rows={2} />}
            </Field>
            <Field label={t('actions.reason')} required className={mainAppFieldSpan.full}>
              {(control) => <Textarea {...control} name="reason" required rows={3} />}
            </Field>
          </MainAppFormGrid>
          <Button type="submit" disabled={closePending || hasHardBlockers}>
            {t('actions.completeExecution')}
          </Button>
          <p className="text-xs text-[var(--pf-text-muted)]">{t('actions.completeExecutionConfirm')}</p>
        </form>
      ) : null}

      {canClose && closed ? (
        <>
          <form action={reopenAction} className="flex w-full min-w-0 max-w-xl flex-col gap-3">
            <input type="hidden" name="projectId" value={projectId} />
            <FormError state={reopenState} />
            <MainAppFormGrid dense>
              <Field label={t('lifecycleForm.reopenDate')} required className={mainAppFieldSpan.full}>
                {(control) => (
                  <Input
                    {...control}
                    name="reopenDate"
                    type="date"
                    required
                    defaultValue={defaultExecutionEndDate}
                  />
                )}
              </Field>
              <Field label={t('actions.reason')} required className={mainAppFieldSpan.full}>
                {(control) => <Textarea {...control} name="reason" required rows={3} />}
              </Field>
            </MainAppFormGrid>
            <Button type="submit" variant="secondary" disabled={reopenPending}>
              {t('actions.reopen')}
            </Button>
            <p className="text-xs text-[var(--pf-text-muted)]">{t('actions.reopenConfirm')}</p>
          </form>

          {projectCompleted && !handedOverOn ? (
            <form action={handoverAction} className="flex w-full min-w-0 max-w-xl flex-col gap-3">
              <input type="hidden" name="projectId" value={projectId} />
              <FormError state={handoverState} />
              <MainAppFormGrid dense>
                <Field label={t('lifecycleForm.handoverDate')} required className={mainAppFieldSpan.full}>
                  {(control) => (
                    <Input
                      {...control}
                      name="handoverDate"
                      type="date"
                      required
                      defaultValue={executionCompletedOn ?? defaultExecutionEndDate}
                    />
                  )}
                </Field>
              </MainAppFormGrid>
              <Button type="submit" variant="secondary" disabled={handoverPending}>
                {t('actions.recordHandover')}
              </Button>
            </form>
          ) : null}

          {!financiallyClosed ? (
            <form action={financialAction} className="flex w-full min-w-0 max-w-xl flex-col gap-3">
              <input type="hidden" name="projectId" value={projectId} />
              <FormError state={financialState} />
              <Alert tone="info">{t('lifecycleForm.financialCloseHint')}</Alert>
              <MainAppFormGrid dense>
                <Field label={t('lifecycleForm.financialCloseDate')} required className={mainAppFieldSpan.full}>
                  {(control) => (
                    <Input
                      {...control}
                      name="closedOn"
                      type="date"
                      required
                      defaultValue={defaultExecutionEndDate}
                    />
                  )}
                </Field>
                <Field label={t('lifecycleForm.notes')} className={mainAppFieldSpan.full}>
                  {(control) => <Textarea {...control} name="notes" rows={2} />}
                </Field>
              </MainAppFormGrid>
              <Button type="submit" disabled={financialPending}>
                {t('actions.financialClose')}
              </Button>
            </form>
          ) : null}

          <form action={correctAction} className="flex w-full min-w-0 max-w-xl flex-col gap-3">
            <input type="hidden" name="projectId" value={projectId} />
            <FormError state={correctState} />
            <p className="text-sm font-medium">{t('lifecycleForm.correctDatesTitle')}</p>
            <MainAppFormGrid dense>
              <Field label={t('lifecycleForm.executionEndDate')} className={mainAppFieldSpan.full}>
                {(control) => (
                  <Input
                    {...control}
                    name="executionEndDate"
                    type="date"
                    defaultValue={executionCompletedOn ?? undefined}
                  />
                )}
              </Field>
              <Field label={t('lifecycleForm.handoverDate')} className={mainAppFieldSpan.full}>
                {(control) => (
                  <Input {...control} name="handoverDate" type="date" defaultValue={handedOverOn ?? undefined} />
                )}
              </Field>
              <Field label={t('lifecycleForm.notes')} className={mainAppFieldSpan.full}>
                {(control) => <Textarea {...control} name="notes" rows={2} />}
              </Field>
            </MainAppFormGrid>
            <Button type="submit" variant="secondary" disabled={correctPending}>
              {t('actions.saveDates')}
            </Button>
          </form>
        </>
      ) : null}
    </div>
  );
}