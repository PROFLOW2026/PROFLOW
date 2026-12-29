import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { withOrgContext } from '@/shared/auth/session';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { getEmployeeProjectTaskOverview } from '@/modules/employee-app/application/employee-pm-tasks';
import { resolveAccessibleProjectIdsForUser } from '@/modules/employee-app/application/project-scope';
import { employeeHasPermission } from '@/modules/employee-app/application/load-employee-app-context';
import { loadProjectCapabilities, PROJECT_CAPABILITIES } from '@/modules/project-team';
import { loadProjectOperationalToolLinks } from '@/modules/project-workspace/application/load-project-operational-tool-links';
import { employeeProjectRoot } from '@/modules/project-workspace/domain/project-surface-path';
import {
  buildEmployeeProjectHubLinks,
  EmployeeProjectHubNav,
} from '@/modules/employee-app/ui/employee-project-hub-nav';
import {
  employeePageStackClass,
  employeePageSubtitleClass,
  employeePageTitleClass,
  employeeSectionTitleClass,
  employeeStatCardAccentClass,
  employeeStatCardClass,
} from '@/modules/employee-app/ui/employee-surface-styles';
import { cn } from '@/shared/ui/cn';

/** Keep a just-opened employee project in the client router cache for instant return visits. */
export const unstable_dynamicStaleTime = 30;

interface PageProps {
  params: Promise<{ projectId: string }>;
}

export default async function EmployeeProjectOverviewPage({ params }: PageProps) {
  const { projectId } = await params;
  const t = await getTranslations('employeeApp.projects');

  const { overview, hubLinks } = await withOrgContext(async (context) => {
    const allowedProjectIds = await resolveAccessibleProjectIdsForUser(context);
    const canAccessProject =
      allowedProjectIds === null || allowedProjectIds.includes(projectId);
    const overviewData = canAccessProject
      ? await getEmployeeProjectTaskOverview(context, projectId)
      : null;
    if (!overviewData) return { overview: null, hubLinks: [] as Awaited<ReturnType<typeof buildEmployeeProjectHubLinks>> };

    const projectCapabilities = await loadProjectCapabilities(context, projectId);
    const operationalToolLinks = await loadProjectOperationalToolLinks(context, projectId, {
      surfaceRoot: employeeProjectRoot(projectId),
    });
    const links = await buildEmployeeProjectHubLinks({
      projectId,
      openTasks: overviewData.openTasks,
      canMeetings: employeeHasPermission(context, PERMISSIONS.MEETINGS_READ),
      canDocuments: employeeHasPermission(context, PERMISSIONS.DOCUMENTS_READ),
      canLogTime: employeeHasPermission(context, PERMISSIONS.TIME_MANAGE),
      canFinancials: employeeHasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ),
      canProjectTeam: projectCapabilities.has(PROJECT_CAPABILITIES.PROJECT_VIEW),
      canGoals: projectCapabilities.has(PROJECT_CAPABILITIES.PROJECT_VIEW),
      canTakeoff: employeeHasPermission(context, PERMISSIONS.TAKEOFF_VIEW),
      canCloseout: employeeHasPermission(context, PERMISSIONS.PROJECTS_READ),
      operationalToolLinks,
    });

    return { overview: overviewData, hubLinks: links };
  });

  if (!overview) notFound();

  return (
    <div className={employeePageStackClass} data-pf-region="employee">
      <header className="space-y-1 border-b border-[var(--pf-border-default)] pb-4">
        <p className="text-xs font-semibold uppercase tracking-[0.06em] text-[var(--pf-accent)]">
          {t('overview.eyebrow')}
        </p>
        <h2 className={employeePageTitleClass}>{overview.displayName}</h2>
        <p className={employeePageSubtitleClass}>{t('overview.subtitle')}</p>
      </header>

      <section className="space-y-3">
        <h3 className={employeeSectionTitleClass}>{t('stats.sectionTitle')}</h3>
        <dl data-pf-slot="kpi-grid" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <StatCard label={t('stats.totalTasks')} value={overview.totalTasks} />
          <StatCard label={t('stats.openTasks')} value={overview.openTasks} />
          <StatCard label={t('stats.dueToday')} value={overview.dueToday} />
          <StatCard
            label={t('stats.overdue')}
            value={overview.overdue}
            highlight={overview.overdue > 0}
          />
        </dl>
      </section>

      <section className="space-y-3">
        <h3 className={employeeSectionTitleClass}>{t('hub.navAriaLabel')}</h3>
        <EmployeeProjectHubNav links={hubLinks} />
      </section>
    </div>
  );
}

function StatCard({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: number;
  highlight?: boolean;
}) {
  return (
    <div data-pf-slot="kpi-card" className={highlight && value > 0 ? employeeStatCardAccentClass : employeeStatCardClass}>
      <dt className="text-xs font-medium text-[var(--pf-text-secondary)]">{label}</dt>
      <dd
        className={cn(
          'mt-1.5 text-2xl font-bold tracking-tight text-[var(--pf-text-primary)]',
          highlight && value > 0 && 'text-[var(--pf-status-danger-fg)]',
        )}
      >
        {value}
      </dd>
    </div>
  );
}
