import { sql } from 'drizzle-orm';
import { AUDIT_ACTIONS, recordAuditEvent } from '@/shared/audit';
import type { OrgContext } from '@/shared/auth/context';
import { withTransaction } from '@/shared/db';
import { NotFoundError } from '@/shared/errors';
import { assertPermission, assertSameOrganization } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { assertCanAccessProject, findProjectById } from '@/modules/projects';
import { collectCloseoutReadiness } from './collect-readiness';
import { parseOrThrow } from './parse';
import {
  completeProjectExecution,
  correctCloseoutDates,
  financiallyCloseProject,
  recordProjectHandover,
  reopenProjectExecution,
} from './project-lifecycle';
import {
  assertCanMarkReady,
  assertCloseoutEligibleWorkKind,
} from '../domain/close-rules';
import { findCloseoutByProject } from '../data/closeout.repository';
import {
  markCloseoutReadySchema,
  startCloseoutSchema,
  type CloseProjectInput,
  type MarkCloseoutReadyInput,
  type ReopenProjectInput,
  type StartCloseoutInput,
} from '../validation/schemas';

async function loadProject(context: OrgContext, projectId: string) {
  const project = await findProjectById(context.db, context.organizationId, projectId);
  if (!project) throw new NotFoundError('Project');
  assertSameOrganization(context, project, 'Project');
  await assertCanAccessProject(context, projectId);
  return project;
}

export async function startCloseout(context: OrgContext, raw: StartCloseoutInput) {
  assertPermission(context, PERMISSIONS.PROJECTS_UPDATE);
  const input = parseOrThrow(startCloseoutSchema.safeParse(raw));
  const project = await loadProject(context, input.projectId);
  assertCloseoutEligibleWorkKind(project.workKind);

  return withTransaction(context.db, async (tx) => {
    const txContext = { ...context, db: tx };
    await tx.execute(sql`
      SELECT app.start_project_closeout(
        ${context.organizationId}::uuid,
        ${project.id}::uuid
      )
    `);
    const closeout = await findCloseoutByProject(tx, context.organizationId, project.id);
    if (!closeout) throw new NotFoundError('Closeout');
    await recordAuditEvent(txContext, {
      action: AUDIT_ACTIONS.CLOSEOUT_STARTED,
      entityType: 'project_closeout',
      entityId: closeout.id,
      after: { projectId: project.id, status: closeout.status },
    });
    return closeout;
  });
}

export async function markCloseoutReady(context: OrgContext, raw: MarkCloseoutReadyInput) {
  assertPermission(context, PERMISSIONS.PROJECTS_UPDATE);
  const input = parseOrThrow(markCloseoutReadySchema.safeParse(raw));
  const project = await loadProject(context, input.projectId);
  const collected = await collectCloseoutReadiness(context, project.id);
  const existing = await findCloseoutByProject(context.db, context.organizationId, project.id);
  assertCanMarkReady({
    workKind: project.workKind,
    projectStatus: project.status,
    closeoutStatus: existing?.status ?? null,
    items: collected.items,
  });

  return withTransaction(context.db, async (tx) => {
    const txContext = { ...context, db: tx };
    await tx.execute(sql`
      SELECT app.mark_project_closeout_ready(
        ${context.organizationId}::uuid,
        ${project.id}::uuid
      )
    `);
    const closeout = await findCloseoutByProject(tx, context.organizationId, project.id);
    if (!closeout) throw new NotFoundError('Closeout');
    await recordAuditEvent(txContext, {
      action: AUDIT_ACTIONS.CLOSEOUT_MARKED_READY,
      entityType: 'project_closeout',
      entityId: closeout.id,
      after: { projectId: project.id, status: 'ready' },
    });
    return closeout;
  });
}

/** Operational / execution close with owner-chosen end date (not org business day). */
export async function closeProject(context: OrgContext, raw: CloseProjectInput) {
  return completeProjectExecution(context, raw);
}

export async function reopenProject(context: OrgContext, raw: ReopenProjectInput) {
  return reopenProjectExecution(context, raw);
}

export {
  recordProjectHandover,
  financiallyCloseProject,
  correctCloseoutDates,
};