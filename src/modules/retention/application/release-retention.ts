import { AUDIT_ACTIONS, recordAuditEvent } from '@/shared/audit';
import type { OrgContext } from '@/shared/auth/context';
import {
  businessDate,
  compareBusinessDates,
  todayInTimeZone,
  type BusinessDate,
} from '@/shared/dates';
import { DomainRuleError, NotFoundError, ValidationError } from '@/shared/errors';
import { money, toNumericString } from '@/shared/money';
import { requireRecordForHistoricalCorrection } from '@/shared/business-change/resolve-historical-record';
import { isOrganizationOwner } from '@/shared/business-change/org-owner';
import { assertClosedMonthSourceEdit } from '@/shared/business-change/assert-owner-retroactive';
import { assertMonthOpenForRewrite, yearMonthFromBusinessDate } from '@/modules/month-close';
import { assertPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { findApBillById, isRecognizedVendorBillStatus } from '@/modules/ap';
import { getBillingRecord } from '@/modules/billing';
import {
  findRetentionReleaseById,
  insertRetentionRelease,
  listRetentionReleasesForSource,
  voidRetentionReleaseRow,
  type RetentionReleaseRow,
} from '../data/retention.repository';
import { assertRetentionRelease, retentionErrorKey, type RetentionSide } from '../domain/retention';
import {
  releaseRetentionSchema,
  voidRetentionReleaseSchema,
  type ReleaseRetentionInput,
  type VoidRetentionReleaseInput,
} from '../validation/schemas';

function assertReleaseNotFuture(
  context: OrgContext,
  releasedOn: BusinessDate,
  side: RetentionSide,
): void {
  const orgToday = todayInTimeZone(context.organization.timezone);
  if (compareBusinessDates(releasedOn, orgToday) > 0) {
    throw new DomainRuleError(
      'Release date cannot be in the future',
      retentionErrorKey(side, 'retentionReleaseDateFuture'),
    );
  }
}

export async function listVendorBillRetentionReleases(
  context: OrgContext,
  billId: string,
): Promise<readonly RetentionReleaseRow[]> {
  assertPermission(context, PERMISSIONS.AP_READ);
  requireRecordForHistoricalCorrection(
    context,
    await findApBillById(context.db, context.organizationId, billId),
    'AP bill',
  );
  return listRetentionReleasesForSource(context.db, context.organizationId, 'vendor_bill', billId);
}

export async function listBillingRetentionReleases(
  context: OrgContext,
  billingRecordId: string,
): Promise<readonly RetentionReleaseRow[]> {
  assertPermission(context, PERMISSIONS.BILLING_READ);
  await getBillingRecord(context, billingRecordId);
  return listRetentionReleasesForSource(
    context.db,
    context.organizationId,
    'billing_record',
    billingRecordId,
  );
}

export async function releaseVendorBillRetention(
  context: OrgContext,
  raw: ReleaseRetentionInput,
): Promise<RetentionReleaseRow> {
  assertPermission(context, PERMISSIONS.AP_MANAGE);

  const parsed = releaseRetentionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  const input = parsed.data;
  const bill = requireRecordForHistoricalCorrection(
    context,
    await findApBillById(context.db, context.organizationId, input.sourceId),
    'AP bill',
  );

  const amount = money(input.amount, bill.currency);
  assertRetentionRelease({
    side: 'ap',
    sourcePosted: isRecognizedVendorBillStatus(bill.status),
    heldRemaining: money(bill.retentionHeldRemaining, bill.currency),
    amount,
  });

  const releasedOn = businessDate(input.releasedOn);
  assertReleaseNotFuture(context, releasedOn, 'ap');
  const row = await insertRetentionRelease(context.db, {
    organizationId: context.organizationId,
    side: 'ap',
    sourceType: 'vendor_bill',
    sourceId: bill.id,
    amount: toNumericString(amount),
    currency: bill.currency,
    releasedOn,
    notes: input.notes?.trim() || null,
    createdByUserId: context.userId,
  });

  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.RETENTION_RELEASED,
    entityType: 'retention_release',
    entityId: row.id,
    after: {
      side: 'ap',
      sourceType: 'vendor_bill',
      sourceId: bill.id,
      amount: row.amount,
      currency: row.currency,
      affectsActual: false,
    },
  });

  return row;
}

export async function releaseBillingRecordRetention(
  context: OrgContext,
  raw: ReleaseRetentionInput,
): Promise<RetentionReleaseRow> {
  assertPermission(context, PERMISSIONS.BILLING_MANAGE);

  const parsed = releaseRetentionSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  const input = parsed.data;
  const record = await getBillingRecord(context, input.sourceId);
  if (record.kind === 'credit_note') {
    throw new DomainRuleError(
      'Retention cannot be released on a credit note',
      'billing.errors.retentionNotReleasable',
    );
  }

  const currency = record.totalAmount.currency;
  const held = record.retentionHeldRemaining ?? money('0', currency);
  const amount = money(input.amount, currency);
  assertRetentionRelease({
    side: 'ar',
    sourcePosted: record.status === 'finalized',
    heldRemaining: held,
    amount,
  });

  const releasedOn = businessDate(input.releasedOn);
  assertReleaseNotFuture(context, releasedOn, 'ar');
  const row = await insertRetentionRelease(context.db, {
    organizationId: context.organizationId,
    side: 'ar',
    sourceType: 'billing_record',
    sourceId: record.id,
    amount: toNumericString(amount),
    currency,
    releasedOn,
    notes: input.notes?.trim() || null,
    createdByUserId: context.userId,
  });

  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.RETENTION_RELEASED,
    entityType: 'retention_release',
    entityId: row.id,
    after: {
      side: 'ar',
      sourceType: 'billing_record',
      sourceId: record.id,
      amount: row.amount,
      currency: row.currency,
      kind: record.kind,
      affectsInvoiced: false,
    },
  });

  return row;
}

export async function voidRetentionRelease(
  context: OrgContext,
  raw: VoidRetentionReleaseInput,
): Promise<RetentionReleaseRow> {
  if (!isOrganizationOwner(context)) {
    throw new DomainRuleError(
      'Only the organization owner can correct a retention release',
      'billing.errors.ownerOnly',
    );
  }

  const parsed = voidRetentionReleaseSchema.safeParse(raw);
  if (!parsed.success) {
    throw new ValidationError(
      parsed.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }

  const existing = await findRetentionReleaseById(
    context.db,
    context.organizationId,
    parsed.data.releaseId,
  );
  if (!existing || existing.sourceId !== parsed.data.sourceId) {
    throw new NotFoundError('Retention release');
  }
  if (existing.voidedAt) {
    throw new DomainRuleError(
      'This retention release was already corrected',
      'billing.errors.retentionReleaseAlreadyVoided',
    );
  }

  if (existing.side === 'ap') {
    assertPermission(context, PERMISSIONS.AP_MANAGE);
    requireRecordForHistoricalCorrection(
      context,
      await findApBillById(context.db, context.organizationId, existing.sourceId),
      'AP bill',
    );
  } else {
    assertPermission(context, PERMISSIONS.BILLING_MANAGE);
    await getBillingRecord(context, existing.sourceId);
  }

  await assertClosedMonthSourceEdit(
    context,
    yearMonthFromBusinessDate(existing.releasedOn),
    parsed.data.changeAcknowledged,
    existing.side === 'ap' ? 'ap.errors.confirmRequired' : 'billing.errors.confirmRequired',
  );
  await assertMonthOpenForRewrite(
    context,
    yearMonthFromBusinessDate(existing.releasedOn),
    parsed.data.changeAcknowledged,
  );

  const row = await voidRetentionReleaseRow(
    context.db,
    context.organizationId,
    existing.id,
    parsed.data.voidReason?.trim() || null,
  );

  await recordAuditEvent(context, {
    action: AUDIT_ACTIONS.RETENTION_RELEASE_VOIDED,
    entityType: 'retention_release',
    entityId: row.id,
    before: {
      amount: existing.amount,
      releasedOn: existing.releasedOn,
      voidedAt: null,
    },
    after: {
      amount: row.amount,
      releasedOn: row.releasedOn,
      voidedAt: row.voidedAt?.toISOString() ?? null,
      voidReason: row.voidReason,
      restoredHeld: true,
    },
  });

  return row;
}
