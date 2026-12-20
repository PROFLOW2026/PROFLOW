import { MainAppPage, MainAppSection } from '@/components/patterns/main-app';
﻿import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { PageHeader } from '@/components/ui/page-header';
import { ActivityFeed } from '@/modules/collaboration/ui';
import { withOrgContext } from '@/shared/auth/session';
import { AuthorizationError } from '@/shared/errors';
import { PrefetchOnIntentLink } from '@/components/ui/prefetch-on-intent-link';
import { cn } from '@/shared/ui/cn';

export async function ProjectActivityScreen({ surfaceRoot,
  params,
  searchParams,
}: {
    surfaceRoot?: string;

  params: Promise<{ projectId: string }>;
  searchParams: Promise<{ domain?: string }>;
}) {
  const { projectId } = await params;
  const query = await searchParams;
  const domain = query.domain === 'task' || query.domain === 'coordination' ? query.domain : null;

  const orgId = await withOrgContext(async (context) => context.organizationId).catch((error) => {
    if (error instanceof AuthorizationError) return null;
    throw error;
  });
  if (!orgId) notFound();

  const t = await getTranslations('collaboration');
  const base = `${surfaceRoot ?? ('/projects/' + projectId)}/activity`;
  const tab = (active: boolean) =>
    cn(
      'inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium',
      active
        ? 'bg-[var(--pf-bg-muted)] text-[var(--pf-text-primary)]'
        : 'text-[var(--pf-text-secondary)] hover:bg-[var(--pf-surface-hover)]',
    );

  return (
    <MainAppPage>
      <PageHeader title={t('activity.pageTitle')} description={t('activity.pageDescription')} />
      <MainAppSection>
        <nav data-pf-slot="tabs-list" className="flex flex-wrap gap-1" aria-label={t('activity.filtersLabel')}>
        <PrefetchOnIntentLink data-pf-slot="tab" href={base} className={tab(!domain)} aria-current={!domain ? 'page' : undefined}>
          {t('activity.filters.all')}
        </PrefetchOnIntentLink>
        <PrefetchOnIntentLink data-pf-slot="tab" href={`${base}?domain=task`} className={tab(domain === 'task')} aria-current={domain === 'task' ? 'page' : undefined}>
          {t('activity.filters.tasks')}
        </PrefetchOnIntentLink>
        <PrefetchOnIntentLink data-pf-slot="tab"
          href={`${base}?domain=coordination`}
          className={tab(domain === 'coordination')}
          aria-current={domain === 'coordination' ? 'page' : undefined}
        >
          {t('activity.filters.coordination')}
        </PrefetchOnIntentLink>
      </nav>

      <ActivityFeed organizationId={orgId} projectId={projectId} viewer="internal" domain={domain} limit={30} surfaceRoot={surfaceRoot} />
    
      </MainAppSection>
    </MainAppPage>
  );
}

export default function ProjectActivityPage(
  props: Omit<Parameters<typeof ProjectActivityScreen>[0], 'surfaceRoot'>,
) {
  return <ProjectActivityScreen {...props} />;
}
