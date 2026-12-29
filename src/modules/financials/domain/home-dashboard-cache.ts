export const HOME_DASHBOARD_FINANCIAL_FAMILIES = [
  'finance_ar',
  'finance_ap',
  'expenses',
  'payroll',
  'attendance',
  'projects_budget',
] as const;

/** Bump when the cached dashboard payload shape changes so a deploy cannot reuse a stale row. */
export const HOME_DASHBOARD_PAYLOAD_VERSION = 'remaining-collect-v1';

const DASHBOARD_FINANCIAL_FAMILIES = new Set<string>(HOME_DASHBOARD_FINANCIAL_FAMILIES);

export function homeDashboardCacheTag(organizationId: string): string {
  return `home-dashboard:${organizationId}`;
}

export function auditTouchesHomeDashboard(families: readonly string[]): boolean {
  return families.some((family) => DASHBOARD_FINANCIAL_FAMILIES.has(family));
}

export function homeDashboardFinancialRevisionSqlList(): string {
  return HOME_DASHBOARD_FINANCIAL_FAMILIES.map((family) => `'${family}'`).join(', ');
}
