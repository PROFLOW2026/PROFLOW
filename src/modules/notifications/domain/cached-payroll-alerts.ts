/**
 * A fresh badge snapshot can still omit a payroll alert that was created after
 * the snapshot was written. Due unpaid rows must be present in the cached items.
 */

export function cachedPayrollAlertsMissDueRows(
  cachedItems: readonly { readonly sourceType?: string; readonly sourceId?: string }[],
  dueUnpaidIds: readonly string[],
): boolean {
  if (dueUnpaidIds.length === 0) return false;
  const cached = new Set<string>();
  for (const item of cachedItems) {
    if (!item.sourceType?.startsWith('payroll_') || !item.sourceId) continue;
    cached.add(item.sourceId);
  }
  return dueUnpaidIds.some((id) => !cached.has(id));
}
