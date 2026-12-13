import { getTranslations } from 'next-intl/server';
import { MoneyText } from '@/components/patterns/money-text';
import { loadPrivateWorkAgreedNet } from '@/modules/private-works';
import { withProjectOrgContext } from '@/shared/auth/session';
import { addMoney, isZeroMoney, type MoneyValue } from '@/shared/money';

export async function ProjectHeaderMetrics({
  projectId,
  canReadPrivateWorks = false,
  currentContractValue,
  displayOriginalValue,
  managedOpeningValue,
}: {
  projectId?: string;
  canReadPrivateWorks?: boolean;
  currentContractValue: MoneyValue | null;
  /** Real-world original - context only; never used as a KPI base. */
  displayOriginalValue?: MoneyValue | null;
  /** Managed opening (original event) when an opening reduction exists. */
  managedOpeningValue?: MoneyValue | null;
}) {
  const t = await getTranslations('projects.workspace.header');
  const privateAgreed =
    projectId && canReadPrivateWorks && currentContractValue
      ? await withProjectOrgContext(projectId, (context) =>
          loadPrivateWorkAgreedNet(context.db, context.organizationId, projectId),
        )
      : null;
  const showPrivate =
    Boolean(privateAgreed) &&
    !isZeroMoney(privateAgreed!) &&
    privateAgreed!.currency === currentContractValue?.currency;

  if (!currentContractValue) return null;

  const showBaselineContext =
    Boolean(displayOriginalValue) &&
    Boolean(managedOpeningValue) &&
    displayOriginalValue!.amount !== managedOpeningValue!.amount;

  return (
    <div data-pf-slot="kpi-grid" className="grid min-w-0 max-w-full gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {showBaselineContext ? (
        <>
          <div data-pf-slot="kpi-card" className="min-w-0">
            <p className="text-xs text-[var(--pf-text-muted)]">{t('displayOriginalValue')}</p>
            <p className="min-w-0 max-w-full overflow-x-auto text-sm text-[var(--pf-text-secondary)]">
              <MoneyText value={displayOriginalValue!} />
            </p>
          </div>
          <div data-pf-slot="kpi-card" className="min-w-0">
            <p className="text-xs text-[var(--pf-text-muted)]">{t('managedOpeningValue')}</p>
            <p className="min-w-0 max-w-full overflow-x-auto text-sm text-[var(--pf-text-secondary)]">
              <MoneyText value={managedOpeningValue!} />
            </p>
          </div>
        </>
      ) : null}
      <div data-pf-slot="kpi-card" className="min-w-0">
        <p className="text-xs text-[var(--pf-text-muted)]">{t('currentContractValue')}</p>
        <p className="min-w-0 max-w-full overflow-x-auto text-lg font-semibold">
          <MoneyText value={currentContractValue} />
        </p>
        {showPrivate && privateAgreed && currentContractValue ? (
          <p className="mt-1 text-xs text-[var(--pf-text-secondary)]">
            {t('privateWorks')} <MoneyText value={privateAgreed} />
            {' · '}
            {t('projectValue')} <MoneyText value={addMoney(currentContractValue, privateAgreed)} />
          </p>
        ) : null}
      </div>
    </div>
  );
}
