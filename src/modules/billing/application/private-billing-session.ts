import { sql } from 'drizzle-orm';
import type { OrgContext } from '@/shared/auth/context';
import type { DbExecutor } from '@/shared/db/types';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';

const depthByExecutor = new WeakMap<object, number>();

export function canReadPrivateWorks(context: OrgContext): boolean {
  return hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ);
}

/**
 * Authenticated SQL hides private bills unless this transaction flag is on.
 * Nested calls keep the flag until the outermost call finishes, so a payment
 * void inside a bill void does not hide the bill halfway through.
 */
export async function withPrivateBillingVisible<T>(
  db: DbExecutor,
  enabled: boolean,
  fn: () => Promise<T>,
): Promise<T> {
  if (!enabled) return fn();
  const key = db as object;
  const current = depthByExecutor.get(key) ?? 0;
  if (current === 0) {
    await db.execute(sql`select set_config('app.include_private_works', 'on', true)`);
  }
  depthByExecutor.set(key, current + 1);
  try {
    return await fn();
  } finally {
    const next = (depthByExecutor.get(key) ?? 1) - 1;
    if (next <= 0) {
      depthByExecutor.delete(key);
      await db.execute(sql`select set_config('app.include_private_works', 'off', true)`);
    } else {
      depthByExecutor.set(key, next);
    }
  }
}
