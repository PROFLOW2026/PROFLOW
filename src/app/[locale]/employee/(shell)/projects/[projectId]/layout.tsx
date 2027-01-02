import { notFound } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { findProjectById } from '@/modules/projects/application/get-project-detail';
import { loadProjectExecutionNav } from '@/modules/project-workspace/application/load-execution-nav';
import { loadProjectOperationalToolLinks } from '@/modules/project-workspace/application/load-project-operational-tool-links';
import { employeeProjectRoot } from '@/modules/project-workspace/domain/project-surface-path';
import { DeveloperGcExecutionEntry } from '@/modules/project-workspace/ui/developer-gc-execution-entry';
import { ProjectExecutionNav } from '@/modules/project-workspace/ui/project-execution-nav';
import { ProjectOperationalContextHeader } from '@/modules/project-workspace/ui/project-operational-context-header';
import { ProjectWorkNav } from '@/modules/project-workspace/ui/project-work-nav';
import { localeDirection, PROJECT_SURFACE_CLIENT_MESSAGE_NAMESPACES } from '@/shared/i18n/config';
import { WithAppClientMessages } from '@/shared/i18n/with-client-messages';
import { withProjectOrgContext } from '@/shared/auth/session';
import { EmployeeProjectWorkspaceShell } from './employee-project-workspace-shell';

export default async function EmployeeProjectLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const locale = await getLocale();
  const employeeRoot = employeeProjectRoot(projectId);

  const { identity, executionNav, operationalToolLinks } = await withProjectOrgContext(projectId, async (context) => {
    const project = await findProjectById(context.db, context.organizationId, projectId);
    const nav = await loadProjectExecutionNav(context, projectId, { surfaceRoot: employeeRoot }).catch(
      () => ({
        showGroup: false,
        links: [],
      }),
    );
    const tools = await loadProjectOperationalToolLinks(context, projectId, {
      surfaceRoot: employeeRoot,
    }).catch(() => []);
    return {
      identity: project
        ? {
            name: project.name,
            documentNumber: project.documentNumber ?? '',
            workKind: project.workKind,
            status: project.status,
            experienceProfile: project.experienceProfile,
          }
        : null,
      executionNav: nav,
      operationalToolLinks: tools,
    };
  });

  if (!identity) notFound();

  const dir = localeDirection(locale);
  const executionEntryHref =
    executionNav.links.find((link) => link.key === 'overview')?.href ?? executionNav.links[0]?.href ?? null;

  const commercialTop =
    executionNav.showGroup && executionEntryHref ? (
      <DeveloperGcExecutionEntry href={executionEntryHref} />
    ) : null;

  const workChrome = (
    <>
      <ProjectOperationalContextHeader
        projectName={identity.name}
        documentNumber={identity.documentNumber ?? ''}
        backToProjectHref={employeeRoot}
        workspaceKind="work"
      />
      <ProjectWorkNav
        projectId={projectId}
        dir={dir}
        compact
        surfaceRoot={employeeRoot}
        operationalToolLinks={operationalToolLinks}
      />
    </>
  );

  const executionChrome = executionNav.showGroup ? (
    <ProjectExecutionNav links={executionNav.links} dir={dir} backToProjectHref={employeeRoot} />
  ) : (
    workChrome
  );

  return (
    <WithAppClientMessages extra={PROJECT_SURFACE_CLIENT_MESSAGE_NAMESPACES}>
      <EmployeeProjectWorkspaceShell
        projectId={projectId}
        commercialTop={commercialTop}
        workChrome={workChrome}
        executionChrome={executionChrome}
      >
        {children}
      </EmployeeProjectWorkspaceShell>
    </WithAppClientMessages>
  );
}
