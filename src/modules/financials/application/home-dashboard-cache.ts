import 'server-only';

import { sql } from 'drizzle-orm';
import { unstable_cache } from 'next/cache';
import type { OrgContext } from '@/shared/auth/context';
import { withUserContext } from '@/shared/db/client';
import { permissionFingerprint } from '@/modules/notifications/domain/badge-sync';
import { readExperiencePreviewCookie } from '@/modules/tenancy/application/experience-preview';
import { resolveOrgContext } from '@/modules/tenancy/application/resolve-org-context';
import { todayInTimeZone } from '@/shared/dates';
import { resolveBusinessProfitabilityAllocationMode } from './business-profitability-allocation-mode-preference';
import {
  homeDashboardCacheTag,
  homeDashboardFinancialRevisionSqlList,
} from '../domain/home-dashboard-cache';
import {
  getHomeDashboard,
  type HomeDashboardData,
  type HomeDashboardOptions,
} from './get-home-dashboard';

export { homeDashboardCacheTag } from '../domain/home-dashboard-cache';

function reviveCalculatedAt(value: unknown): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) reviveCalculatedAt(item);
    return;
  }
  const record = value as Record<string, unknown>;
  if (typeof record.calculatedAt === 'string') {
    record.calculatedAt = new Date(record.calculatedAt);
  }
  for (const nested of Object.values(record)) reviveCalculatedAt(nested);
}

async function readHomeDashboardRevision(context: OrgContext): Promise<string> {
  const rows = await context.db.execute(sql`
    select coalesce(
      string_agg(source_family || ':' || epoch::text, ',' order by source_family),
      ''
    ) as revision
    from notification_badge_source_watermarks
    where organization_id = ${context.organizationId}::uuid
      and source_family in (${sql.raw(homeDashboardFinancialRevisionSqlList())})
  `);
  const list = Array.isArray(rows)
    ? rows
    : rows && typeof rows === 'object' && Array.isArray((rows as { rows?: unknown }).rows)
      ? (rows as { rows: { revision?: string }[] }).rows
      : [];
  return String(list[0]?.revision ?? '');
}

/**
 * Return the last dashboard payload while the financial watermarks are unchanged.
 * Preview sessions stay uncached because they depend on a request cookie.
 */
export async function loadHomeDashboardForRequest(
  context: OrgContext,
  options: HomeDashboardOptions = {},
): Promise<HomeDashboardData> {
  const preview = await readExperiencePreviewCookie();
  if (preview !== 'actual') {
    return getHomeDashboard(context, options);
  }

  const [revision, allocationMode] = await Promise.all([
    readHomeDashboardRevision(context),
    resolveBusinessProfitabilityAllocationMode(context),
  ]);
  const started = Date.now();
  let miss = false;
  const cached = await unstable_cache(
    async () => {
      miss = true;
      return withUserContext(context.userId, async (db) => {
        const cachedContext = await resolveOrgContext(db, {
          userId: context.userId,
          organizationId: context.organizationId,
          locale: context.locale,
        });
        // Preview cookies cannot be read inside unstable_cache. This path runs
        // only for the actual organization view.
        return getHomeDashboard(cachedContext, { ...options, previewSelection: 'actual' });
      });
    },
    [
      'home-dashboard',
      context.userId,
      context.organizationId,
      context.locale,
      options.selectedMonth ?? '',
      options.workKindFilter ?? 'all',
      permissionFingerprint(context.permissions),
      allocationMode,
      todayInTimeZone(context.organization.timezone),
      revision,
    ],
    { revalidate: 3600, tags: [homeDashboardCacheTag(context.organizationId)] },
  )();

  console.info(
    `tag=PF_DASHBOARD_CACHE result=${miss ? 'miss' : 'hit'} ms=${Date.now() - started}`,
  );
  reviveCalculatedAt(cached);
  return cached;
}
