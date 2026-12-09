import { notFound } from 'next/navigation';
import { withOrgContext } from '@/shared/auth/session';
import { canOpenPanelDesigner } from '@/modules/panel-designer/application/access';
import { PanelDesignerWorkspace } from '@/modules/panel-designer/ui/panel-designer-workspace';

/**
 * Main-app screen. Employee and contractor routes are not wired.
 * The same tools.panel_designer permission would open this capability there;
 * those pages do not pass it. No app-type gate.
 */
export default async function PanelDesignerPage() {
  const allowed = await withOrgContext(async (context) => canOpenPanelDesigner(context));
  if (!allowed) notFound();
  return (
    <main className="min-w-0 overflow-x-hidden p-4">
      <PanelDesignerWorkspace />
    </main>
  );
}
