import { ExecutionHubLinks } from '@/modules/project-workspace/ui/execution-hub-links';

export default async function EmployeeContractorPaymentsPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  return (
    <div data-pf-region="employee"><ExecutionHubLinks
      hub="payments"
      params={Promise.resolve({ projectId })}
      surfaceRoot={`/employee/projects/${projectId}`}
    /></div>
  );
}
