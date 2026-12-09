import type { OrgContext } from '@/shared/auth/context';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';

/**
 * Opening the designer follows professional-tools access until migration 0224
 * grants tools.panel_designer to existing owner roles.
 * Employee and contractor surfaces do not call this helper.
 */
export function canOpenPanelDesigner(context: OrgContext): boolean {
  return (
    hasPermission(context, PERMISSIONS.TOOLS_PANEL_DESIGNER) ||
    hasPermission(context, PERMISSIONS.TOOLS_EXTERNAL_VIEWER) ||
    hasPermission(context, PERMISSIONS.TOOLS_EXTERNAL_TAKEOFF)
  );
}

/** Organization rows exist only after 0224 is applied and the permission is granted. */
export function canSavePanelBoard(context: OrgContext): boolean {
  return hasPermission(context, PERMISSIONS.TOOLS_PANEL_DESIGNER);
}
