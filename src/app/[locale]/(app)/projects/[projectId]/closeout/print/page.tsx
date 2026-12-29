import { MainAppPage } from '@/components/patterns/main-app';
import { ProjectCloseReportSection } from '@/modules/closeout/ui/project-close-report-section';

export default async function ProjectCloseReportPrintPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return (
    <MainAppPage className="w-full min-w-0 max-w-full print:p-0">
      <ProjectCloseReportSection projectId={projectId} />
    </MainAppPage>
  );
}
