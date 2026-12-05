import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { requireExternalContext } from '@/modules/contractor-access';
import { PortalDrawingDetail } from '@/modules/contractor-portal/ui/portal-drawing-detail';
import {
  portalLinkQuietClass,
  portalPageStackClass,
} from '@/modules/contractor-portal/ui/portal-surface';
import { getContractorDrawing } from '@/modules/project-plans';
import { EXTERNAL_CAPABILITIES } from '@/shared/external';
import { Link } from '@/shared/i18n/navigation';
import { WithPortalClientMessages } from '@/shared/i18n/with-client-messages';

export default async function ContractorDrawingPage({
  params,
}: {
  params: Promise<{ projectId: string; drawingId: string }>;
}) {
  const { projectId, drawingId } = await params;
  const context = await requireExternalContext();
  const planGrants = context.grants.filter(
    (g) =>
      g.capabilities.has(EXTERNAL_CAPABILITIES.PLAN_VIEW) &&
      (g.projectId === projectId || g.projectId === null),
  );
  if (planGrants.length === 0) notFound();

  const organizationIds = [...new Set(planGrants.map((g) => g.organizationId))];
  let detail: Awaited<ReturnType<typeof getContractorDrawing>> | null = null;
  let resolvedOrganizationId: string | null = null;
  for (const organizationId of organizationIds) {
    try {
      const candidate = await getContractorDrawing(context, { organizationId, drawingId });
      if (candidate.drawing.projectId === projectId) {
        detail = candidate;
        resolvedOrganizationId = organizationId;
        break;
      }
    } catch {
      // Try the next org grant that covers this project.
    }
  }
  if (!detail || !resolvedOrganizationId) notFound();

  const t = await getTranslations('projectPlans.portal.drawing');

  return (
    <div className={portalPageStackClass} data-pf-region="contractor">
      <Link href={`/contractor/projects/${projectId}/plans`} className={portalLinkQuietClass}>
        {t('back')}
      </Link>
      <WithPortalClientMessages extra={['projectPlans']}>
        <PortalDrawingDetail
          organizationId={resolvedOrganizationId}
          projectId={projectId}
          detail={detail}
        />
      </WithPortalClientMessages>
    </div>
  );
}
