import { notFound } from 'next/navigation';
import { withOrgContext } from '@/shared/auth/session';
import { canOpenPanelDesigner } from '@/modules/panel-designer/application/access';
import { resolveDocumentBrand } from '@/modules/branding/application/resolve-document-brand';
import { PanelDesignerWorkspace } from '@/modules/panel-designer/ui/panel-designer-workspace';

/**
 * Main-app screen. Employee and contractor routes are not wired.
 * The same tools.panel_designer permission would open this capability there;
 * those pages do not pass it. No app-type gate.
 */
export default async function PanelDesignerPage() {
  const gate = await withOrgContext(async (context) => {
    if (!canOpenPanelDesigner(context)) return null;
    let companyName = context.organization.name;
    try {
      const brand = await resolveDocumentBrand(context, {});
      companyName = brand.context.companyDisplayName || companyName;
    } catch {
      // The organization name remains when brand settings cannot be read.
    }
    return { companyName };
  });
  if (!gate) notFound();
  return (
    <main className="min-w-0 overflow-x-hidden p-4">
      <PanelDesignerWorkspace companyName={gate.companyName} />
    </main>
  );
}
