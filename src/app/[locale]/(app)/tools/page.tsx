import { withOrgContext } from '@/shared/auth/session';
import { canOpenPanelDesigner } from '@/modules/panel-designer/application/access';
import { sweepOrgExternalTools } from '@/modules/external-tools/application/sweep-org';
import { ExternalToolsScreen, loadExternalToolsScreenAccess } from '@/modules/external-tools/ui/external-tools-page';

export default async function ProfessionalToolsPage() {
  const access = await withOrgContext(async (context) => {
    await sweepOrgExternalTools(context.organizationId);
    return {
      ...(await loadExternalToolsScreenAccess(context)),
      canDesignPanels: canOpenPanelDesigner(context),
    };
  });
  return (
    <ExternalToolsScreen
      view={access.view}
      takeoff={access.takeoff}
      canBrowseCloud={access.canBrowseCloud}
      canDesignPanels={access.canDesignPanels}
    />
  );
}
