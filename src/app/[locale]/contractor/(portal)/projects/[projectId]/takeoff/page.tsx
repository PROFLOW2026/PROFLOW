import { notFound } from 'next/navigation';
import { requireExternalContext } from '@/modules/contractor-access';
import { portalPageStackClass } from '@/modules/contractor-portal/ui/portal-surface';
import { contractorHasTakeoffProjectView } from '@/modules/electrical-takeoff/application/access';
import { parseTakeoffListDialog } from '@/modules/electrical-takeoff/ui/takeoff-list-dialog';
import { TakeoffShell } from '@/modules/electrical-takeoff/ui/takeoff-shell';

interface PageProps {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ takeoff?: string | string[] }>;
}

export default async function ContractorProjectTakeoffPage({ params, searchParams }: PageProps) {
  const { projectId } = await params;
  const context = await requireExternalContext();
  if (!contractorHasTakeoffProjectView(context.grants, projectId)) notFound();
  const query = await searchParams;

  return (
    <div className={portalPageStackClass}>
      <TakeoffShell
        projectId={projectId}
        surface="contractor"
        initialDialog={parseTakeoffListDialog(query.takeoff)}
      />
    </div>
  );
}