import { and, eq, inArray } from 'drizzle-orm';
import { warrantyIssues } from '@drizzle/schema';
import type { OrgContext } from '@/shared/auth/context';
import { addMoney, subtractMoney, zeroMoney, type MoneyValue } from '@/shared/money';
import type { ProjectFinancials } from '../domain/types';

export async function listWarrantyWorkOrderIds(
  context: OrgContext,
  parentProjectId?: string,
): Promise<readonly string[]> {
  try {
    const rows = await context.db
      .select({
        projectId: warrantyIssues.projectId,
        workOrderId: warrantyIssues.workOrderId,
      })
      .from(warrantyIssues)
      .where(
        parentProjectId
          ? and(
              eq(warrantyIssues.organizationId, context.organizationId),
              eq(warrantyIssues.projectId, parentProjectId),
            )
          : eq(warrantyIssues.organizationId, context.organizationId),
      );
    return [
      ...new Set(rows.map((row) => row.workOrderId).filter((id): id is string => Boolean(id))),
    ];
  } catch {
    return [];
  }
}

export async function listWarrantyWorkOrderIdsForOrg(context: OrgContext): Promise<ReadonlySet<string>> {
  return new Set(await listWarrantyWorkOrderIds(context));
}

export function foldWarrantyCostIntoParent(
  parent: ProjectFinancials,
  warrantyCosts: readonly MoneyValue[],
): ProjectFinancials {
  if (warrantyCosts.length === 0) return parent;
  const warrantyCost = warrantyCosts.reduce(
    (sum, amount) => addMoney(sum, amount),
    zeroMoney(parent.currency),
  );
  return {
    ...parent,
    cost: {
      ...parent.cost,
      actualCostToDate: addMoney(parent.cost.actualCostToDate, warrantyCost),
      estimatedFinalCost: addMoney(parent.cost.estimatedFinalCost, warrantyCost),
      directForecastFinalCost: addMoney(parent.cost.directForecastFinalCost, warrantyCost),
      fullForecastFinalCost: addMoney(parent.cost.fullForecastFinalCost, warrantyCost),
    },
    profit: parent.profit
      ? {
          ...parent.profit,
          actualProfit: subtractMoney(parent.profit.actualProfit, warrantyCost),
          estimatedProfit: subtractMoney(parent.profit.estimatedProfit, warrantyCost),
        }
      : parent.profit,
  };
}

export async function loadWarrantyCostsForParents(
  context: OrgContext,
  parentIds: readonly string[],
  loadFinancials: (projectId: string) => Promise<ProjectFinancials | null>,
): Promise<Map<string, MoneyValue>> {
  const map = new Map<string, MoneyValue>();
  if (parentIds.length === 0) return map;
  try {
    const rows = await context.db
      .select({
        projectId: warrantyIssues.projectId,
        workOrderId: warrantyIssues.workOrderId,
      })
      .from(warrantyIssues)
      .where(
        and(
          eq(warrantyIssues.organizationId, context.organizationId),
          inArray(warrantyIssues.projectId, [...parentIds]),
        ),
      );
    const byParent = new Map<string, string[]>();
    for (const row of rows) {
      if (!row.workOrderId) continue;
      const list = byParent.get(row.projectId) ?? [];
      list.push(row.workOrderId);
      byParent.set(row.projectId, list);
    }
    for (const [parentId, workOrderIds] of byParent) {
      let total: MoneyValue | null = null;
      for (const workOrderId of [...new Set(workOrderIds)]) {
        const financials = await loadFinancials(workOrderId);
        if (!financials) continue;
        total = total
          ? addMoney(total, financials.cost.actualCostToDate)
          : financials.cost.actualCostToDate;
      }
      if (total) map.set(parentId, total);
    }
  } catch {
    return map;
  }
  return map;
}
