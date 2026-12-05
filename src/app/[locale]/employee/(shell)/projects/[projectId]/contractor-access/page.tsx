import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { Alert } from '@/components/ui/alert';
import { ContextualInfo } from '@/components/ui/contextual-info';
import { PageHeader } from '@/components/ui/page-header';
import { getContractorAccessOverview, loadContractorAccessAuthority } from '@/modules/contractor-access';
import { ContractorAccessManager } from '@/modules/contractor-access/ui/contractor-access-manager';
import { PROJECT_CAPABILITIES } from '@/modules/project-team';
import { requireProjectCapabilityPage } from '@/modules/project-team/server';
import { ExecutionHubLinks } from '@/modules/project-workspace/ui/execution-hub-links';
import { withOrgContext } from '@/shared/auth/session';
import { WithAppClientMessages } from '@/shared/i18n/with-client-messages';
import {
  contractorPrincipalCommandAction,
  grantContractorAccessAction,
  inviteContractorAction,
  revokeContractorGrantAction,
  updateContractorGrantAction,
  updateContractorPrincipalProfileAction,
} from './actions';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'contractorAccess' });
  return { title: t('manage.title') };
}

export default async function EmployeeProjectContractorAccessPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  await requireProjectCapabilityPage(
    projectId,
    [PROJECT_CAPABILITIES.CONTRACTOR_INVITE, PROJECT_CAPABILITIES.EXTERNAL_ACCESS_MANAGE],
    { mode: 'any' },
  );
  const t = await getTranslations('contractorAccess');

  const loaded = await withOrgContext(async (context) => {
    const authority = await loadContractorAccessAuthority(context, projectId);
    if (!authority.canView) return null;
    const overview = await getContractorAccessOverview(context, projectId);
    return { overview, organizationName: context.organization.name };
  });
  const overview = loaded?.overview ?? null;
  const organizationName = loaded?.organizationName ?? '';

  return (
    <WithAppClientMessages extra={['contractorAccess']}>
      <div className="flex flex-col gap-6" data-pf-region="employee">
        <PageHeader title={t('manage.title')} description={t('manage.subtitle')} />
        {overview ? (
          <>
            <div className="flex justify-end">
              <ContextualInfo dialogTitle={t('manage.title')} content={t('manage.whereHint')} size="sm" />
            </div>
            <ContractorAccessManager
              projectId={projectId}
              overview={overview}
              organizationName={organizationName}
              actions={{
                invite: inviteContractorAction,
                grant: grantContractorAccessAction,
                update: updateContractorGrantAction,
                revoke: revokeContractorGrantAction,
              principalCommand: contractorPrincipalCommandAction,
              updatePrincipal: updateContractorPrincipalProfileAction,
            }}
          />
          </>
        ) : (
          <Alert tone="warning">{t('manage.forbidden')}</Alert>
        )}
        {overview ? (
          <ExecutionHubLinks
            hub="contractors"
            params={params}
            surfaceRoot={`/employee/projects/${projectId}`}
            compact
          />
        ) : null}
      </div>
    </WithAppClientMessages>
  );
}
