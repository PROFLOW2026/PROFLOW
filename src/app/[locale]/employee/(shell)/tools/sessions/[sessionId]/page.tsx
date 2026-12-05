import { withOrgContext } from '@/shared/auth/session';
import { ExternalToolsScreen, loadExternalToolsScreenAccess } from '@/modules/external-tools/ui/external-tools-page';

export default async function EmployeeProfessionalToolsSessionPage() {
  const access = await withOrgContext(async (context) => loadExternalToolsScreenAccess(context));
  return (
    <div data-pf-region="employee"><ExternalToolsScreen
      view={access.view}
      takeoff={access.takeoff}
      canBrowseCloud={access.canBrowseCloud}
    /></div>
  );
}
