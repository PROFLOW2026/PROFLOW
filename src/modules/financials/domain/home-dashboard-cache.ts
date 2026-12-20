const DASHBOARD_FINANCIAL_FAMILIES = new Set([
  'finance_ar',
  'finance_ap',
  'expenses',
  'payroll',
  'attendance',
  'projects_budget',
]);

export function homeDashboardCacheTag(organizationId: string): string {
  return `home-dashboard:${organizationId}`;
}

export function auditTouchesHomeDashboard(families: readonly string[]): boolean {
  return families.some((family) => DASHBOARD_FINANCIAL_FAMILIES.has(family));
}
