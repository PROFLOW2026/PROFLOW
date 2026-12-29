import { notFound } from 'next/navigation';
import { ProjectWarrantyPanel } from '@/modules/warranty/ui/project-warranty-panel';
import { employeeHasPermission } from '@/modules/employee-app/application/load-employee-app-context';
import { employeePageStackClass } from '@/modules/employee-app/ui/employee-surface-styles';
import { withOrgContext } from '@/shared/auth/session';
import { PERMISSIONS } from '@/shared/permissions/catalog';

interface PageProps {
  params: Promise<{ projectId: string }>;
}

export default async function EmployeeProjectWarrantyPage({ params }: PageProps) {
  const { projectId } = await params;
  const allowed = await withOrgContext(async (context) =>
    employeeHasPermission(context, PERMISSIONS.PROJECTS_READ),
  );
  if (!allowed) notFound();
  return (
    <div className={employeePageStackClass} data-pf-region="employee">
      <ProjectWarrantyPanel projectId={projectId} />
    </div>
  );
}
