import { cache } from 'react';
import { listCloseoutStatusesForProjects } from '@/modules/closeout/application/list-closeout-statuses';
import {
  assembleProjectDetail,
  countProjectActiveWorkPackages,
  findProjectById,
  getProjectDetailChrome,
  getProjectDetailStructure,
  type ProjectDetail,
} from '@/modules/projects/application/get-project-detail';
import { getBusinessProfileKeyForOrg } from '@/modules/tenancy/application/read-business-profile-key';
import { withOrgContext, withProjectOrgContext } from '@/shared/auth/session';
import type { OrgContext } from '@/shared/auth/context';

/** Load project detail inside an existing org context (one transaction). */
export async function loadProjectDetailInContext(
  context: OrgContext,
  projectId: string,
  includeStructure: boolean,
): Promise<ProjectDetail> {
  if (includeStructure) {
    const chrome = await getProjectDetailChrome(context, projectId);
    const structure = await getProjectDetailStructure(context, projectId);
    return assembleProjectDetail(chrome, structure);
  }

  const chrome = await getProjectDetailChrome(context, projectId);
  const activeCount = await countProjectActiveWorkPackages(context, projectId);
  return assembleProjectDetail(chrome, {
    workPackages: [],
    phases: [],
    milestones: [],
    activeCount,
  });
}

/** Name + document number for operational project shells (no contract/financial chrome). */
export const loadProjectLayoutIdentity = cache(async (projectId: string) =>
  withProjectOrgContext(projectId, async (context) => {
    const project = await findProjectById(context.db, context.organizationId, projectId);
    if (!project) return null;
    return {
      name: project.name,
      documentNumber: project.documentNumber ?? '',
      workKind: project.workKind,
      status: project.status,
      experienceProfile: project.experienceProfile,
    };
  }).catch(() => null),
);

/** Lightweight project row for module-tab soft-nav (skips contract/events chrome). */
export const loadProjectTabMeta = cache(async (projectId: string) =>
  withProjectOrgContext(projectId, async (context) => {
    const project = await findProjectById(context.db, context.organizationId, projectId);
    if (!project) return null;
    return {
      workKind: project.workKind,
      experienceProfile: project.experienceProfile,
    };
  }).catch(() => null),
);

/**
 * Request-scoped project detail for layout, page, and metadata.
 *
 * Chrome and structure share one RLS transaction. Opening them as two
 * parallel pool checkouts filled `DATABASE_POOL_MAX=5` on a single project
 * screen together with layout, bell, and page work.
 */

/** Shared with layout + page so profile-aware tabs do not double-hit settings. */
export const loadOrgBusinessProfileKey = cache(async () =>
  withOrgContext((context) =>
    getBusinessProfileKeyForOrg(context.db, context.organizationId),
  ).catch(() => null),
);

/** Dedupes closeout status between project layout and overview tab. */
export const loadProjectCloseoutStatus = cache(async (projectId: string) =>
  withProjectOrgContext(projectId, async (context) => {
    const project = await findProjectById(context.db, context.organizationId, projectId);
    if (!project || project.status === 'completed') return null;
    const rows = await listCloseoutStatusesForProjects(context, [projectId]);
    return rows.find((row) => row.projectId === projectId)?.status ?? null;
  }),
);

export const loadProjectDetail = cache(
  async (projectId: string, includeStructure: boolean): Promise<ProjectDetail> =>
    withProjectOrgContext(projectId, (context) =>
      loadProjectDetailInContext(context, projectId, includeStructure),
    ),
);
