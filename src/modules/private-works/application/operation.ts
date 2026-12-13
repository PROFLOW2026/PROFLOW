import { and, eq } from 'drizzle-orm';
import { privateWorkOperations } from '@drizzle/schema';
import type { OrgContext } from '@/shared/auth/context';
import { withTransaction } from '@/shared/db/client';
import { DomainRuleError } from '@/shared/errors';

export type PrivateWorkOperationKind = 'receipt' | 'bill' | 'collect' | 'credit' | 'create' | 'adjust';

export interface ClaimedPrivateWorkOperation {
  readonly privateWorkId: string | null;
  readonly billingRecordId: string | null;
  readonly paymentId: string | null;
}

const OPERATION_KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseOperationKey(value: string): string {
  const key = value.trim();
  if (!OPERATION_KEY.test(key)) {
    throw new DomainRuleError('An operation key is required', 'privateWorks.errors.operationKey');
  }
  return key;
}

function isUniqueViolation(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current; depth += 1) {
    if (typeof current === 'object' && (current as { code?: string }).code === '23505') return true;
    current = current instanceof Error ? current.cause : undefined;
  }
  return false;
}

/**
 * Claims the save key before any bill or payment is written.
 * A concurrent request with the same key waits, then receives the first result.
 * The claim sits in the same transaction as the money, so a failed receipt rolls it back.
 */
export async function claimPrivateWorkOperation(
  context: OrgContext,
  input: { operationKey: string; kind: PrivateWorkOperationKind; privateWorkId?: string | null },
): Promise<ClaimedPrivateWorkOperation | null> {
  const operationKey = parseOperationKey(input.operationKey);
  try {
    await withTransaction(context.db, async (tx) => {
      await tx.insert(privateWorkOperations).values({
        organizationId: context.organizationId,
        operationKey,
        kind: input.kind,
        privateWorkId: input.privateWorkId ?? null,
      });
    });
    return null;
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const [row] = await context.db
      .select({
        kind: privateWorkOperations.kind,
        privateWorkId: privateWorkOperations.privateWorkId,
        billingRecordId: privateWorkOperations.billingRecordId,
        paymentId: privateWorkOperations.paymentId,
      })
      .from(privateWorkOperations)
      .where(
        and(
          eq(privateWorkOperations.organizationId, context.organizationId),
          eq(privateWorkOperations.operationKey, operationKey),
        ),
      )
      .limit(1);
    if (!row || row.kind !== input.kind) {
      throw new DomainRuleError('This operation key was already used', 'privateWorks.errors.operationKey');
    }
    return {
      privateWorkId: row.privateWorkId,
      billingRecordId: row.billingRecordId,
      paymentId: row.paymentId,
    };
  }
}

export async function finishPrivateWorkOperation(
  context: OrgContext,
  operationKey: string,
  result: { privateWorkId?: string | null; billingRecordId?: string | null; paymentId?: string | null },
): Promise<void> {
  const key = parseOperationKey(operationKey);
  await context.db
    .update(privateWorkOperations)
    .set({
      ...(result.privateWorkId !== undefined ? { privateWorkId: result.privateWorkId } : {}),
      ...(result.billingRecordId !== undefined ? { billingRecordId: result.billingRecordId } : {}),
      ...(result.paymentId !== undefined ? { paymentId: result.paymentId } : {}),
    })
    .where(
      and(eq(privateWorkOperations.organizationId, context.organizationId), eq(privateWorkOperations.operationKey, key)),
    );
}
