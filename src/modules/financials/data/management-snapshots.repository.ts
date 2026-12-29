import { and, desc, eq } from 'drizzle-orm';
import { managementSnapshots } from '@drizzle/schema';
import type { DbExecutor } from '@/shared/db/types';
import { DomainRuleError } from '@/shared/errors';

export interface ManagementSnapshotRecord {
  readonly id: string;
  readonly kind: string;
  readonly periodKey: string;
  readonly version: number;
  readonly isOriginal: boolean;
  readonly reconstructed: boolean;
  readonly capturedAt: Date;
  readonly payload: unknown;
}

function redactPrivateWorksFromPayload(payload: unknown, canReadPrivateWorks: boolean): unknown {
  if (canReadPrivateWorks || payload == null || typeof payload !== 'object') return payload;
  if (!('privateWorksAgreedNet' in payload)) return payload;
  return { ...(payload as Record<string, unknown>), privateWorksAgreedNet: null };
}

export async function findLatestManagementSnapshot(
  db: DbExecutor,
  organizationId: string,
  kind: 'year_summary' | 'project_close' | 'month_close',
  periodKey: string,
  options?: { readonly canReadPrivateWorks?: boolean },
): Promise<ManagementSnapshotRecord | null> {
  try {
    const [row] = await db
      .select({
        id: managementSnapshots.id,
        kind: managementSnapshots.kind,
        periodKey: managementSnapshots.periodKey,
        version: managementSnapshots.version,
        isOriginal: managementSnapshots.isOriginal,
        reconstructed: managementSnapshots.reconstructed,
        capturedAt: managementSnapshots.capturedAt,
        payload: managementSnapshots.payload,
      })
      .from(managementSnapshots)
      .where(
        and(
          eq(managementSnapshots.organizationId, organizationId),
          eq(managementSnapshots.kind, kind),
          eq(managementSnapshots.periodKey, periodKey),
        ),
      )
      .orderBy(desc(managementSnapshots.version))
      .limit(1);
    if (!row) return null;
    return {
      ...row,
      payload: redactPrivateWorksFromPayload(row.payload, options?.canReadPrivateWorks === true),
    };
  } catch (error) {
    const code = (error as { code?: string }).code;
    const message = String((error as { message?: string }).message ?? '');
    if (code === '42P01' || /relation .+ does not exist/i.test(message)) {
      return null;
    }
    throw error;
  }
}

export async function insertManagementSnapshot(
  db: DbExecutor,
  input: {
    readonly organizationId: string;
    readonly kind: 'year_summary' | 'project_close' | 'month_close';
    readonly periodKey: string;
    readonly reconstructed: boolean;
    readonly capturedByUserId: string | null;
    readonly payload: unknown;
  },
): Promise<ManagementSnapshotRecord | null> {
  const latest = await findLatestManagementSnapshot(
    db,
    input.organizationId,
    input.kind,
    input.periodKey,
  );
  const version = (latest?.version ?? 0) + 1;
  try {
    const [row] = await db
      .insert(managementSnapshots)
      .values({
        organizationId: input.organizationId,
        kind: input.kind,
        periodKey: input.periodKey,
        version,
        isOriginal: version === 1,
        reconstructed: input.reconstructed,
        capturedByUserId: input.capturedByUserId,
        payload: input.payload ?? {},
      })
      .returning({
        id: managementSnapshots.id,
        kind: managementSnapshots.kind,
        periodKey: managementSnapshots.periodKey,
        version: managementSnapshots.version,
        isOriginal: managementSnapshots.isOriginal,
        reconstructed: managementSnapshots.reconstructed,
        capturedAt: managementSnapshots.capturedAt,
        payload: managementSnapshots.payload,
      });
    if (!row) {
      throw new DomainRuleError(
        'Management snapshot was not saved',
        'closeout.errors.lifecycleWriteFailed',
      );
    }
    return row;
  } catch (error) {
    if (error instanceof DomainRuleError) throw error;
    throw error;
  }
}
