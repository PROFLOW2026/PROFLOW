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
  HOME_DASHBOARD_PAYLOAD_VERSION,
  homeDashboardCacheTag,
  homeDashboardFinancialRevisionSqlList,
} from '../domain/home-dashboard-cache';
import {
  getHomeDashboard,
  type HomeDashboardData,
  type HomeDashboardOptions,
} from './get-home-dashboard';

export { homeDashboardCacheTag } from '../domain/home-dashboard-cache';

export interface HomeDashboardRequestIdentity {
  readonly userId: string;
  readonly organizationId: string;
  readonly locale: string;
}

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

async function withResolvedOrgContext<T>(
  identity: HomeDashboardRequestIdentity,
  fn: (context: OrgContext) => Promise<T>,
): Promise<T> {
  return withUserContext(identity.userId, async (db) => {
    const context = await resolveOrgContext(db, identity);
    return fn(context);
  });
}

/**
 * Return the last dashboard payload while the financial watermarks are unchanged.
 * Preview sessions stay uncached because they depend on a request cookie.
 *
 * Callers must not hold an open org request transaction: a cache miss checks out
 * a second pool connection, and Playwright / PGlite run with `DATABASE_POOL_MAX=1`.
 */
export async function loadHomeDashboardForRequest(
  identity: HomeDashboardRequestIdentity,
  options: HomeDashboardOptions = {},
): Promise<HomeDashboardData> {
  const { ensureOrgMorningFinancialsCurrent } = await import(
    './ensure-org-morning-financials'
  );
  await ensureOrgMorningFinancialsCurrent();

  const preview = await readExperiencePreviewCookie();
  if (preview !== 'actual') {
    return withResolvedOrgContext(identity, (context) => getHomeDashboard(context, options));
  }

  const prepared = await withResolvedOrgContext(identity, async (context) => {
    const [revision, allocationMode] = await Promise.all([
      readHomeDashboardRevision(context),
      resolveBusinessProfitabilityAllocationMode(context),
    ]);
    return {
      revision,
      allocationMode,
      permissionFingerprint: permissionFingerprint(context.permissions),
      timezone: context.organization.timezone,
    };
  });
  const started = Date.now();
  let miss = false;
  const cached = await unstable_cache(
    async () => {
      miss = true;
      return withResolvedOrgContext(identity, (cachedContext) =>
        // Preview cookies cannot be read inside unstable_cache. This path runs
        // only for the actual organization view.
        getHomeDashboard(cachedContext, { ...options, previewSelection: 'actual' }),
      );
    },
    [
      'home-dashboard',
      HOME_DASHBOARD_PAYLOAD_VERSION,
      identity.userId,
      identity.organizationId,
      identity.locale,
      options.selectedMonth ?? '',
      options.workKindFilter ?? 'all',
      prepared.permissionFingerprint,
      prepared.allocationMode,
      todayInTimeZone(prepared.timezone),
      prepared.revision,
    ],
    { revalidate: 3600, tags: [homeDashboardCacheTag(identity.organizationId)] },
  )();

  console.info(
    `tag=PF_DASHBOARD_CACHE result=${miss ? 'miss' : 'hit'} ms=${Date.now() - started}`,
  );
  reviveCalculatedAt(cached);
  return cached;
}
