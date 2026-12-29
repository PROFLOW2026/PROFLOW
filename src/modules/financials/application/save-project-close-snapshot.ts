import type { OrgContext } from '@/shared/auth/context';
import { assertPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { isOrganizationOwner } from '@/shared/business-change/org-owner';
import { DomainRuleError } from '@/shared/errors';
import { insertManagementSnapshot } from '../data/management-snapshots.repository';

export async function saveProjectCloseSnapshot(
  context: OrgContext,
  projectId: string,
  payload: unknown,
) {
  assertPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ);
  if (!isOrganizationOwner(context)) {
    throw new DomainRuleError(
      'Only the organization owner may save a project close snapshot',
      'errors.ownerOnlyRetroactiveEdit',
    );
  }
  return insertManagementSnapshot(context.db, {
    organizationId: context.organizationId,
    kind: 'project_close',
    periodKey: projectId,
    reconstructed: false,
    capturedByUserId: context.userId,
    payload,
  });
}
