/**
 * READ ONLY — Stage C: expected GCM refresh impact after code fix (no persist/recompute).
 * Run: npx tsx --tsconfig scripts/profile-tsconfig.json docs/audits/evidence/run-gcm-refresh-preview-post-fix-readonly.mjs
 */
import dotenv from 'dotenv';
import { sql } from 'drizzle-orm';
import { writeFileSync } from 'fs';

dotenv.config({ path: '.env.local', override: true });
const url = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL ?? '';
if (!url || /127\.0\.0\.1|localhost/.test(url)) throw new Error('Production DATABASE_URL required');
process.env.DATABASE_URL = url;
process.env.DIRECT_DATABASE_URL = url;

const ORG = '8ef9e353-ca0c-4cad-b0c7-c2de612eb1ec';
const YEAR_MONTHS = Array.from({ length: 12 }, (_, i) => `2026-${String(i + 1).padStart(2, '0')}`);

function dec(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

async function withOwnerContext(fn) {
  const { getAdminDb, withUserContext } = await import('@/shared/db/client.ts');
  const { resolveOrgContext } = await import('@/modules/tenancy/index.ts');
  const { orgContextFromAuthzSnapshot, toOrgAuthzSnapshot } = await import('@/shared/auth/org-authz-memo.ts');
  const { runInOrgRequestTxFrame } = await import('@/shared/auth/org-request-tx.ts');
  const admin = getAdminDb();
  const rows = await admin.execute(sql`
    SELECT om.user_id FROM organization_memberships om
    WHERE om.organization_id = ${ORG}::uuid AND om.status = 'active' LIMIT 1
  `);
  const userId = rows[0]?.user_id;
  return withUserContext(userId, async (tx) => {
    const resolved = await resolveOrgContext(tx, { userId, organizationId: ORG, locale: 'he-IL' });
    const snapshot = toOrgAuthzSnapshot(resolved);
    return runInOrgRequestTxFrame({ tx, snapshot }, () =>
      fn(orgContextFromAuthzSnapshot(snapshot, { userId, locale: 'he-IL', db: tx })),
    );
  });
}

const report = await withOwnerContext(async (context) => {
  const currency = context.organization.baseCurrency.toUpperCase();
  const { sumOrganizationGeneralPoolTotals } = await import(
    '@/modules/financials/data/general-cost-months.repository.ts',
  );
  const { resolveOrganizationGeneralPoolTotals } = await import(
    '@/modules/financials/application/resolve-organization-general-pool-totals.ts',
  );
  const { previewGeneralCostMonthAllocations } = await import(
    '@/modules/financials/application/preview-general-cost-month.ts',
  );
  const { gatherGeneralCostSourcesByMonths } = await import(
    '@/modules/financials/application/preview-general-cost-month.ts',
  );
  const { sumGeneralCostSources } = await import('@/modules/financials/domain/company-actual.ts');
  const { composeCompanyActual } = await import('@/modules/financials/domain/company-actual.ts');
  const { getOrganizationProjectRollup } = await import(
    '@/modules/financials/application/get-organization-project-rollup.ts',
  );
  const { aggregateOrgCost } = await import('@/modules/financials/domain/aggregate-org-report.ts');
  const { fromNumericString, zeroMoney, addMoney } = await import('@/shared/money/index.ts');

  const stored = await sumOrganizationGeneralPoolTotals(context.db, ORG, currency);
  const liveTotals = await resolveOrganizationGeneralPoolTotals(context);

  const previews = await previewGeneralCostMonthAllocations(context, YEAR_MONTHS);
  const sourcesByMonth = await gatherGeneralCostSourcesByMonths(context, YEAR_MONTHS);

  const perMonth = [];
  let gatherPool2026 = 0;
  let previewPool2026 = 0;
  for (const ym of YEAR_MONTHS) {
    const sources = sourcesByMonth.get(ym) ?? [];
    const livePool = dec(sumGeneralCostSources(sources, currency).amount);
    gatherPool2026 += livePool;
    const preview = previews.get(ym);
    const previewPool = preview && !preview.skipped ? dec(preview.poolAmount.amount) : 0;
    previewPool2026 += previewPool;
    const storedRow = await context.db.execute(sql`
      SELECT pool_amount::text, allocated_amount::text, unallocatable_amount::text, status
      FROM general_cost_months
      WHERE organization_id = ${ORG}::uuid AND year_month = ${ym}
        AND upper(currency) = upper(${currency})
    `);
    const s = storedRow[0];
    perMonth.push({
      yearMonth: ym,
      storedPool: s ? dec(s.pool_amount) : 0,
      liveGatherPool: livePool,
      livePreviewPool: previewPool,
      poolDeltaStoredVsPreview: s ? dec(dec(s.pool_amount) - previewPool) : previewPool,
      status: s?.status ?? null,
    });
  }

  const rollup = await getOrganizationProjectRollup(context, { workKindFilter: 'all' });
  const direct = dec(aggregateOrgCost(rollup.eligibleRows, currency).actual?.value?.amount ?? 0);
  const storedCompany = dec(
    direct +
      dec(stored.unallocatable) +
      dec(rollup.eligibleRows.reduce((a, r) => a + Number(r.overheadActual?.amount ?? 0), 0) ||
        dec(stored.allocated)),
  );
  const livePool = dec(liveTotals.pool);
  const liveAllocated = dec(liveTotals.allocated);
  const liveUnalloc = dec(liveTotals.unallocatable);
  const liveCompany = dec(direct + liveAllocated + liveUnalloc);

  return {
    generatedAt: new Date().toISOString(),
    organizationId: ORG,
    currency,
    baselineStored: {
      pool: dec(stored.pool),
      allocated: dec(stored.allocated),
      unallocatable: dec(stored.unallocatable),
    },
    afterCodeFixReadPath: {
      pool: livePool,
      allocated: liveAllocated,
      unallocatable: liveUnalloc,
      companyActualApprox: liveCompany,
    },
    directRollup: direct,
    gatherPoolSum2026: dec(gatherPool2026),
    previewPoolSum2026: dec(previewPool2026),
    poolGapStoredVsLiveRead: dec(dec(stored.pool) - livePool),
    companyGapStoredVsLiveRead: dec(storedCompany - liveCompany),
    perMonth,
    rollbackPlan: {
      scope: 'general_cost_months + general_cost_month_sources + general_cost_month_allocations',
      action: 'Restore rows from pre-refresh DB snapshot; no expense or payment tables touched by refresh-only job',
    },
    note: 'READ ONLY preview. Persisted GCM unchanged. Production recompute still requires separate Owner approval.',
  };
});

const out = 'docs/audits/evidence/exlfy-gcm-refresh-preview-post-fix-readonly.json';
writeFileSync(out, JSON.stringify(report, null, 2));
console.log('Wrote', out);
console.log(JSON.stringify(report, null, 2));