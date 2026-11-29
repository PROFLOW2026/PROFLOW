import { parseTakeoffListDialog } from '@/modules/electrical-takeoff/ui/takeoff-list-dialog';
import { TakeoffOwnerClient } from './takeoff-owner-client';

interface PageProps {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ takeoff?: string | string[] }>;
}

/** Owner app: electrical smart BOQ — shared UI, capabilities from analysis permissions. */
export default async function ProjectTakeoffListPage({ params, searchParams }: PageProps) {
  const { projectId } = await params;
  const query = await searchParams;
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden">
      <TakeoffOwnerClient projectId={projectId} initialDialog={parseTakeoffListDialog(query.takeoff)} />
    </div>
  );
}