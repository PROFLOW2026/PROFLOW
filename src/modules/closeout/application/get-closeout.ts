import { findProjectById, assertCanAccessProject } from '@/modules/projects';
import { listProjectWarrantyCoverages } from '@/modules/warranty';
import type { OrgContext } from '@/shared/auth/context';
import { NotFoundError } from '@/shared/errors';
import { hasPermission, assertPermission, assertSameOrganization } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { collectCloseoutReadiness } from './collect-readiness';
import { buildCloseoutFinancialSnapshot } from '../domain/snapshot';
import { isCloseoutEligibleWorkKind } from '../domain/close-rules';
import type {
  CloseoutEventRecord,
  CloseoutFinancialSnapshot,
  CloseoutPrivateWorksSummary,
  CloseoutRecord,
  ReadinessItem,
} from '../domain/types';
import { findCloseoutByProject, listCloseoutEvents } from '../data/closeout.repository';
import {
  findFinancialClose,
  listActivityPeriods,
  loadProjectLifecycleFields,
  type ActivityPeriodRecord,
  type FinancialCloseRecord,
} from '../data/lifecycle.repository';
import { getProjectCloseoutRequirementKeys } from './closeout-requirements';
import { getProject360Summary } from '@/modules/projects/application/get-project-360-summary';

export interface CloseoutWorkspace {
  readonly projectId: string;
  readonly projectName: string;
  readonly workKind: string;
  readonly projectStatus: string;
  readonly closeoutEligible: boolean;
  readonly closeout: CloseoutRecord | null;
  readonly items: readonly ReadinessItem[];
  readonly events: readonly CloseoutEventRecord[];
  readonly snapshot: CloseoutFinancialSnapshot | null;
  readonly canUpdate: boolean;
  readonly canReadProfit: boolean;
  /**
   * True when the project has at least one warranty coverage. Used to
   * show a non-blocking "setup warranty" prompt after project is closed.
   */
  readonly hasWarrantyCoverage: boolean;
  /**
   * Project completion date (actual_end_date). Used to pre-fill the
   * warranty start date when prompting setup after closeout.
   */
  readonly projectActualEndDate: string | null;
  readonly executionCompletedOn: string | null;
  readonly handedOverOn: string | null;
  readonly activityPeriods: readonly ActivityPeriodRecord[];
  readonly financialClose: FinancialCloseRecord | null;
  readonly canClose: boolean;
  readonly canReadPrivateWorks: boolean;
  readonly privateWorks: CloseoutPrivateWorksSummary | null;
  readonly warningItems: readonly ReadinessItem[];
  /** Template-driven closeout checklist keys (PM-002). */
  readonly templateRequirementKeys: readonly string[];
}

/**
 * Org project closeout workspace. Main and employee surfaces share this loader.
 * Contractor portal closeout stays on subcontract handover (`contractor-closeout`);
 * contractors do not hold org `projects.close` / `projects.read` on the owner close tab.
 */
export async function getCloseoutWorkspace(
  context: OrgContext,
  projectId: string,
): Promise<CloseoutWorkspace> {
  assertPermission(context, PERMISSIONS.PROJECTS_READ);
  await assertCanAccessProject(context, projectId);

  const project = await findProjectById(context.db, context.organizationId, projectId);
  if (!project) throw new NotFoundError('Project');
  assertSameOrganization(context, project, 'Project');

  const closeout = await findCloseoutByProject(context.db, context.organizationId, projectId);
  const templateRequirementKeys = await getProjectCloseoutRequirementKeys(context, projectId);
  const collected = await collectCloseoutReadiness(context, projectId);
  const events = closeout
    ? await listCloseoutEvents(context.db, context.organizationId, closeout.id)
    : [];

  const canReadProfit = hasPermission(context, PERMISSIONS.PROJECT_PROFIT_READ);
  let snapshot: CloseoutFinancialSnapshot | null = null;
  const storedSnapshot = closeout?.financialSnapshotJson;
  const storedLooksComplete =
    storedSnapshot &&
    typeof storedSnapshot === 'object' &&
    'actualCost' in storedSnapshot &&
    storedSnapshot.actualCost != null;
  if (storedLooksComplete) {
    snapshot = storedSnapshot as CloseoutFinancialSnapshot;
  } else if (collected.financials) {
    snapshot = buildCloseoutFinancialSnapshot(collected.financials, {
      canReadProfit,
      retentionHeld: collected.retentionHeld,
    });
  }

  // Non-blocking: check if warranty coverage already exists so we can
  // prompt the user to set it up if the project just closed.
  const lifecycleFields = await loadProjectLifecycleFields(
    context.db,
    context.organizationId,
    projectId,
  );
  const activityPeriods = await listActivityPeriods(context.db, context.organizationId, projectId);
  const financialClose = await findFinancialClose(context.db, context.organizationId, projectId);

  const canReadPrivateWorks = hasPermission(context, PERMISSIONS.PRIVATE_WORKS_READ);
  let privateWorks: CloseoutPrivateWorksSummary | null = null;
  if (canReadPrivateWorks) {
    try {
      const summary = await getProject360Summary(context, projectId);
      const pw = summary.money?.privateWorks;
      if (pw) {
        privateWorks = {
          agreedNet: pw.agreedNet.amount,
          billedNet: pw.billedNet.amount,
          collectedNet: pw.collectedNet.amount,
          openNet: pw.openNet.amount,
          currency: pw.agreedNet.currency,
        };
      }
    } catch (error) {
      throw error;
    }
  }

  const hasWarrantyCoverage = await (async () => {
    if (!hasPermission(context, PERMISSIONS.PROJECTS_READ)) return false;
    try {
      const coverages = await listProjectWarrantyCoverages(context, projectId);
      return coverages.coverages.length > 0;
    } catch {
      return false;
    }
  })();

  return {
    projectId: project.id,
    projectName: project.name,
    workKind: project.workKind,
    projectStatus: project.status,
    closeoutEligible: isCloseoutEligibleWorkKind(project.workKind),
    closeout,
    items: collected.items,
    events,
    snapshot,
    canUpdate: hasPermission(context, PERMISSIONS.PROJECTS_UPDATE),
    canClose: hasPermission(context, PERMISSIONS.PROJECTS_CLOSE),
    canReadProfit,
    hasWarrantyCoverage,
    projectActualEndDate: lifecycleFields.actualEndDate ?? project.actualEndDate ?? null,
    executionCompletedOn: lifecycleFields.executionCompletedOn,
    handedOverOn: lifecycleFields.handedOverOn,
    activityPeriods,
    financialClose,
    canReadPrivateWorks,
    privateWorks,
    warningItems: collected.items.filter((item) => item.severity === 'warning'),
    templateRequirementKeys,
  };
}

export { listCloseoutStatusesForProjects } from './list-closeout-statuses';
