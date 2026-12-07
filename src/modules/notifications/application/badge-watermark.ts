import { AsyncLocalStorage } from 'node:async_hooks';
import type { OrgContext } from '@/shared/auth/context';
import type { DbExecutor } from '@/shared/db/types';
import type { NotificationSourceFamily } from '../domain/badge-sync';
import {
  bumpNotificationWatermark,
  markNotificationWatermarkDirty,
} from '../data/badge-sync.repository';

export interface WatermarkRepair {
  readonly organizationId: string;
  readonly family: NotificationSourceFamily;
}

const repairs = new AsyncLocalStorage<{ items: WatermarkRepair[] }>();
const bumpedByTransaction = new WeakMap<object, Set<string>>();

export function runNotificationRepairScope<T>(
  bag: WatermarkRepair[],
  fn: () => Promise<T>,
): Promise<T> {
  return repairs.run({ items: bag }, fn);
}

/**
 * One family epoch bump in the business transaction. A failed bump does not
 * roll back the business write. Two later attempts, then dirty_at, happen
 * after that transaction commits when a repair scope is open.
 */
export async function noteNotificationSourceFamily(
  db: DbExecutor,
  organizationId: string,
  family: NotificationSourceFamily,
): Promise<void> {
  const transaction = db as object;
  let seen = bumpedByTransaction.get(transaction);
  if (!seen) {
    seen = new Set();
    bumpedByTransaction.set(transaction, seen);
  }
  const key = `${organizationId}:${family}`;
  if (seen.has(key)) return;
  seen.add(key);
  const store = repairs.getStore();
  try {
    await bumpNotificationWatermark(db, organizationId, family);
    return;
  } catch {
    // The savepoint closed. The business transaction is still usable.
  }
  const bag = store;
  if (bag) {
    bag.items.push({ organizationId, family });
    return;
  }
  await repairWatermarkInline(db, organizationId, family);
}

async function repairWatermarkInline(
  db: DbExecutor,
  organizationId: string,
  family: NotificationSourceFamily,
): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await bumpNotificationWatermark(db, organizationId, family);
      return;
    } catch {
      // Try once more in this request, then mark the family dirty.
    }
  }
  try {
    await markNotificationWatermarkDirty(db, organizationId, family);
  } catch {
    // Nothing is stored. Command Center stays as last written until valid_until.
  }
}

export async function flushNotificationWatermarkRepairs(
  userId: string,
  pending: readonly WatermarkRepair[],
): Promise<void> {
  if (pending.length === 0) return;
  const { withUserContext } = await import('@/shared/db/client');
  try {
    await withUserContext(userId, async (db) => {
      for (const repair of pending) {
        await repairWatermarkInline(db, repair.organizationId, repair.family);
      }
    });
  } catch {
    // The business write already committed. A missed dirty mark expires at valid_until.
  }
}

export async function noteNotificationSourceFamilyFromContext(
  context: OrgContext,
  family: NotificationSourceFamily,
): Promise<void> {
  await noteNotificationSourceFamily(context.db, context.organizationId, family);
}
