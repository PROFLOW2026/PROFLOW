import 'server-only';

import type { OrgContext } from '@/shared/auth/context';
import { todayInTimeZone } from '@/shared/dates';
import { addMoney, fromNumericString, zeroMoney, type MoneyValue } from '@/shared/money';
import { findProjectById } from '@/modules/projects';
import { loadExpenseContributionsForProjectsInYearMonths } from '../data/expenses.repository';

export interface ProjectYearSlice {
  readonly year: number;
  readonly recognizedExpenseNet: MoneyValue;
}

export async function loadProjectYearSlices(
  context: OrgContext,
  projectId: string,
): Promise<readonly ProjectYearSlice[]> {
  const project = await findProjectById(context.db, context.organizationId, projectId);
  if (!project) return [];
  const today = todayInTimeZone(context.organization.timezone);
  const startYear = Number((project.startDate ?? today).slice(0, 4));
  const endYear = Number((project.actualEndDate ?? today).slice(0, 4));
  const years: number[] = [];
  for (let year = startYear; year <= Math.max(startYear, endYear, Number(today.slice(0, 4))); year += 1) {
    years.push(year);
  }
  const yearMonths = years.flatMap((year) =>
    Array.from({ length: 12 }, (_, index) => `${year}-${String(index + 1).padStart(2, '0')}`),
  );
  const byMonth = await loadExpenseContributionsForProjectsInYearMonths(
    context.db,
    context.organizationId,
    [projectId],
    yearMonths,
  );
  const currency = context.organization.baseCurrency.toUpperCase();
  return years.map((year) => {
    let total = zeroMoney(currency);
    for (let month = 1; month <= 12; month += 1) {
      const key = `${year}-${String(month).padStart(2, '0')}`;
      for (const row of byMonth.get(key) ?? []) {
        if ((row.currency ?? currency).toUpperCase() !== currency) continue;
        total = addMoney(total, fromNumericString(row.amount, currency) ?? zeroMoney(currency));
      }
    }
    return { year, recognizedExpenseNet: total };
  });
}
