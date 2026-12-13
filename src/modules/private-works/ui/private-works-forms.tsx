'use client';

import { useActionState, useEffect, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Alert } from '@/components/ui/alert';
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

export function CreatePrivateWorkForm({
  projectId,
  returnTo,
  copy,
}: {
  projectId: string;
  returnTo: string;
  copy: {
    label: string;
    labelPlaceholder: string;
    amount: string;
    vat: string;
    vatExclusive: string;
    vatInclusive: string;
    vatZero: string;
    save: string;
    saving: string;
    closedMonth: string;
  };
}) {
  const [state, action, pending] = useActionState(createPrivateWorkAction, empty);
  return (
    <form action={action} className="grid min-w-0 gap-3 sm:grid-cols-2" onSubmit={(event) => ensureOperationKey(event.currentTarget)}>
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <OperationField pending={pending} failed={Boolean(state.error)} />
      <Field label={copy.label}>
        {(props) => <Input {...props} name="label" required placeholder={copy.labelPlaceholder} />}
      </Field>
      <Field label={copy.amount}>
        {(props) => <Input {...props} name="amount" required numeric inputMode="decimal" />}
      </Field>
      <Field label={copy.vat}>
        {(props) => (
          <select {...props} name="vatMode" defaultValue="exclusive" className="min-h-11 w-full rounded-md border border-[var(--pf-border-strong)] bg-[var(--pf-bg-surface)] px-3 text-sm">
            <option value="exclusive">{copy.vatExclusive}</option>
            <option value="inclusive">{copy.vatInclusive}</option>
            <option value="zero">{copy.vatZero}</option>
          </select>
        )}
      </Field>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" name="changeAcknowledged" value="yes" />
        {copy.closedMonth}
      </label>
      <div className="sm:col-span-2">
        <FormError state={state} />
      </div>
      <div>
        <Button type="submit" loading={pending}>
          {pending ? copy.saving : copy.save}
        </Button>
      </div>
    </form>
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
  copy,
}: {
  projectId: string;
  work: PrivateWorkCard;
  today: string;
  copy: {
    bill: string;
    received: string;
    receivedHint: string;
    amount: string;
    date: string;
    pay: string;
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
  };
}) {
  const [receiptState, receiptAction, receiptPending] = useActionState(recordPrivateReceiptAction, empty);
  const [billState, billAction, billPending] = useActionState(billPrivateWorkAction, empty);
  const [payState, payAction, payPending] = useActionState(collectPrivateWorkAction, empty);
  const [creditState, creditAction, creditPending] = useActionState(creditPrivateWorkAction, empty);
  const [adjustState, adjustAction, adjustPending] = useActionState(adjustPrivateWorkAction, empty);
  const [statusState, statusAction, statusPending] = useActionState(statusPrivateWorkAction, empty);
  const [detailState, detailAction, detailPending] = useActionState(detailsPrivateWorkAction, empty);
  const invoices = work.bills.filter((bill) => bill.kind !== 'credit_note' && bill.status === 'finalized');

  return (
    <div className="grid min-w-0 gap-4">
      {work.status !== 'cancelled' ? (
        <form action={receiptAction} className="grid min-w-0 gap-3 sm:grid-cols-2" onSubmit={(event) => ensureOperationKey(event.currentTarget)}>
          <HiddenWork projectId={projectId} workId={work.id} />
          <OperationField pending={receiptPending} failed={Boolean(receiptState.error)} />
          <p className="text-sm text-[var(--pf-text-secondary)] sm:col-span-2">{copy.receivedHint}</p>
          <Field label={copy.amount}>
            {(props) => <Input {...props} name="amount" required numeric inputMode="decimal" />}
          </Field>
          <Field label={copy.date}>
            {(props) => <Input {...props} name="paymentDate" type="date" required defaultValue={today} />}
          </Field>
          <FormError state={receiptState} />
          <Button type="submit" loading={receiptPending}>
            {receiptPending ? copy.saving : copy.received}
          </Button>
        </form>
      ) : null}

      {work.status !== 'cancelled' ? (
        <form action={billAction} className="grid min-w-0 gap-3 sm:grid-cols-2" onSubmit={(event) => ensureOperationKey(event.currentTarget)}>
          <HiddenWork projectId={projectId} workId={work.id} />
          <OperationField pending={billPending} failed={Boolean(billState.error)} />
          <Field label={copy.amount}>
            {(props) => <Input {...props} name="amount" required numeric inputMode="decimal" />}
          </Field>
          <Field label={copy.date}>
            {(props) => <Input {...props} name="issueDate" type="date" required defaultValue={today} />}
          </Field>
          <FormError state={billState} />
          <Button type="submit" loading={billPending}>
            {billPending ? copy.saving : copy.bill}
          </Button>
        </form>
      ) : null}

      {invoices.length > 0 ? (
        <form action={payAction} className="grid min-w-0 gap-3 sm:grid-cols-2" onSubmit={(event) => ensureOperationKey(event.currentTarget)}>
          <input type="hidden" name="projectId" value={projectId} />
          <OperationField pending={payPending} failed={Boolean(payState.error)} />
          <Field label={copy.billChoice}>
            {(props) => (
              <select {...props} name="billingRecordId" className="min-h-11 w-full rounded-md border border-[var(--pf-border-strong)] bg-[var(--pf-bg-surface)] px-3 text-sm">
                {invoices.map((bill) => (
                  <option key={bill.id} value={bill.id}>
                    {bill.reference || bill.issueDate}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={copy.amount}>
            {(props) => <Input {...props} name="amount" required numeric inputMode="decimal" />}
          </Field>
          <Field label={copy.date}>
            {(props) => <Input {...props} name="paymentDate" type="date" required defaultValue={today} />}
          </Field>
          <FormError state={payState} />
          <Button type="submit" loading={payPending}>
            {payPending ? copy.saving : copy.pay}
          </Button>
        </form>
      ) : null}

      {invoices.length > 0 ? (
        <form action={creditAction} className="grid min-w-0 gap-3 sm:grid-cols-2" onSubmit={(event) => ensureOperationKey(event.currentTarget)}>
          <input type="hidden" name="projectId" value={projectId} />
          <OperationField pending={creditPending} failed={Boolean(creditState.error)} />
          <Field label={copy.billChoice}>
            {(props) => (
              <select {...props} name="billingRecordId" className="min-h-11 w-full rounded-md border border-[var(--pf-border-strong)] bg-[var(--pf-bg-surface)] px-3 text-sm">
                {invoices.map((bill) => (
                  <option key={bill.id} value={bill.id}>
                    {bill.reference || bill.issueDate}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label={copy.amount}>
            {(props) => <Input {...props} name="amount" required numeric inputMode="decimal" />}
          </Field>
          <Field label={copy.date}>
            {(props) => <Input {...props} name="issueDate" type="date" required defaultValue={today} />}
          </Field>
          <FormError state={creditState} />
          <Button type="submit" variant="secondary" loading={creditPending}>
            {creditPending ? copy.saving : copy.credit}
          </Button>
        </form>
      ) : null}

      {work.status !== 'cancelled' ? (
        <form action={adjustAction} className="grid min-w-0 gap-3 sm:grid-cols-2" onSubmit={(event) => ensureOperationKey(event.currentTarget)}>
          <HiddenWork projectId={projectId} workId={work.id} />
          <OperationField pending={adjustPending} failed={Boolean(adjustState.error)} />
          <Field label={copy.amount}>
            {(props) => <Input {...props} name="amountNet" required numeric inputMode="decimal" />}
          </Field>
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
      ) : null}

      <form action={statusAction} className="grid min-w-0 gap-3">
        <HiddenWork projectId={projectId} workId={work.id} />
        <FormError state={statusState} />
        <div className="flex min-w-0 flex-wrap gap-2">
          {work.status !== 'done' && work.status !== 'cancelled' ? (
            <Button type="submit" name="status" value="done" variant="secondary" loading={statusPending}>
              {copy.done}
            </Button>
          ) : null}
          {work.status !== 'cancelled' ? (
            <Button type="submit" name="status" value="cancelled" variant="dangerGhost" loading={statusPending}>
              {copy.cancel}
            </Button>
          ) : (
            <Button type="submit" name="status" value="open" variant="secondary" loading={statusPending}>
              {copy.reopen}
            </Button>
          )}
        </div>
        {work.status !== 'cancelled' ? (
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="confirm" value="yes" className="mt-1" />
            <span>{copy.confirmCancel}</span>
          </label>
        ) : null}
      </form>

      <form action={detailAction} className="grid min-w-0 gap-3 sm:grid-cols-2">
        <HiddenWork projectId={projectId} workId={work.id} />
        <Field label={copy.phone} optionalLabel={copy.optional}>
          {(props) => <Input {...props} name="phone" defaultValue={work.phone ?? ''} />}
        </Field>
        <Field label={copy.email} optionalLabel={copy.optional}>
          {(props) => <Input {...props} name="email" type="email" defaultValue={work.email ?? ''} />}
        </Field>
        <Field label={copy.notes} optionalLabel={copy.optional} className="sm:col-span-2">
          {(props) => <Input {...props} name="notes" defaultValue={work.notes ?? ''} />}
        </Field>
        <FormError state={detailState} />
        <Button type="submit" variant="secondary" loading={detailPending}>
          {detailPending ? copy.saving : copy.save}
        </Button>
      </form>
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
        <form action={costAction} className="grid min-w-0 gap-3 sm:grid-cols-2">
          <HiddenWork projectId={projectId} workId={work.id} />
          <Field label={copy.source}>
            {(props) => (
              <select {...props} name="source" className="min-h-11 w-full rounded-md border border-[var(--pf-border-strong)] bg-[var(--pf-bg-surface)] px-3 text-sm">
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
