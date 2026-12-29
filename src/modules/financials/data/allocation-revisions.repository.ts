import { and, desc, eq } from 'drizzle-orm';
import {
  generalCostAllocationRevisionLines,
  generalCostAllocationRevisions,
} from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';
import { DomainRuleError } from '@/shared/errors';

export interface AllocationRevisionRecord {
  readonly id: string;
  readonly yearMonth: string;
  readonly currency: string;
  readonly sourceGeneralCostMonthId: string;
  readonly revisionNumber: number;
  readonly reason: string;
  readonly poolAmount: string;
  readonly allocatedAmount: string;
  readonly unallocatableAmount: string;
  readonly createdAt: Date;
}

function isMissingRelation(error: unknown): boolean {
  const code = (error as { code?: string }).code;
  const message = String((error as { message?: string }).message ?? '');
  return code === '42P01' || /relation .+ does not exist/i.test(message);
}

export async function latestAllocationRevisionNumber(
  db: DbExecutor,
  organizationId: string,
  sourceGeneralCostMonthId: string,
): Promise<number> {
  try {
    const [row] = await db
      .select({ revisionNumber: generalCostAllocationRevisions.revisionNumber })
      .from(generalCostAllocationRevisions)
      .where(
        and(
          eq(generalCostAllocationRevisions.organizationId, organizationId),
          eq(generalCostAllocationRevisions.sourceGeneralCostMonthId, sourceGeneralCostMonthId),
        ),
      )
      .orderBy(desc(generalCostAllocationRevisions.revisionNumber))
      .limit(1);
    return row?.revisionNumber ?? 0;
  } catch (error) {
    if (isMissingRelation(error)) {
      throw new DomainRuleError(
        'Allocation revision storage is not available',
        'closeout.errors.lifecycleSchemaMissing',
      );
    }
    throw error;
  }
}

export async function insertAllocationRevision(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly yearMonth: string;
    readonly currency: string;
    readonly sourceGeneralCostMonthId: string;
    readonly revisionNumber: number;
    readonly reason: string;
    readonly createdByUserId: string | null;
    readonly poolAmount: string;
    readonly allocatedAmount: string;
    readonly unallocatableAmount: string;
    readonly triggerEntityType?: string | null;
    readonly triggerEntityId?: string | null;
    readonly lines: readonly {
      readonly projectId: string;
      readonly basisAmount: string;
      readonly sharePercent: string;
      readonly allocatedAmount: string;
    }[];
  },
): Promise<string> {
  const [inserted] = await db
    .insert(generalCostAllocationRevisions)
    .values({
      organizationId: input.organizationId,
      yearMonth: input.yearMonth,
      currency: input.currency.toUpperCase(),
      sourceGeneralCostMonthId: input.sourceGeneralCostMonthId,
      revisionNumber: input.revisionNumber,
      reason: input.reason,
      createdByUserId: input.createdByUserId,
      poolAmount: input.poolAmount,
      allocatedAmount: input.allocatedAmount,
      unallocatableAmount: input.unallocatableAmount,
      triggerEntityType: input.triggerEntityType ?? null,
      triggerEntityId: input.triggerEntityId ?? null,
    })
    .returning({ id: generalCostAllocationRevisions.id });
  if (!inserted) {
    throw new DomainRuleError(
      'Allocation revision was not saved',
      'closeout.errors.lifecycleWriteFailed',
    );
  }
  if (input.lines.length > 0) {
    await db.insert(generalCostAllocationRevisionLines).values(
      input.lines.map((line) => ({
        organizationId: input.organizationId,
        revisionId: inserted.id,
        projectId: line.projectId,
        basisAmount: line.basisAmount,
        sharePercent: line.sharePercent,
        allocatedAmount: line.allocatedAmount,
      })),
    );
  }
  return inserted.id;
}

export async function listAllocationRevisionLines(
  db: DbExecutor,
  organizationId: string,
  revisionId: string,
): Promise<
  readonly {
    readonly projectId: string;
    readonly basisAmount: string;
    readonly sharePercent: string;
    readonly allocatedAmount: string;
  }[]
> {
  try {
    return await db
      .select({
        projectId: generalCostAllocationRevisionLines.projectId,
        basisAmount: generalCostAllocationRevisionLines.basisAmount,
        sharePercent: generalCostAllocationRevisionLines.sharePercent,
        allocatedAmount: generalCostAllocationRevisionLines.allocatedAmount,
      })
      .from(generalCostAllocationRevisionLines)
      .where(
        and(
          eq(generalCostAllocationRevisionLines.organizationId, organizationId),
          eq(generalCostAllocationRevisionLines.revisionId, revisionId),
        ),
      );
  } catch (error) {
    if (isMissingRelation(error)) return [];
    throw error;
  }
}

export async function listAllocationRevisionsForMonth(
  db: DbExecutor,
  organizationId: string,
  yearMonth: string,
  currency: string,
): Promise<readonly AllocationRevisionRecord[]> {
  try {
    return await db
      .select({
        id: generalCostAllocationRevisions.id,
        yearMonth: generalCostAllocationRevisions.yearMonth,
        currency: generalCostAllocationRevisions.currency,
        sourceGeneralCostMonthId: generalCostAllocationRevisions.sourceGeneralCostMonthId,
        revisionNumber: generalCostAllocationRevisions.revisionNumber,
        reason: generalCostAllocationRevisions.reason,
        poolAmount: generalCostAllocationRevisions.poolAmount,
        allocatedAmount: generalCostAllocationRevisions.allocatedAmount,
        unallocatableAmount: generalCostAllocationRevisions.unallocatableAmount,
        createdAt: generalCostAllocationRevisions.createdAt,
      })
      .from(generalCostAllocationRevisions)
      .where(
        and(
          eq(generalCostAllocationRevisions.organizationId, organizationId),
          eq(generalCostAllocationRevisions.yearMonth, yearMonth),
          eq(generalCostAllocationRevisions.currency, currency.toUpperCase()),
        ),
      )
      .orderBy(desc(generalCostAllocationRevisions.revisionNumber));
  } catch (error) {
    if (isMissingRelation(error)) return [];
    throw error;
  }
}
