import { notFound } from 'next/navigation';
import { MainAppPage } from '@/components/patterns/main-app';
import { ProjectCloseReportSection } from '@/modules/closeout/ui/project-close-report-section';
import { employeeHasPermission } from '@/modules/employee-app/application/load-employee-app-context';
import { employeeProjectRoot } from '@/modules/project-workspace/domain/project-surface-path';
import { withOrgContext } from '@/shared/auth/session';
import { PERMISSIONS } from '@/shared/permissions/catalog';

export default async function EmployeeProjectCloseReportPrintPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const allowed = await withOrgContext(async (context) =>
    employeeHasPermission(context, PERMISSIONS.PROJECTS_READ),
  );
  if (!allowed) notFound();
  return (
    <MainAppPage className="w-full min-w-0 max-w-full print:p-0">
      <ProjectCloseReportSection
        projectId={projectId}
        projectBasePath={employeeProjectRoot(projectId)}
      />
    </MainAppPage>
  );
}
