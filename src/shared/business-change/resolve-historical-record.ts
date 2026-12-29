import type { OrgContext } from '@/shared/auth/context';
import { NotFoundError } from '@/shared/errors';
import { isOrganizationOwner } from './org-owner';

/** Rows that use `archivedAt` for soft archive (vendor, project, bill, employee, …). */
export type ArchivableRecord = {
  readonly archivedAt?: Date | string | null;
};

/**
 * Load by id for a historical correction (not routine pickers).
 * The organization owner may touch archived rows; everyone else gets NotFound.
 */
export function requireRecordForHistoricalCorrection<T extends ArchivableRecord>(
  context: OrgContext,
  record: T | null | undefined,
  label: string,
): T {
  if (!record) throw new NotFoundError(label);
  if (record.archivedAt != null && !isOrganizationOwner(context)) {
    throw new NotFoundError(label);
  }
  return record;
}

export type ClientHistoricalRecord = ArchivableRecord & {
  readonly status?: string;
};

export function requireClientForHistoricalCorrection<T extends ClientHistoricalRecord>(
  context: OrgContext,
  client: T | null | undefined,
): T {
  const label = 'Client';
  if (!client) throw new NotFoundError(label);
  if (!isOrganizationOwner(context)) {
    if (client.archivedAt != null || client.status === 'inactive') {
      throw new NotFoundError(label);
    }
  }
  return client;
}