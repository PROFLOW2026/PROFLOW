import type { OrgContext } from '@/shared/auth/context';

import { assertAnalysisAccess, internalActorFrom } from './access';
import { findApproval, listApprovalsForAnalysis } from '../data/takeoff.repository';
import { boqSchema, type RevisionBoqDiffRow, type TakeoffApprovalSummary } from '../domain/contracts';
import { TakeoffError } from '../domain/errors';
import { diffApprovedBoq } from '../domain/revision-boq-diff';

function boqFromApprovalSnapshot(snapshot: unknown) {
  const parsed = boqSchema.safeParse(snapshot);
  if (!parsed.success) throw new TakeoffError('not_found');
  return { ...parsed.data, state: 'approved' as const };
}

export async function listAnalysisApprovalsUseCase(
  context: OrgContext,
  analysisId: string,
): Promise<TakeoffApprovalSummary[]> {
  await assertAnalysisAccess(internalActorFrom(context), analysisId, 'view');
  const rows = await listApprovalsForAnalysis(context.db, context.organizationId, analysisId);
  const chronological = [...rows].sort((left, right) => left.approvedAt.getTime() - right.approvedAt.getTime());
  const indexById = new Map(chronological.map((row, index) => [row.id, index + 1]));
  return rows.map((row) => ({
    id: row.id,
    approvedAtIso: row.approvedAt.toISOString(),
    reopenedAtIso: row.reopenedAt?.toISOString() ?? null,
    ruleSetVersion: row.ruleSetVersion,
    sequence: indexById.get(row.id) ?? 1,
  }));
}

export async function compareApprovalBoqUseCase(
  context: OrgContext,
  analysisId: string,
  previousApprovalId: string,
  nextApprovalId: string,
): Promise<RevisionBoqDiffRow[]> {
  await assertAnalysisAccess(internalActorFrom(context), analysisId, 'view');
  if (previousApprovalId === nextApprovalId) return [];
  const [previousRow, nextRow] = await Promise.all([
    findApproval(context.db, context.organizationId, previousApprovalId),
    findApproval(context.db, context.organizationId, nextApprovalId),
  ]);
  if (!previousRow || !nextRow) throw new TakeoffError('not_found');
  if (previousRow.analysisId !== analysisId || nextRow.analysisId !== analysisId) {
    throw new TakeoffError('not_found');
  }
  const previous = boqFromApprovalSnapshot(previousRow.boqJson);
  const next = boqFromApprovalSnapshot(nextRow.boqJson);
  return diffApprovedBoq(previous, next);
}