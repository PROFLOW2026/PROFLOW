import { describe, expect, it, vi } from 'vitest';
import { isolateCommandCenterWork } from '@/modules/command-center/data/isolate-collector';
import { runInNestedTransaction } from '@/shared/db/nested-transaction';
import type { OrgContext } from '@/shared/auth/context';

describe('runInNestedTransaction', () => {
  it('uses Drizzle nested transaction when already inside a transaction', async () => {
    const calls: string[] = [];
    const db = {
      rollback: true,
      transaction: async (fn: (tx: { nested: boolean }) => Promise<unknown>) => {
        calls.push('begin');
        try {
          return await fn({ nested: true });
        } catch (error) {
          calls.push('rollback');
          throw error;
        }
      },
    };

    await expect(
      runInNestedTransaction(db as never, async () => {
        throw Object.assign(new Error('recurring_financial_drafts_date_range'), { code: '23514' });
      }),
    ).rejects.toMatchObject({ code: '23514' });
    expect(calls).toEqual(['begin', 'rollback']);
  });

  it('runs as-is when the executor has no nested transaction', async () => {
    const db = {};
    await expect(runInNestedTransaction(db as never, async () => 'ok')).resolves.toBe('ok');
  });
});

describe('isolateCommandCenterWork', () => {
  it('keeps later collectors after a failed nested transaction', async () => {
    const calls: string[] = [];
    const db = {
      rollback: true,
      transaction: async (fn: (tx: { rollback: boolean }) => Promise<unknown>) => {
        calls.push('begin');
        try {
          return await fn(db);
        } catch (error) {
          calls.push('rollback');
          throw error;
        }
      },
    };
    const context = { db } as unknown as OrgContext;
    const items: string[] = [];
    let degraded = false;

    const collectors = [
      async () => {
        throw Object.assign(new Error('recurring_financial_drafts_date_range'), { code: '23514' });
      },
      async () => ['expense_due_today:ok'],
    ];

    for (const collect of collectors) {
      try {
        items.push(...(await isolateCommandCenterWork(context, () => collect())));
      } catch (error) {
        degraded = true;
        expect((error as { code?: string }).code).toBe('23514');
      }
    }

    expect(degraded).toBe(true);
    expect(items).toEqual(['expense_due_today:ok']);
    expect(calls.filter((call) => call === 'rollback')).toHaveLength(1);
  });

  it('passes the nested executor into the collector callback', async () => {
    const nested = { nested: true };
    const db = {
      rollback: true,
      transaction: async (fn: (tx: typeof nested) => Promise<unknown>) => fn(nested),
    };
    const context = { db, organizationId: 'org-1' } as unknown as OrgContext;
    const seen = vi.fn();
    await isolateCommandCenterWork(context, async (isolated) => {
      seen(isolated.db);
      return [];
    });
    expect(seen).toHaveBeenCalledWith(nested);
  });
});
