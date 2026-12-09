import { notFound } from 'next/navigation';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import type { OrgContext } from '@/shared/auth/context';
import { resolveExternalToolsCloudAccess } from '../application/cloud-source';
import { externalToolsEnabled, externalWasmEnabled } from '../domain/flags';
import { ExternalToolsHome } from './external-tools-home';

export function externalToolAccess(context: OrgContext): { view: boolean; takeoff: boolean } {
  return {
    view: hasPermission(context, PERMISSIONS.TOOLS_EXTERNAL_VIEWER),
    takeoff: hasPermission(context, PERMISSIONS.TOOLS_EXTERNAL_TAKEOFF),
  };
}

export async function loadExternalToolsScreenAccess(context: OrgContext) {
  return {
    ...externalToolAccess(context),
    canBrowseCloud: await resolveExternalToolsCloudAccess(context),
  };
}

export function ExternalToolsScreen({
  view,
  takeoff,
  canBrowseCloud = false,
  canDesignPanels = false,
}: {
  view: boolean;
  takeoff: boolean;
  canBrowseCloud?: boolean;
  canDesignPanels?: boolean;
}) {
  if (!externalToolsEnabled() || (!view && !takeoff)) notFound();
  return (
    <ExternalToolsHome
      canView={view}
      canTakeoff={takeoff}
      wasmReady={externalWasmEnabled()}
      canBrowseCloud={canBrowseCloud}
      canDesignPanels={canDesignPanels}
    />
  );
}
