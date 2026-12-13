'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useActionState, useEffect, useMemo, useRef, useState, useTransition, type FormEvent, type ReactNode } from 'react';
import { MoneyInput } from '@/components/patterns/money-input';
import { MoneyText } from '@/components/patterns/money-text';
import { Button } from '@/components/ui/button';
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
import type { BillingVatMode } from '@/modules/billing/domain/tax';
import { ExpenseVatModeSelector } from '@/modules/expenses/ui/expense-vat-mode-selector';
import { computeTaxAmountBreakdown } from '@/modules/tax/domain/amounts';
import { formatMoney } from '@/shared/money/format';
import { money } from '@/shared/money/money';
import type { PrivateWorkCard } from '../domain/view';
import {
  adjustPrivateWorkAction,
  billPrivateWorkAction,
  collectPrivateWorkAction,
  createPrivateWorkAction,
  creditPrivateWorkAction,
  recordPrivateReceiptAction,
  detailsPrivateWorkAction,
  linkCostAction,
  linkLaborAction,
  statusPrivateWorkAction,
  type PrivateWorkFormState,
} from './actions';

const empty: PrivateWorkFormState = {};

const selectClass =
  'min-h-11 w-full rounded-md border border-[var(--pf-border-strong)] bg-[var(--pf-bg-surface)] px-3 text-sm';

function FormError({ state }: { state: PrivateWorkFormState }) {
  if (!state.error) return null;
  return <Alert tone="danger">{state.error}</Alert>;
}

function ensureOperationKey(form: HTMLFormElement): void {
  const field = form.elements.namedItem('operationKey');
  if (field instanceof HTMLInputElement && !field.value) field.value = crypto.randomUUID();
}

/** One key per save. It stays across a retry and changes only after that save succeeds. */
function OperationField({ pending, failed }: { pending: boolean; failed: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  const sawPending = useRef(false);
  useEffect(() => {
    if (field.current && !field.current.value) field.current.value = crypto.randomUUID();
  }, []);
  useEffect(() => {
    if (pending) {
      sawPending.current = true;
      return;
    }
    if (sawPending.current && !failed && field.current) {
      sawPending.current = false;
      field.current.value = crypto.randomUUID();
    }
  }, [pending, failed]);
  return <input ref={field} type="hidden" name="operationKey" defaultValue="" />;
}

function usePrivateSubmit(
  action: (prev: PrivateWorkFormState, formData: FormData) => Promise<PrivateWorkFormState>,
) {
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();
  function submit(event: FormEvent<HTMLFormElement>, close?: () => void) {
    event.preventDefault();
    const form = event.currentTarget;
    ensureOperationKey(form);
    const data = new FormData(form);
    startTransition(async () => {
      const result = await action(empty, data);
      setError(result.error);
      if (!result.error) close?.();
    });
  }
  return { error, pending, submit, state: { error } satisfies PrivateWorkFormState };
}

function VatAmountFields({
  currency,
  taxRatePercent,
  initialMode,
}: {
  currency: string;
  taxRatePercent: string | null;
  initialMode: BillingVatMode;
}) {
  const t = useTranslations('billing');
  const locale = useLocale();
  const [amount, setAmount] = useState('');
  const [vatMode, setVatMode] = useState<BillingVatMode>(initialMode);
  const taxPreview = useMemo(() => {
    const entered = amount.trim();
    if (!entered) return null;
    try {
      if (vatMode === 'zero') {
        const enteredAmount = money(entered, currency);
        return {
          net: formatMoney(enteredAmount, locale, { currencyDisplay: 'narrowSymbol' }),
          tax: formatMoney(money('0', currency), locale, { currencyDisplay: 'narrowSymbol' }),
          gross: formatMoney(enteredAmount, locale, { currencyDisplay: 'narrowSymbol' }),
          rateLabel: null as string | null,
        };
      }
      const amountIncludesTax = vatMode === 'inclusive';
      const resolved =
        taxRatePercent && taxRatePercent.trim() !== ''
          ? ({ method: 'percentage' as const, ratePercent: taxRatePercent })
          : null;
      if (amountIncludesTax && !resolved) return null;
      const breakdown = computeTaxAmountBreakdown({
        enteredAmount: entered,
        currency,
        amountIncludesTax,
        resolved,
      });
      return {
        net: formatMoney(breakdown.net, locale, { currencyDisplay: 'narrowSymbol' }),
        tax: formatMoney(breakdown.tax, locale, { currencyDisplay: 'narrowSymbol' }),
        gross: formatMoney(breakdown.gross, locale, { currencyDisplay: 'narrowSymbol' }),
        rateLabel: breakdown.ratePercent,
      };
    } catch {
      return null;
    }
  }, [amount, currency, vatMode, locale, taxRatePercent]);

  return (
    <>
      <Field label={t('form.amount')} required description={t('form.amountHint')}>
        {(props) => (
          <MoneyInput {...props} name="amount" required value={amount} onValueChange={setAmount} currency={currency} />
        )}
      </Field>
      <Field label={t('form.amountTaxMode')} description={t('form.amountTaxModeHint')}>
        {(props) => (
          <ExpenseVatModeSelector
            value={vatMode}
            onChange={setVatMode}
            controlId={props.id}
            describedBy={props['aria-describedby']}
            labels={{
              group: t('form.amountTaxMode'),
              inclusive: t('form.amountIncludingTax'),
              exclusive: t('form.amountExcludingTax'),
              zero: t('form.amountZeroTax'),
            }}
          />
        )}
      </Field>
      {taxPreview ? (
        <dl
          className="grid gap-2 rounded-md border border-[var(--pf-border-default)] bg-[var(--pf-bg-muted)] px-3 py-2 text-sm sm:grid-cols-3"
          aria-live="polite"
        >
          {taxPreview.rateLabel ? (
            <p className="text-xs text-[var(--pf-text-muted)] sm:col-span-3">
              {t('form.taxRateLabel', { rate: taxPreview.rateLabel })}
            </p>
          ) : null}
          <div>
            <dt className="text-xs text-[var(--pf-text-muted)]">{t('form.previewNet')}</dt>
            <dd className="pf-ltr-island font-medium tabular-nums" dir="ltr">
              {taxPreview.net}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--pf-text-muted)]">{t('form.previewTax')}</dt>
            <dd className="pf-ltr-island font-medium tabular-nums" dir="ltr">
              {taxPreview.tax}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--pf-text-muted)]">{t('form.previewGross')}</dt>
            <dd className="pf-ltr-island font-medium tabular-nums" dir="ltr">
              {taxPreview.gross}
            </dd>
          </div>
        </dl>
      ) : null}
    </>
  );
}

function PlainAmount({ label, name, currency }: { label: string; name: string; currency: string }) {
  const [amount, setAmount] = useState('');
  return (
    <Field label={label}>
      {(props) => (
        <MoneyInput {...props} name={name} required value={amount} onValueChange={setAmount} currency={currency} />
      )}
    </Field>
  );
}

function Fold({ title, fold, children }: { title: string; fold: string; children: ReactNode }) {
  return (
    <details data-pf-private-fold={fold} className="min-w-0 rounded-md border border-[var(--pf-border)] bg-[var(--pf-bg-surface)] px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">{title}</summary>
      <div className="mt-3 grid min-w-0 gap-3">{children}</div>
    </details>
  );
}

function FormDialog({
  title,
  trigger,
  open,
  onOpenChange,
  children,
  variant = 'primary',
}: {
  title: string;
  trigger: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  variant?: 'primary' | 'secondary';
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger asChild>
        <Button type="button" variant={variant} className="w-full">
          {trigger}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <DialogBody>{children}</DialogBody>
      </DialogContent>
    </Dialog>
  );
}

export function CreatePrivateWorkForm({
  projectId,
  returnTo,
  currency,
  taxRatePercent,
  copy,
}: {
  projectId: string;
  returnTo: string;
  currency: string;
  taxRatePercent: string | null;
  copy: {
    newWork: string;
    label: string;
    labelPlaceholder: string;
    save: string;
    saving: string;
    closedMonth: string;
  };
}) {
  const [state, action, pending] = useActionState(createPrivateWorkAction, empty);
  const [open, setOpen] = useState(false);
  return (
    <FormDialog title={copy.newWork} trigger={copy.newWork} open={open} onOpenChange={setOpen} variant="secondary">
      <form action={action} className="grid min-w-0 gap-3" onSubmit={(event) => ensureOperationKey(event.currentTarget)}>
        <input type="hidden" name="projectId" value={projectId} />
        <input type="hidden" name="returnTo" value={returnTo} />
        <OperationField pending={pending} failed={Boolean(state.error)} />
        <Field label={copy.label}>
          {(props) => <Input {...props} name="label" required placeholder={copy.labelPlaceholder} />}
        </Field>
        <VatAmountFields currency={currency} taxRatePercent={taxRatePercent} initialMode="exclusive" />
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="changeAcknowledged" value="yes" />
          {copy.closedMonth}
        </label>
        <FormError state={state} />
        <Button type="submit" loading={pending}>
          {pending ? copy.saving : copy.save}
        </Button>
      </form>
    </FormDialog>
  );
}

function HiddenWork({ projectId, workId }: { projectId: string; workId: string }) {
  return (
    <>
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="workId" value={workId} />
    </>
  );
}

export function PrivateWorkMoneyForms({
  projectId,
  work,
  today,
  taxRatePercent,
  links,
  documents,
  copy,
}: {
  projectId: string;
  work: PrivateWorkCard;
  today: string;
  taxRatePercent: string | null;
  links?: ReactNode;
  documents?: ReactNode;
  copy: {
    newBill: string;
    recordPayment: string;
    paymentHint: string;
    paymentNeedsBill: string;
    vatSaved: string;
    received: string;
    receivedHint: string;
    amount: string;
    date: string;
    billChoice: string;
    credit: string;
    adjust: string;
    reason: string;
    closedMonth: string;
    save: string;
    saving: string;
    done: string;
    cancel: string;
    reopen: string;
    confirmCancel: string;
    phone: string;
    email: string;
    notes: string;
    optional: string;
    moreActions: string;
    history: string;
    editDetails: string;
    noHistory: string;
    billed: string;
    balance: string;
    links: string;
    documents: string;
  };
}) {
  const [receiptState, receiptAction, receiptPending] = useActionState(recordPrivateReceiptAction, empty);
  const bill = usePrivateSubmit(billPrivateWorkAction);
  const pay = usePrivateSubmit(collectPrivateWorkAction);
  const [creditState, creditAction, creditPending] = useActionState(creditPrivateWorkAction, empty);
  const [adjustState, adjustAction, adjustPending] = useActionState(adjustPrivateWorkAction, empty);
  const [statusState, statusAction, statusPending] = useActionState(statusPrivateWorkAction, empty);
  const [detailState, detailAction, detailPending] = useActionState(detailsPrivateWorkAction, empty);
  const [billOpen, setBillOpen] = useState(false);
  const [payOpen, setPayOpen] = useState(false);
  const invoices = work.bills.filter((bill) => bill.kind !== 'credit_note' && bill.status === 'finalized');
  const active = work.status !== 'cancelled';

  return (
    <div className="grid min-w-0 gap-3">
      {active ? (
        <div className="grid min-w-0 gap-2 sm:grid-cols-2">
          <FormDialog title={copy.newBill} trigger={copy.newBill} open={billOpen} onOpenChange={setBillOpen}>
            <form className="grid min-w-0 gap-3" onSubmit={(event) => bill.submit(event, () => setBillOpen(false))}>
              <HiddenWork projectId={projectId} workId={work.id} />
              <OperationField pending={bill.pending} failed={Boolean(bill.error)} />
              <p className="text-sm text-[var(--pf-text-secondary)]">{copy.vatSaved}</p>
              <VatAmountFields currency={work.currency} taxRatePercent={taxRatePercent} initialMode={work.vatMode} />
              <Field label={copy.date}>
                {(props) => <Input {...props} name="issueDate" type="date" required defaultValue={today} />}
              </Field>
              <FormError state={bill.state} />
              <Button type="submit" loading={bill.pending}>
                {bill.pending ? copy.saving : copy.newBill}
              </Button>
            </form>
          </FormDialog>
          <FormDialog
            title={copy.recordPayment}
            trigger={copy.recordPayment}
            open={payOpen}
            onOpenChange={setPayOpen}
            variant="secondary"
          >
            {invoices.length > 0 ? (
              <form className="grid min-w-0 gap-3" onSubmit={(event) => pay.submit(event, () => setPayOpen(false))}>
                <input type="hidden" name="projectId" value={projectId} />
                <OperationField pending={pay.pending} failed={Boolean(pay.error)} />
                <p className="text-sm text-[var(--pf-text-secondary)]">{copy.paymentHint}</p>
                <Field label={copy.billChoice}>
                  {(props) => (
                    <select {...props} name="billingRecordId" className={selectClass}>
                      {invoices.map((bill) => (
                        <option key={bill.id} value={bill.id}>
                          {bill.reference || bill.issueDate}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <PlainAmount label={copy.amount} name="amount" currency={work.currency} />
                <Field label={copy.date}>
                  {(props) => <Input {...props} name="paymentDate" type="date" required defaultValue={today} />}
                </Field>
                <FormError state={pay.state} />
                <Button type="submit" loading={pay.pending}>
                  {pay.pending ? copy.saving : copy.recordPayment}
                </Button>
              </form>
            ) : (
              <p className="text-sm text-[var(--pf-text-secondary)]">{copy.paymentNeedsBill}</p>
            )}
          </FormDialog>
        </div>
      ) : null}

      <details className="min-w-0" data-pf-private-fold="more">
        <summary className="cursor-pointer text-sm text-[var(--pf-text-secondary)]">{copy.moreActions}</summary>
        <div className="mt-2 grid min-w-0 gap-2">
          <Fold title={copy.history} fold="history">
            {work.bills.length === 0 ? <p className="text-sm text-[var(--pf-text-secondary)]">{copy.noHistory}</p> : null}
            {work.bills.map((bill) => (
              <div key={bill.id} className="grid min-w-0 gap-1 text-sm">
                <span className="break-words">{bill.reference || bill.issueDate}</span>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[var(--pf-text-secondary)]">{copy.billed}</span>
                  <MoneyText value={bill.net} />
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-[var(--pf-text-secondary)]">{copy.balance}</span>
                  <MoneyText value={bill.open} />
                </div>
              </div>
            ))}
            {invoices.length > 0 ? (
              <form action={creditAction} className="grid min-w-0 gap-3" onSubmit={(event) => ensureOperationKey(event.currentTarget)}>
                <input type="hidden" name="projectId" value={projectId} />
                <OperationField pending={creditPending} failed={Boolean(creditState.error)} />
                <Field label={copy.billChoice}>
                  {(props) => (
                    <select {...props} name="billingRecordId" className={selectClass}>
                      {invoices.map((bill) => (
                        <option key={bill.id} value={bill.id}>
                          {bill.reference || bill.issueDate}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                <PlainAmount label={copy.amount} name="amount" currency={work.currency} />
                <Field label={copy.date}>
                  {(props) => <Input {...props} name="issueDate" type="date" required defaultValue={today} />}
                </Field>
                <FormError state={creditState} />
                <Button type="submit" variant="secondary" loading={creditPending}>
                  {creditPending ? copy.saving : copy.credit}
                </Button>
              </form>
            ) : null}
          </Fold>

          {active ? (
            <Fold title={copy.received} fold="received">
              <form action={receiptAction} className="grid min-w-0 gap-3" onSubmit={(event) => ensureOperationKey(event.currentTarget)}>
                <HiddenWork projectId={projectId} workId={work.id} />
                <OperationField pending={receiptPending} failed={Boolean(receiptState.error)} />
                <p className="text-sm text-[var(--pf-text-secondary)]">{copy.receivedHint}</p>
                <VatAmountFields currency={work.currency} taxRatePercent={taxRatePercent} initialMode={work.vatMode} />
                <Field label={copy.date}>
                  {(props) => <Input {...props} name="paymentDate" type="date" required defaultValue={today} />}
                </Field>
                <FormError state={receiptState} />
                <Button type="submit" variant="secondary" loading={receiptPending}>
                  {receiptPending ? copy.saving : copy.received}
                </Button>
              </form>
            </Fold>
          ) : null}

          <Fold title={copy.editDetails} fold="details">
            <form action={detailAction} className="grid min-w-0 gap-3">
              <HiddenWork projectId={projectId} workId={work.id} />
              <Field label={copy.phone} optionalLabel={copy.optional}>
                {(props) => <Input {...props} name="phone" defaultValue={work.phone ?? ''} />}
              </Field>
              <Field label={copy.email} optionalLabel={copy.optional}>
                {(props) => <Input {...props} name="email" type="email" defaultValue={work.email ?? ''} />}
              </Field>
              <Field label={copy.notes} optionalLabel={copy.optional}>
                {(props) => <Input {...props} name="notes" defaultValue={work.notes ?? ''} />}
              </Field>
              <FormError state={detailState} />
              <Button type="submit" variant="secondary" loading={detailPending}>
                {detailPending ? copy.saving : copy.save}
              </Button>
            </form>
          </Fold>

          {active ? (
            <Fold title={copy.adjust} fold="adjust">
              <form action={adjustAction} className="grid min-w-0 gap-3" onSubmit={(event) => ensureOperationKey(event.currentTarget)}>
                <HiddenWork projectId={projectId} workId={work.id} />
                <OperationField pending={adjustPending} failed={Boolean(adjustState.error)} />
                <PlainAmount label={copy.amount} name="amountNet" currency={work.currency} />
                <Field label={copy.date}>
                  {(props) => <Input {...props} name="effectiveDate" type="date" required defaultValue={today} />}
                </Field>
                <Field label={copy.reason}>
                  {(props) => <Input {...props} name="reason" />}
                </Field>
                <label className="flex min-h-11 items-center gap-2 text-sm">
                  <input type="checkbox" name="changeAcknowledged" value="yes" />
                  {copy.closedMonth}
                </label>
                <FormError state={adjustState} />
                <Button type="submit" variant="secondary" loading={adjustPending}>
                  {adjustPending ? copy.saving : copy.adjust}
                </Button>
              </form>
            </Fold>
          ) : null}

          {links ? <Fold title={copy.links} fold="links">{links}</Fold> : null}
          {documents ? <Fold title={copy.documents} fold="documents">{documents}</Fold> : null}

          {active && work.status !== 'done' ? (
            <Fold title={copy.done} fold="done">
              <form action={statusAction} className="grid min-w-0 gap-3">
                <HiddenWork projectId={projectId} workId={work.id} />
                <FormError state={statusState} />
                <Button type="submit" name="status" value="done" variant="secondary" loading={statusPending}>
                  {copy.done}
                </Button>
              </form>
            </Fold>
          ) : null}

          {active ? (
            <Fold title={copy.cancel} fold="cancel">
              <form action={statusAction} className="grid min-w-0 gap-3">
                <HiddenWork projectId={projectId} workId={work.id} />
                <FormError state={statusState} />
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" name="confirm" value="yes" className="mt-1" />
                  <span>{copy.confirmCancel}</span>
                </label>
                <Button type="submit" name="status" value="cancelled" variant="dangerGhost" loading={statusPending}>
                  {copy.cancel}
                </Button>
              </form>
            </Fold>
          ) : (
            <Fold title={copy.reopen} fold="reopen">
              <form action={statusAction} className="grid min-w-0 gap-3">
                <HiddenWork projectId={projectId} workId={work.id} />
                <FormError state={statusState} />
                <Button type="submit" name="status" value="open" variant="secondary" loading={statusPending}>
                  {copy.reopen}
                </Button>
              </form>
            </Fold>
          )}
        </div>
      </details>
    </div>
  );
}

export function PrivateWorkLinkForms({
  projectId,
  work,
  copy,
}: {
  projectId: string;
  work: PrivateWorkCard;
  copy: {
    hours: string;
    linkHours: string;
    linkCost: string;
    amount: string;
    source: string;
    save: string;
    saving: string;
    noCost: string;
  };
}) {
  const [laborState, laborAction, laborPending] = useActionState(linkLaborAction, empty);
  const [costState, costAction, costPending] = useActionState(linkCostAction, empty);
  return (
    <div className="grid min-w-0 gap-4">
      {work.laborCandidates.length > 0 ? (
        <form action={laborAction} className="grid min-w-0 gap-2">
          <HiddenWork projectId={projectId} workId={work.id} />
          {work.laborCandidates.map((candidate) => (
            <label key={candidate.timeEntryId} className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)_7rem] items-center gap-2 text-sm">
              <input type="checkbox" name="timeEntryId" value={candidate.timeEntryId} />
              <span className="min-w-0 break-words">
                {candidate.employeeName} · {candidate.workDate}
                {candidate.costAvailable ? '' : ` · ${copy.noCost}`}
              </span>
              <Input
                name={`hours_${candidate.timeEntryId}`}
                numeric
                inputMode="decimal"
                defaultValue={candidate.remainingHours}
                aria-label={copy.hours}
              />
            </label>
          ))}
          <FormError state={laborState} />
          <Button type="submit" variant="secondary" loading={laborPending}>
            {laborPending ? copy.saving : copy.linkHours}
          </Button>
        </form>
      ) : null}
      {work.costCandidates.length > 0 ? (
        <form action={costAction} className="grid min-w-0 gap-3">
          <HiddenWork projectId={projectId} workId={work.id} />
          <Field label={copy.source}>
            {(props) => (
              <select {...props} name="source" className={selectClass}>
                {work.costCandidates.map((candidate) => (
                  <option key={`${candidate.sourceKind}:${candidate.sourceId}`} value={`${candidate.sourceKind}:${candidate.sourceId}`}>
                    {candidate.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={copy.amount}>
            {(props) => <Input {...props} name="amountNet" required numeric inputMode="decimal" />}
          </Field>
          <FormError state={costState} />
          <Button type="submit" variant="secondary" loading={costPending}>
            {costPending ? copy.saving : copy.linkCost}
          </Button>
        </form>
      ) : null}
    </div>
  );
}
