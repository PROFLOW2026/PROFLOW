'use server';

import { revalidatePath } from 'next/cache';
import { withOrgContext } from '@/shared/auth/session';
import { assertPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { isOrganizationOwner } from '@/shared/business-change/org-owner';
import { DomainRuleError } from '@/shared/errors';
import { insertManagementSnapshot } from '../data/management-snapshots.repository';
import { loadYearSummary } from './load-year-summary';

export async function saveYearSummarySnapshotAction(year: number) {
  return withOrgContext(async (context) => {
    assertPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ);
    if (!isOrganizationOwner(context)) {
      throw new DomainRuleError(
        'Only the organization owner may save a year summary snapshot',
        'errors.ownerOnlyRetroactiveEdit',
      );
    }
    const report = await loadYearSummary(context, year);
    const saved = await insertManagementSnapshot(context.db, {
      organizationId: context.organizationId,
      kind: 'year_summary',
      periodKey: String(year),
      reconstructed: report.reconstructed,
      capturedByUserId: context.userId,
      payload: report,
    });
    revalidatePath('/reports/year-summary');
    revalidatePath('/employee/reports/year-summary');
    return saved;
  });
}
