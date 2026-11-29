import { notFound } from 'next/navigation';
import { getEmployeeProjectTaskOverview } from '@/modules/employee-app/application/employee-pm-tasks';
import { employeePageStackClass } from '@/modules/employee-app/ui/employee-surface-styles';
import { parseTakeoffListDialog } from '@/modules/electrical-takeoff/ui/takeoff-list-dialog';
import { TakeoffEmployeeClient } from './takeoff-employee-client';
import { withOrgContext } from '@/shared/auth/session';

interface PageProps {
  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ takeoff?: string | string[] }>;
}

export default async function EmployeeProjectTakeoffPage({ params, searchParams }: PageProps) {
  const { projectId } = await params;
  const overview = await withOrgContext((context) => getEmployeeProjectTaskOverview(context, projectId));
  if (!overview) notFound();
  const query = await searchParams;

  return (
    <div className={employeePageStackClass}>
      <p className="text-sm font-medium text-[var(--pf-text-secondary)]">{overview.displayName}</p>
      <TakeoffEmployeeClient projectId={projectId} initialDialog={parseTakeoffListDialog(query.takeoff)} />
    </div>
  );
}