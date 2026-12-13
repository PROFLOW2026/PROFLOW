import type { OrgContext } from '@/shared/auth/context';
import type { MoneyValue } from '@/shared/money';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { loadPrivateWorkAgreedNetByProject } from '../data/agreed';

/** Agreed NET by project for a viewer who may read private works. Null hides the line. */
export async function privateAgreedNetByProjectForViewer(
  context: OrgContext,
): Promise<Map<string, MoneyValue> | null> {
  if (!hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ)) return null;
  return loadPrivateWorkAgreedNetByProject(context.db, context.organizationId);
}
