'use client';

import { useTranslations } from 'next-intl';
import { useActionState, useEffect, useState } from 'react';
import { MainAppFormGrid, mainAppFieldSpan } from '@/components/patterns/main-app';
import { resolveOwnerManagerCreateCompensationDefaults } from '@/modules/workforce/domain/owner-manager-employer-cost';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ContextualInfo } from '@/components/ui/contextual-info';
import { Field } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { MoneyInput } from '@/components/patterns/money-input';
import { RATE_UNITS } from '@/modules/workforce/domain/types';
import type { createEmployeeAction } from '@/app/[locale]/(app)/workforce/employees/actions';
import { formatOrgMemberLabel } from '@/modules/employee-app/domain/auth-email';
import type { OrgMemberLinkOption } from '@/modules/workforce';
import { WorkforcePeopleViewRoot } from './workforce-people-view-root';

const UNLINKED = '__none__';

export interface EmployeeFormProps {
  readonly action: typeof createEmployeeAction;
  readonly defaultCurrency: string;
  /** @deprecated Ignored — salary effective date comes from hireDate. */
  readonly defaultValidFrom?: string;
  readonly showRateFields?: boolean;
  readonly linkableUsers?: readonly OrgMemberLinkOption[];
  /** Org default for MONTHLY working-days field. */
  readonly defaultWorkingDaysPerMonth?: string | null;
}

/**
 * Owner create: identity + employment start + salary.
 * Initial compensation effective date = hireDate (not create day).
 */
export function EmployeeForm({
  action,
  defaultCurrency,
  showRateFields = true,
  linkableUsers = [],
  defaultWorkingDaysPerMonth = null,
}: EmployeeFormProps) {
  const t = useTranslations('workforce');
  const tCommon = useTranslations('common');
  const [rateUnit, setRateUnit] = useState<(typeof RATE_UNITS)[number]>('monthly');
  const [baseRate, setBaseRate] = useState('');
  const [burdenPercent, setBurdenPercent] = useState('');
  const [workingDaysPerMonth, setWorkingDaysPerMonth] = useState(
    defaultWorkingDaysPerMonth ?? '',
  );
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [linkedUserId, setLinkedUserId] = useState(UNLINKED);
  const [compensationClass, setCompensationClass] = useState<'standard' | 'owner_manager'>('standard');
  const [defaultLaborAllocationIntent, setDefaultLaborAllocationIntent] = useState<
    'project_allocate' | 'auto_pool' | 'company_only'
  >('auto_pool');
  const [state, formAction, pending] = useActionState(action, {});

  useEffect(() => {
    if (compensationClass !== 'owner_manager') return;
    const defaults = resolveOwnerManagerCreateCompensationDefaults(defaultCurrency);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- apply owner-manager defaults when class or currency changes
    setRateUnit(defaults.rateUnit);
    setDefaultLaborAllocationIntent(defaults.defaultLaborAllocationIntent);
    if (!baseRate.trim()) setBaseRate(defaults.baseRate);
    if (!burdenPercent.trim()) setBurdenPercent(defaults.burdenPercent);
    if (!workingDaysPerMonth.trim()) {
      setWorkingDaysPerMonth(defaults.workingDaysPerMonth);
    }
  }, [
    baseRate,
    burdenPercent,
    compensationClass,
    defaultCurrency,
    workingDaysPerMonth,
  ]);

  return (
    <WorkforcePeopleViewRoot className="gap-4">
    <form action={formAction} className="flex w-full min-w-0 flex-col gap-4">
      {state.error ? <Alert tone="danger">{state.error}</Alert> : null}

      <MainAppFormGrid dense className="gap-4">
        <Field label={t('employees.form.name')} required className={mainAppFieldSpan.lg}>
          {(control) => <Input {...control} name="name" autoFocus required />}
        </Field>

        <Field
          label={t('employees.form.hireDate')}
          required={Boolean(baseRate.trim())}
          description={t('employees.form.hireDateHint')}
          className={mainAppFieldSpan.md}
        >
          {(control) => (
            <Input {...control} name="hireDate" type="date" required={Boolean(baseRate.trim())} dir="ltr" />
          )}
        </Field>

        <Field
          label={t('employees.form.employeeNumber')}
          optionalLabel={tCommon('labels.optional')}
          className={mainAppFieldSpan.md}
        >
          {(control) => <Input {...control} name="employeeNumber" dir="ltr" />}
        </Field>

        <Field
          label={t('employees.form.jobTitle')}
          optionalLabel={tCommon('labels.optional')}
          description={t('employees.form.jobTitleHint')}
          className={mainAppFieldSpan.lg}
        >
          {(control) => <Input {...control} name="jobTitle" />}
        </Field>

        <Field label={t('employees.form.compensationClass')} className={mainAppFieldSpan.lg}>
          {(control) => (
            <Select
              value={compensationClass}
              onValueChange={(value) => setCompensationClass(value as typeof compensationClass)}
            >
              <SelectTrigger id={control.id} aria-describedby={control['aria-describedby']}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="standard">{t('employees.form.compensationClassStandard')}</SelectItem>
                <SelectItem value="owner_manager">
                  {t('employees.form.compensationClassOwnerManager')}
                </SelectItem>
              </SelectContent>
            </Select>
          )}
        </Field>

        {rateUnit === 'monthly' ? (
          <Field label={t('employees.form.defaultLaborAllocationIntent')} className={mainAppFieldSpan.lg}>
            {(control) => (
              <Select
                value={defaultLaborAllocationIntent}
                onValueChange={(value) =>
                  setDefaultLaborAllocationIntent(value as typeof defaultLaborAllocationIntent)
                }
              >
                <SelectTrigger id={control.id} aria-describedby={control['aria-describedby']}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="company_only">
                    {t('employees.form.laborIntentCompanyOnly')}
                  </SelectItem>
                  <SelectItem value="auto_pool">{t('employees.form.laborIntentAutoPool')}</SelectItem>
                  <SelectItem value="project_allocate">
                    {t('employees.form.laborIntentProjectAllocate')}
                  </SelectItem>
                </SelectContent>
              </Select>
            )}
          </Field>
        ) : null}
      </MainAppFormGrid>

      <input type="hidden" name="compensationClass" value={compensationClass} />
      <input type="hidden" name="defaultLaborAllocationIntent" value={defaultLaborAllocationIntent} />
      <input type="hidden" name="rateUnit" value={rateUnit} />
      <input type="hidden" name="currency" value={defaultCurrency} />

      {showRateFields ? (
        <div className="flex flex-col gap-4 rounded-lg border border-[var(--pf-border-default)] p-4">
          <div className="flex items-center gap-1 text-sm font-medium">
            {t('employees.form.salarySectionTitle')}
            <ContextualInfo
              dialogTitle={t('employees.form.salarySectionTitle')}
              content={t('employees.form.salarySectionHint')}
              size="sm"
            />
          </div>

          <MainAppFormGrid dense className="gap-4">
            <Field
              label={t('employees.form.employmentStyle')}
              description={t('employees.form.employmentStyleHint')}
              className={mainAppFieldSpan.lg}
            >
              {(control) => (
                <Select value={rateUnit} onValueChange={(value) => setRateUnit(value as typeof rateUnit)}>
                  <SelectTrigger id={control.id} aria-describedby={control['aria-describedby']}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {RATE_UNITS.map((unit) => (
                      <SelectItem key={unit} value={unit}>
                        {t(`rateUnits.${unit}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>

            <Field
              label={t('employees.form.baseRate')}
              optionalLabel={tCommon('labels.optional')}
              description={t('employees.form.baseRateHint')}
              className={mainAppFieldSpan.md}
            >
              {(control) => (
                <>
                  <input type="hidden" name="baseRate" value={baseRate} />
                  <MoneyInput
                    {...control}
                    value={baseRate}
                    onValueChange={setBaseRate}
                    currency={defaultCurrency}
                    currencySymbol={defaultCurrency}
                  />
                </>
              )}
            </Field>

            {rateUnit === 'monthly' ? (
              <Field
                label={t('employees.form.workingDaysPerMonth')}
                description={t('employees.form.workingDaysPerMonthHint')}
                className={mainAppFieldSpan.md}
              >
                {(control) => (
                  <Input
                    {...control}
                    name="workingDaysPerMonth"
                    inputMode="decimal"
                    value={workingDaysPerMonth}
                    onChange={(event) => setWorkingDaysPerMonth(event.target.value)}
                    placeholder={defaultWorkingDaysPerMonth ?? t('employees.form.workingDaysDefault')}
                    dir="ltr"
                  />
                )}
              </Field>
            ) : (
              <input type="hidden" name="workingDaysPerMonth" value="" />
            )}

            <Field
              label={t('employees.form.standardHoursPerDay')}
              optionalLabel={tCommon('labels.optional')}
              description={t('employees.form.standardHoursPerDayHint')}
              className={mainAppFieldSpan.md}
            >
              {(control) => (
                <Input
                  {...control}
                  name="standardHoursPerDay"
                  type="text"
                  inputMode="decimal"
                  placeholder={t('employees.form.standardHoursPlaceholder')}
                  dir="ltr"
                />
              )}
            </Field>
          </MainAppFormGrid>
        </div>
      ) : (
        <input type="hidden" name="baseRate" value="" />
      )}

      <MainAppFormGrid dense className="gap-4">
        <Field
          label={t('employees.form.linkedUser')}
          optionalLabel={tCommon('labels.optional')}
          description={t('employees.form.linkedUserHint')}
          className={mainAppFieldSpan.lg}
        >
          {(control) => (
            <>
              <input type="hidden" name="userId" value={linkedUserId === UNLINKED ? '' : linkedUserId} />
              <Select value={linkedUserId} onValueChange={setLinkedUserId}>
                <SelectTrigger id={control.id} aria-describedby={control['aria-describedby']}>
                  <SelectValue placeholder={t('employees.form.linkedUserNone')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNLINKED}>{t('employees.form.linkedUserNone')}</SelectItem>
                  {linkableUsers.map((member) => (
                    <SelectItem key={member.userId} value={member.userId}>
                      {formatOrgMemberLabel(member, {
                        anonymousAppUserLabel: t('employees.form.anonymousAppUser'),
                      })}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </>
          )}
        </Field>
      </MainAppFormGrid>

      {!showAdvanced ? (
        <Button type="button" variant="ghost" className="self-start" onClick={() => setShowAdvanced(true)}>
          {tCommon('actions.showAdvanced')}
        </Button>
      ) : (
        <div className="flex flex-col gap-4 rounded-lg border border-[var(--pf-border-default)] p-4">
          <p className="text-sm font-medium">{t('employees.form.advancedTitle')}</p>

          <MainAppFormGrid dense className="gap-4">
            {showRateFields ? (
              <Field
                label={t('employees.form.burdenPercent')}
                optionalLabel={tCommon('labels.optional')}
                description={t('employees.form.burdenHint')}
                className={mainAppFieldSpan.md}
              >
                {(control) => (
                  <>
                    <input type="hidden" name="burdenPercent" value={burdenPercent} />
                    <Input
                      {...control}
                      inputMode="decimal"
                      value={burdenPercent}
                      onChange={(event) => setBurdenPercent(event.target.value)}
                      placeholder={t('employees.form.burdenPercentPlaceholder')}
                    />
                  </>
                )}
              </Field>
            ) : null}

            <Field
              label={t('employees.form.endDate')}
              optionalLabel={tCommon('labels.optional')}
              description={t('employees.form.endDateHint')}
              className={mainAppFieldSpan.md}
            >
              {(control) => <Input {...control} name="endDate" type="date" dir="ltr" />}
            </Field>

            <Field label={t('employees.form.email')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.lg}>
              {(control) => <Input {...control} name="email" type="email" autoComplete="off" dir="ltr" />}
            </Field>

            <Field label={t('employees.form.phone')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.md}>
              {(control) => <Input {...control} name="phone" type="tel" autoComplete="off" dir="ltr" />}
            </Field>

            <Field label={t('employees.form.notes')} optionalLabel={tCommon('labels.optional')} className={mainAppFieldSpan.full}>
              {(control) => <Textarea {...control} name="notes" rows={3} />}
            </Field>
          </MainAppFormGrid>
        </div>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="submit" loading={pending} block className="sm:flex-1">
          {t('employees.form.submit')}
        </Button>
      </div>

      <div className="flex justify-end">
        <ContextualInfo content={t('employees.form.assignmentHintMuted')} size="sm" />
      </div>
    </form>
    </WorkforcePeopleViewRoot>
  );
}
