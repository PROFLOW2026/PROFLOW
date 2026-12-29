import { notFound } from 'next/navigation';
import { withOrgContext } from '@/shared/auth/session';
import { employeeHasPermission } from '@/modules/employee-app/application/load-employee-app-context';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { ProjectCloseoutPanel } from '@/modules/closeout/ui/project-closeout-panel';
import { employeeProjectRoot } from '@/modules/project-workspace/domain/project-surface-path';
import { employeePageStackClass } from '@/modules/employee-app/ui/employee-surface-styles';

interface PageProps {
  params: Promise<{ projectId: string }>;
}

export default async function EmployeeProjectCloseoutPage({ params }: PageProps) {
  const { projectId } = await params;
  const allowed = await withOrgContext(async (context) =>
    employeeHasPermission(context, PERMISSIONS.PROJECTS_READ),
  );
  if (!allowed) notFound();

  return (
    <div className={employeePageStackClass} data-pf-region="employee">
      <ProjectCloseoutPanel
        projectId={projectId}
        projectBasePath={employeeProjectRoot(projectId)}
      />
    </div>
  );
}
