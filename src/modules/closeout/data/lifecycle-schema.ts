/**
 * Runtime probes for migration 0229 project lifecycle tables/columns.
 */

import { sql } from 'drizzle-orm';
import type { DbExecutor } from '@/shared/db/types';
import { sqlFirstRow } from '@/modules/financials';
import { DomainRuleError } from '@/shared/errors';

export const CLOSEOUT_ERROR_LIFECYCLE_SCHEMA_MISSING = 'closeout.errors.lifecycleSchemaMissing';

let cachedActivityTable: boolean | null = null;
let cachedFinancialCloseTable: boolean | null = null;
let cachedExecutionColumns: boolean | null = null;
let probeActivity: Promise<boolean> | null = null;
let probeFinancial: Promise<boolean> | null = null;
let probeColumns: Promise<boolean> | null = null;

function isTestRuntime(): boolean {
  return process.env.NODE_ENV === 'test' || process.env.VITEST === 'true';
}

let testActivityTable: boolean | undefined;
let testFinancialTable: boolean | undefined;
let testExecutionColumns: boolean | undefined;

export function setProjectLifecycleSchemaReadyForTests(input: {
  readonly activityPeriods?: boolean;
  readonly financialClose?: boolean;
  readonly executionColumns?: boolean;
}): void {
  if (!isTestRuntime()) {
    throw new Error('setProjectLifecycleSchemaReadyForTests is test-only');
  }
  if (input.activityPeriods !== undefined) {
    testActivityTable = input.activityPeriods;
    cachedActivityTable = input.activityPeriods;
    probeActivity = null;
  }
  if (input.financialClose !== undefined) {
    testFinancialTable = input.financialClose;
    cachedFinancialCloseTable = input.financialClose;
    probeFinancial = null;
  }
  if (input.executionColumns !== undefined) {
    testExecutionColumns = input.executionColumns;
    cachedExecutionColumns = input.executionColumns;
    probeColumns = null;
  }
}

async function tableExists(db: DbExecutor, tableName: string): Promise<boolean> {
  try {
    const row = sqlFirstRow<{ present: boolean }>(
      await db.execute(sql`
        select exists (
          select 1
          from information_schema.tables
          where table_schema = 'public'
            and table_name = ${tableName}
        ) as present
      `),
    );
    return Boolean(row?.present);
  } catch {
    return false;
  }
}

async function columnExists(db: DbExecutor, tableName: string, columnName: string): Promise<boolean> {
  try {
    const row = sqlFirstRow<{ present: boolean }>(
      await db.execute(sql`
        select exists (
          select 1
          from information_schema.columns
          where table_schema = 'public'
            and table_name = ${tableName}
            and column_name = ${columnName}
        ) as present
      `),
    );
    return Boolean(row?.present);
  } catch {
    return false;
  }
}

export async function isProjectActivityPeriodsReady(db: DbExecutor): Promise<boolean> {
  if (testActivityTable !== undefined) return testActivityTable;
  if (cachedActivityTable !== null) return cachedActivityTable;
  if (!probeActivity) {
    probeActivity = tableExists(db, 'project_activity_periods').then((ready) => {
      cachedActivityTable = ready;
      return ready;
    });
  }
  return probeActivity;
}

export async function isProjectFinancialCloseReady(db: DbExecutor): Promise<boolean> {
  if (testFinancialTable !== undefined) return testFinancialTable;
  if (cachedFinancialCloseTable !== null) return cachedFinancialCloseTable;
  if (!probeFinancial) {
    probeFinancial = tableExists(db, 'project_financial_close').then((ready) => {
      cachedFinancialCloseTable = ready;
      return ready;
    });
  }
  return probeFinancial;
}

export async function isProjectExecutionColumnsReady(db: DbExecutor): Promise<boolean> {
  if (testExecutionColumns !== undefined) return testExecutionColumns;
  if (cachedExecutionColumns !== null) return cachedExecutionColumns;
  if (!probeColumns) {
    probeColumns = columnExists(db, 'projects', 'execution_completed_on').then((ready) => {
      cachedExecutionColumns = ready;
      return ready;
    });
  }
  return probeColumns;
}

export async function assertProjectActivityPeriodsReady(db: DbExecutor): Promise<void> {
  if (await isProjectActivityPeriodsReady(db)) return;
  throw new DomainRuleError(
    'Project activity period storage is not available',
    CLOSEOUT_ERROR_LIFECYCLE_SCHEMA_MISSING,
  );
}

export async function assertProjectFinancialCloseReady(db: DbExecutor): Promise<void> {
  if (await isProjectFinancialCloseReady(db)) return;
  throw new DomainRuleError(
    'Project financial close storage is not available',
    CLOSEOUT_ERROR_LIFECYCLE_SCHEMA_MISSING,
  );
}

export async function assertProjectExecutionColumnsReady(db: DbExecutor): Promise<void> {
  if (await isProjectExecutionColumnsReady(db)) return;
  throw new DomainRuleError(
    'Project execution date columns are not available',
    CLOSEOUT_ERROR_LIFECYCLE_SCHEMA_MISSING,
  );
}

export function isMissingLifecycleDbError(error: unknown): boolean {
  const code = (error as { code?: string }).code;
  const message = String((error as { message?: string }).message ?? '');
  return (
    code === '42P01' ||
    code === '42703' ||
    /relation .+ does not exist/i.test(message) ||
    /column .+ does not exist/i.test(message)
  );
}