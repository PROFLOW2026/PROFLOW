import { notFound } from 'next/navigation';
import { requireExternalContext } from '@/modules/contractor-access';
import { portalPageStackClass } from '@/modules/contractor-portal/ui/portal-surface';
import { contractorHasTakeoffProjectView } from '@/modules/electrical-takeoff/application/access';
import { TakeoffShell } from '@/modules/electrical-takeoff/ui/takeoff-shell';

interface PageProps {
  params: Promise<{ projectId: string; analysisId: string }>;
}

export default async function ContractorProjectTakeoffWorkspacePage({ params }: PageProps) {
  const { projectId, analysisId } = await params;
  const context = await requireExternalContext();
  if (!contractorHasTakeoffProjectView(context.grants, projectId)) notFound();

  return (
    <div className={portalPageStackClass}>
      <TakeoffShell projectId={projectId} analysisId={analysisId} surface="contractor" />
    </div>
  );
}