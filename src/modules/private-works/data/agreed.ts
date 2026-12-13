import { and, eq, isNull, ne, sql } from 'drizzle-orm';
import { privateWorkValueEvents, privateWorks } from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';
import { money, type MoneyValue } from '@/shared/money';

function errorChain(error: unknown): string {
  const parts: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    parts.push(current.message);
    const code = (current as Error & { code?: string }).code;
    if (code) parts.push(code);
    current = current.cause;
  }
  return parts.join(' ').toLowerCase();
}

function missingPrivateWorksTable(error: unknown): boolean {
  const lower = errorChain(error);
  return lower.includes('42p01') || (lower.includes('private_work') && lower.includes('does not exist'));
}

/** Active agreed NET by project. Cancelled works are omitted. Missing table is an empty map. */
export async function loadPrivateWorkAgreedNetByProject(
  db: DbExecutor,
  organizationId: string,
): Promise<Map<string, MoneyValue>> {
  try {
    const rows = await db
      .select({
        projectId: privateWorks.projectId,
        currency: privateWorks.currency,
        amountNet: sql<string>`coalesce(sum(${privateWorkValueEvents.amountNet}), 0)::text`,
      })
      .from(privateWorks)
      .innerJoin(
        privateWorkValueEvents,
        and(
          eq(privateWorkValueEvents.privateWorkId, privateWorks.id),
          eq(privateWorkValueEvents.organizationId, privateWorks.organizationId),
        ),
      )
      .where(
        and(
          eq(privateWorks.organizationId, organizationId),
          isNull(privateWorks.archivedAt),
          ne(privateWorks.status, 'cancelled'),
        ),
      )
      .groupBy(privateWorks.projectId, privateWorks.currency);

    const map = new Map<string, MoneyValue>();
    for (const row of rows) {
      const currency = row.currency.trim().toUpperCase();
      const existing = map.get(row.projectId);
      if (existing && existing.currency !== currency) continue;
      map.set(row.projectId, money(row.amountNet, currency));
    }
    return map;
  } catch (error) {
    if (missingPrivateWorksTable(error)) return new Map();
    throw error;
  }
}

export async function loadPrivateWorkAgreedNet(
  db: DbExecutor,
  organizationId: string,
  projectId: string,
): Promise<MoneyValue | null> {
  const map = await loadPrivateWorkAgreedNetByProject(db, organizationId);
  return map.get(projectId) ?? null;
}
