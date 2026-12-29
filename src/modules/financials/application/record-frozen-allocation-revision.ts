import { and, eq } from 'drizzle-orm';
import { generalCostMonthAllocations } from '@drizzle/schema';
import type { OrgContext } from '@/shared/auth/context';
import { withTransaction } from '@/shared/db';
import { isOrganizationOwner } from '@/shared/business-change/org-owner';
import { toNumericString } from '@/shared/money';
import { listAllocationEligibleProjectIds } from '../data/project-activity-periods.repository';
import {
  insertAllocationRevision,
  latestAllocationRevisionNumber,
} from '../data/allocation-revisions.repository';
import type { GeneralCostMonthRow } from '../data/general-cost-months.repository';
import { loadDirectActualBasisByProject } from './load-direct-actual-basis-by-project';
import {
  allocateGeneralPoolByDirectActual,
} from '../domain/general-cost-allocation';
import { gatherGeneralCostSourcesByMonths } from './preview-general-cost-month';
import { sumGeneralCostSources } from '../domain/company-actual';

export async function recordFrozenAllocationRevision(
  context: OrgContext,
  frozen: GeneralCostMonthRow,
  yearMonth: string,
): Promise<void> {
  if (!isOrganizationOwner(context)) return;
  const currency = context.organization.baseCurrency;
  const sourcesByMonth = await gatherGeneralCostSourcesByMonths(context, [yearMonth]);
  const sources = sourcesByMonth.get(yearMonth) ?? [];
  const pool = sumGeneralCostSources(sources, currency);
  const eligibleIds = await listAllocationEligibleProjectIds({
    db: context.db,
    organizationId: context.organizationId,
    yearMonth,
    currency,
    basis: 'other',
  });
  const bases =
    eligibleIds.length > 0
      ? await loadDirectActualBasisByProject(context, eligibleIds, currency, yearMonth)
      : [];
  const allocation = allocateGeneralPoolByDirectActual({ pool, projects: bases });
  const latest = await latestAllocationRevisionNumber(
    context.db,
    context.organizationId,
    frozen.id,
  );
  const revisionNumber = latest === 0 ? 2 : latest + 1;
  await withTransaction(context.db, async (tx) => {
    if (latest === 0) {
      const originalLines = await tx
        .select({
          projectId: generalCostMonthAllocations.projectId,
          basisAmount: generalCostMonthAllocations.directActualBasis,
          sharePercent: generalCostMonthAllocations.weightPercent,
          allocatedAmount: generalCostMonthAllocations.amount,
        })
        .from(generalCostMonthAllocations)
        .where(
          and(
            eq(generalCostMonthAllocations.organizationId, context.organizationId),
            eq(generalCostMonthAllocations.generalCostMonthId, frozen.id),
          ),
        );
      await insertAllocationRevision(tx, {
        organizationId: context.organizationId,
        yearMonth,
        currency,
        sourceGeneralCostMonthId: frozen.id,
        revisionNumber: 1,
        reason: 'frozen_original',
        createdByUserId: context.userId,
        poolAmount: frozen.poolAmount,
        allocatedAmount: frozen.allocatedAmount,
        unallocatableAmount: frozen.unallocatableAmount,
        lines: originalLines.map((line) => ({
          projectId: line.projectId,
          basisAmount: line.basisAmount,
          sharePercent: line.sharePercent ?? '0',
          allocatedAmount: line.allocatedAmount,
        })),
      });
    }
    await insertAllocationRevision(tx, {
      organizationId: context.organizationId,
      yearMonth,
      currency,
      sourceGeneralCostMonthId: frozen.id,
      revisionNumber,
      reason: 'owner_correction_after_freeze',
      createdByUserId: context.userId,
      poolAmount: toNumericString(pool),
      allocatedAmount: toNumericString(allocation.allocated),
      unallocatableAmount: toNumericString(allocation.unallocatable),
      lines: allocation.lines.map((line) => ({
        projectId: line.projectId,
        basisAmount: toNumericString(line.directActualBasis),
        sharePercent: line.weightPercent,
        allocatedAmount: toNumericString(line.amount),
      })),
    });
  });
}
