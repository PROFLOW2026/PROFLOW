import { describe, expect, it } from 'vitest';
import type { OrgContext } from '@/shared/auth/context';
import { NotFoundError } from '@/shared/errors';
import {
  requireClientForHistoricalCorrection,
  requireRecordForHistoricalCorrection,
} from '@/shared/business-change/resolve-historical-record';

const ownerContext = { roleKeys: ['owner'] } as unknown as OrgContext;
const memberContext = { roleKeys: ['finance'] } as unknown as OrgContext;

describe('requireRecordForHistoricalCorrection', () => {
  it('lets the owner resolve an archived row', () => {
    const row = { id: '1', archivedAt: new Date() };
    expect(requireRecordForHistoricalCorrection(ownerContext, row, 'Vendor')).toBe(row);
  });

  it('hides archived rows from non-owners', () => {
    const row = { id: '1', archivedAt: new Date() };
    expect(() => requireRecordForHistoricalCorrection(memberContext, row, 'Vendor')).toThrow(
      NotFoundError,
    );
  });

  it('returns active rows for non-owners', () => {
    const row = { id: '1', archivedAt: null };
    expect(requireRecordForHistoricalCorrection(memberContext, row, 'Vendor')).toBe(row);
  });
});

describe('requireClientForHistoricalCorrection', () => {
  it('lets the owner resolve an inactive client', () => {
    const client = { id: '1', status: 'inactive' as const, archivedAt: null };
    expect(requireClientForHistoricalCorrection(ownerContext, client)).toBe(client);
  });

  it('hides inactive clients from non-owners', () => {
    const client = { id: '1', status: 'inactive' as const, archivedAt: null };
    expect(() => requireClientForHistoricalCorrection(memberContext, client)).toThrow(NotFoundError);
  });
});