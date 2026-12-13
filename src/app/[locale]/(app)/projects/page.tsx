import {
  MainAppListBody,
  MainAppListPagination,
  MainAppPage,
  MainAppSection,
  MainAppTableShell,
} from '@/components/patterns/main-app';
﻿import { Plus } from 'lucide-react';
import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { MoneyText } from '@/components/patterns/money-text';
import { PrivateValueNote } from '@/modules/financials/ui/private-value-note';
import { ResponsiveTable } from '@/components/patterns/responsive-table';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { PageHeader } from '@/components/ui/page-header';
import { pressableCardLinkClassName, textNavLinkClassName } from '@/components/ui/pressable';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  countProjectsForOrg,
  listProjectsForOrg,
  resolveProjectCoverViewUrls,
} from '@/modules/projects';
import { ProjectListCoverThumb } from '@/modules/projects/ui/project-list-cover-thumb';
import {
  orgListOffset,
  orgListPageCount,
  parseOrgListPage,
  resolveOrgListPage,
} from '@/shared/db/org-list-pagination';
import {
  MAIN_APP_DEFAULT_LIST_PAGE_SIZE,
  parseMainAppListPageSize,
} from '@/shared/db/main-app-list-page-size';
import { listCloseoutStatusesForProjects } from '@/modules/closeout';
import { titleWithDocumentNumber } from '@/modules/tenancy';
import {
  isWorkListFacet,
  resolveWorkListFacet,
  type WorkListFacet,
} from '@/modules/projects/domain/work-list-facets';
import { getShellContext, withOrgContext } from '@/shared/auth/session';
import { fromNumericString } from '@/shared/money';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { Link } from '@/shared/i18n/navigation';
import { cn } from '@/shared/ui/cn';
import { PrefetchOnIntentLink } from '@/components/ui/prefetch-on-intent-link';
import { ProjectListFilters } from './project-list-filters';
import { ProjectStatusBadge } from './project-status-badge';
import { ReportsEntryLink } from '@/modules/financials/ui/reports-entry-link';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'projects' });
  return { title: t('title') };
}

interface ProjectsPageProps {
  searchParams: Promise<{
    q?: string;
    facet?: string;
    page?: string;
    pageSize?: string;
    /** @deprecated Prefer `facet`; kept for old bookmarks. */
    status?: string;
  }>;
}

function resolveFacet(params: { facet?: string; status?: string }): WorkListFacet {
  if (isWorkListFacet(params.facet)) return params.facet;
  if (params.status === 'draft') return 'new';
  if (params.status === 'active') return 'active';
  if (params.status === 'completed') return 'completed';
  if (params.status === 'archived') return 'archived';
  return 'all';
}

function hasActiveFilters(params: { q?: string; facet: WorkListFacet }): boolean {
  return Boolean(params.q?.trim() || params.facet !== 'all');
}

export default async function ProjectsPage({ searchParams }: ProjectsPageProps) {
  const [t, tStatus, tCommon, tCloseout, params, shell] = await Promise.all([
    getTranslations('projects'),
    getTranslations('status.project'),
    getTranslations('common'),
    getTranslations('closeout'),
    searchParams,
    getShellContext(),
  ]);
  const facet = resolveFacet(params);
  const resolved = resolveWorkListFacet(facet);
  const pageSize = parseMainAppListPageSize(params.pageSize, MAIN_APP_DEFAULT_LIST_PAGE_SIZE);
  const requestedPage = parseOrgListPage(params.page);
  const listFilters = {
    search: params.q,
    workKind: 'project' as const,
    status: resolved.status,
    awaitingPayment: resolved.awaitingPayment,
    includeArchived: resolved.includeArchived,
  };

  const canCreate = shell?.permissions.has(PERMISSIONS.PROJECTS_CREATE) ?? false;
  const filtersActive = hasActiveFilters({ q: params.q, facet });

  const { projects, readyCloseoutIds, totalCount, currentPage, totalPages, coverUrls } =
    await withOrgContext(async (context) => {
      const total = await countProjectsForOrg(context, listFilters);
      const page = resolveOrgListPage(total, requestedPage, pageSize);
      const listed = await listProjectsForOrg(context, {
        ...listFilters,
        limit: pageSize,
        offset: orgListOffset(page, pageSize),
      });
      const statuses = await listCloseoutStatusesForProjects(
        context,
        listed.map((project) => project.id),
      ).catch(() => []);
      const coverUrls = await resolveProjectCoverViewUrls(
        context,
        listed.map((project) => ({
          projectId: project.id,
          storageKey: project.coverImageKey,
        })),
      ).catch(() => ({} as Record<string, string | null>));
      return {
        projects: listed,
        coverUrls,
        readyCloseoutIds: new Set(
          statuses.filter((row) => row.status === 'ready').map((row) => row.projectId),
        ),
        totalCount: total,
        currentPage: page,
        totalPages: orgListPageCount(total, pageSize),
      };
    });

  const noResultsQuery = params.q?.trim() || t(`list.facets.${facet}`);

  return (
    <MainAppPage data-pf-region="projects">
      <PageHeader
        title={t('title')}
        actions={
          <div className="flex max-w-full flex-wrap gap-2">
            {shell?.permissions.has(PERMISSIONS.PROJECT_FINANCIALS_READ) ? (
              <ReportsEntryLink section="commercial">{t('reportsEntry')}</ReportsEntryLink>
            ) : null}
            {canCreate ? (
              <Button asChild>
                <Link href="/projects/new" prefetch={false}>
                  <Plus aria-hidden />
                  {t('newProject')}
                </Link>
              </Button>
            ) : null}
          </div>
        }
      />
      <MainAppSection>
        <MainAppListBody>
        <ProjectListFilters initialQuery={params.q ?? ''} initialFacet={facet} namespace="projects" />

      {projects.length === 0 ? (
        filtersActive ? (
          <EmptyState
            title={tCommon('states.noResultsForQuery', { query: noResultsQuery })}
            description={tCommon('states.noResultsHint')}
            action={
              <Button asChild variant="secondary">
                <Link href="/projects" prefetch={false}>{tCommon('actions.clearSearch')}</Link>
              </Button>
            }
          />
        ) : (
          <EmptyState
            title={t('empty.title')}
            description={t('empty.body')}
            action={
              canCreate ? (
                <Button asChild>
                  <Link href="/projects/new" prefetch={false}>{t('empty.action')}</Link>
                </Button>
              ) : undefined
            }
            secondaryAction={
              <Button asChild variant="secondary">
                <Link href={canCreate ? '/jobs/new' : '/jobs'} prefetch={false}>
                  {t('empty.jobsAffordance')}
                </Link>
              </Button>
            }
          />
        )
      ) : (
        <ResponsiveTable
          items={projects}
          getRowKey={(project) => project.id}
          desktop={
            <div data-pf-block="table">
            <MainAppTableShell>
              <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('list.columns.name')}</TableHead>
                  <TableHead>{t('list.columns.client')}</TableHead>
                  <TableHead>{t('list.columns.status')}</TableHead>
                  <TableHead numeric>{t('list.columns.contractValue')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {projects.map((project) => {
                  const money =
                    project.currentContractValue && project.contractCurrency
                      ? fromNumericString(project.currentContractValue, project.contractCurrency)
                      : null;

                  return (
                    <TableRow key={project.id}>
                      <TableCell>
                        <div className="flex min-w-0 items-center gap-3">
                          <ProjectListCoverThumb
                            projectName={project.name}
                            imageUrl={coverUrls[project.id] ?? null}
                          />
                          <PrefetchOnIntentLink
                            href={`/projects/${project.id}`}
                            className={cn(textNavLinkClassName, 'min-w-0 rounded-sm font-medium')}
                          >
                            {titleWithDocumentNumber(project.name, project.documentNumber ?? '')}
                          </PrefetchOnIntentLink>
                        </div>
                      </TableCell>
                      <TableCell className="text-[var(--pf-text-secondary)]">
                        {project.clientName ?? t('list.columns.noClient')}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <ProjectStatusBadge status={project.status} label={tStatus(project.status)} />
                          {readyCloseoutIds.has(project.id) && project.status !== 'completed' ? (
                            <ProjectStatusBadge status="active" label={tCloseout('badge.ready')} />
                          ) : null}
                        </div>
                      </TableCell>
                      <TableCell numeric>
                        {money ? <MoneyText value={money} /> : t('noContractValue')}
                        <PrivateValueNote
                          contract={money}
                          agreed={project.privateAgreedNet}
                          privateLabel={t('list.columns.privateWorks')}
                          totalLabel={t('list.columns.projectValue')}
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            </MainAppTableShell>
            </div>
          }
          renderMobileCard={(project) => {
            const money =
              project.currentContractValue && project.contractCurrency
                ? fromNumericString(project.currentContractValue, project.contractCurrency)
                : null;

            return (
              <PrefetchOnIntentLink
                href={`/projects/${project.id}`}
                className={cn(pressableCardLinkClassName, 'min-w-0 max-w-full')}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <ProjectListCoverThumb
                    projectName={project.name}
                    imageUrl={coverUrls[project.id] ?? null}
                  />
                  <div className="flex min-w-0 flex-1 items-start justify-between gap-2">
                  <span className="min-w-0 flex-1 break-words font-semibold">
                    {titleWithDocumentNumber(project.name, project.documentNumber ?? '')}
                  </span>
                  <div className="flex flex-col items-end gap-1">
                    <ProjectStatusBadge status={project.status} label={tStatus(project.status)} />
                    {readyCloseoutIds.has(project.id) && project.status !== 'completed' ? (
                      <ProjectStatusBadge status="active" label={tCloseout('badge.ready')} />
                    ) : null}
                  </div>
                  </div>
                </div>
                <p className="mt-1 min-w-0 break-words text-sm text-[var(--pf-text-secondary)]">
                  {project.clientName ?? t('list.columns.noClient')}
                </p>
                {money ? (
                  <p className="mt-2 min-w-0 max-w-full overflow-x-auto text-sm">
                    <MoneyText value={money} />
                  </p>
                ) : (
                  <p className="mt-2 text-sm text-[var(--pf-text-muted)]">{t('noContractValue')}</p>
                )}
                <PrivateValueNote
                  contract={money}
                  agreed={project.privateAgreedNet}
                  privateLabel={t('list.columns.privateWorks')}
                  totalLabel={t('list.columns.projectValue')}
                />
              </PrefetchOnIntentLink>
            );
          }}
        />
      )}

      <MainAppListPagination
        basePath="/projects"
        currentPage={currentPage}
        totalPages={totalPages}
        totalCount={totalCount}
        pageSize={pageSize}
        currentParams={{ q: params.q, facet, status: params.status }}
        previousLabel={tCommon('actions.previous')}
        nextLabel={tCommon('actions.next')}
        pageOfLabel={tCommon('pagination.pageOf', { page: currentPage, pageCount: totalPages })}
        navLabel={tCommon('pagination.navLabel')}
        rowsPerPageLabel={tCommon('pagination.rowsPerPage')}
      />
        </MainAppListBody>
      </MainAppSection>
    </MainAppPage>
  );
}
