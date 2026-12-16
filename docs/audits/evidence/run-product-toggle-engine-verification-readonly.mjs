/**
 * READ ONLY — verify 6 modes via product engine (rollup + compute allocations).
 * Run: npx tsx --tsconfig scripts/profile-tsconfig.json docs/audits/evidence/run-product-toggle-engine-verification-readonly.mjs
 */
import dotenv from 'dotenv';
import { writeFileSync } from 'fs';

dotenv.config({ path: '.env.local', override: true });
const realDbUrl = process.env.DIRECT_DATABASE_URL ?? process.env.DATABASE_URL ?? '';
if (!realDbUrl || /127\.0\.0\.1|localhost/.test(realDbUrl)) {
  throw new Error('Production DATABASE_URL required in .env.local');
}
process.env.DATABASE_URL = realDbUrl;
process.env.DIRECT_DATABASE_URL = realDbUrl;

const ORG = '8ef9e353-ca0c-4cad-b0c7-c2de612eb1ec';
const FOUR = ['ברנדייס', 'ויתקין', 'חורגין', 'פינס'];
const MODES = [
  'direct_only',
  'labor_work_cost',
  'contract_ccv',
  'direct_cost_weight',
  'equal_split',
  'gcm_existing',
];

function dec(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function moneyNum(m) {
  if (m == null) return 0;
  return Number(m.amount ?? m);
}

async function withOwnerContext(fn) {
  const { sql } = await import('drizzle-orm');
  const { getAdminDb, withUserContext } = await import('@/shared/db/client.ts');
  const { resolveOrgContext } = await import('@/modules/tenancy/index.ts');
  const { orgContextFromAuthzSnapshot, toOrgAuthzSnapshot } = await import(
    '@/shared/auth/org-authz-memo.ts',
  );
  const { runInOrgRequestTxFrame } = await import('@/shared/auth/org-request-tx.ts');
  const admin = getAdminDb();
  const rows = await admin.execute(sql`
    SELECT om.user_id FROM organization_memberships om
    WHERE om.organization_id = ${ORG}::uuid AND om.status = 'active' ORDER BY om.created_at ASC LIMIT 1
  `);
  const userId = rows[0]?.user_id;
  if (!userId) throw new Error('No active user');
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
  const { getOrganizationProjectRollup } = await import(
    '@/modules/financials/application/get-organization-project-rollup.ts',
  );
  const { sumRecognizedBusinessProfitabilityGeneralAllocationsByProject } = await import(
    '@/modules/financials/application/compute-business-profitability-general-allocations.ts',
  );
  const { resolveOrganizationGeneralPoolTotals } = await import(
    '@/modules/financials/application/resolve-organization-general-pool-totals.ts',
  );
  const { zeroMoney, addMoney } = await import('@/shared/money/index.ts');

  const poolTotals = await resolveOrganizationGeneralPoolTotals(context);

  const byMode = {};
  const conservation = {};
  let referenceDirectSum = null;

  for (const mode of MODES) {
    const rollup = await getOrganizationProjectRollup(context, {
      businessProfitabilityAllocationMode: mode,
      workKindFilter: 'all',
    });
    const focus = rollup.eligibleRows.filter((r) => FOUR.some((n) => r.name.includes(n)));
    const projectIds = focus.map((r) => r.projectId);
    let allocMap = new Map();
    if (mode !== 'direct_only' && mode !== 'gcm_existing') {
      allocMap = await sumRecognizedBusinessProfitabilityGeneralAllocationsByProject(
        context,
        mode,
        projectIds,
      );
    } else if (mode === 'gcm_existing') {
      const { sumGeneralAllocationsGroupedByProject } = await import(
        '@/modules/financials/data/general-cost-months.repository.ts',
      );
      const { fromNumericString: fromNum } = await import('@/shared/money/index.ts');
      const grouped = await sumGeneralAllocationsGroupedByProject(
        context.db,
        context.organizationId,
        projectIds,
        currency,
      );
      allocMap = new Map(
        projectIds.map((id) => [
          id,
          fromNum(grouped.get(id) ?? '0', currency) ?? zeroMoney(currency),
        ]),
      );
    }

    const projects = focus.map((row) => {
      const direct = moneyNum(row.actualCost);
      const allocated = moneyNum(allocMap.get(row.projectId));
      const totalCost = dec(direct + allocated);
      const internalValue = moneyNum(row.internalValueNet ?? row.currentContract);
      const margin = row.actualProfit != null ? moneyNum(row.actualProfit) : dec(internalValue - totalCost);
      const marginPct =
        internalValue > 0 ? dec((margin / internalValue) * 100) : null;
      return {
        projectId: row.projectId,
        name: row.name,
        internalValue,
        directCost: direct,
        generalAllocated: allocated,
        totalCost,
        internalMargin: margin,
        marginPercent: marginPct,
      };
    });

    let sumDirect = zeroMoney(currency);
    let sumAllocated = zeroMoney(currency);
    let sumInternal = zeroMoney(currency);
    let sumTotal = zeroMoney(currency);
    for (const p of projects) {
      sumDirect = addMoney(sumDirect, { amount: String(p.directCost), currency });
      sumAllocated = addMoney(sumAllocated, { amount: String(p.generalAllocated), currency });
      sumInternal = addMoney(sumInternal, { amount: String(p.internalValue), currency });
      sumTotal = addMoney(sumTotal, { amount: String(p.totalCost), currency });
    }

    if (referenceDirectSum == null) referenceDirectSum = moneyNum(sumDirect);

    const unallocatable = moneyNum(poolTotals.unallocatable);
    const companyCostFourProjects = dec(moneyNum(sumTotal));
    const fullModes = mode !== 'direct_only';

    byMode[mode] = {
      projects,
      totals: {
        internalValue: dec(moneyNum(sumInternal)),
        directCost: dec(moneyNum(sumDirect)),
        generalAllocated: dec(moneyNum(sumAllocated)),
        totalCostProjects: companyCostFourProjects,
        internalMargin: dec(moneyNum(sumInternal) - moneyNum(sumTotal)),
        unallocatableOrg: unallocatable,
        companyActualCanonical: dec(
          moneyNum(sumDirect) + Number(poolTotals.pool) + (fullModes ? 0 : 0),
        ),
      },
    };

    conservation[mode] = {
      allocatedSumFour: dec(moneyNum(sumAllocated)),
      poolAllocatedStored: dec(Number(poolTotals.allocated)),
      poolUnallocatable: unallocatable,
      directMatchesReference:
        Math.abs(dec(moneyNum(sumDirect)) - dec(referenceDirectSum)) < 0.02,
    };
  }

  const fullModeKeys = MODES.filter((m) => m !== 'direct_only');
  const businessCostByFullMode = fullModeKeys.map((m) => ({
    mode: m,
    fourProjectTotalPlusUnalloc: dec(
      byMode[m].totals.totalCostProjects + byMode[m].totals.unallocatableOrg,
    ),
  }));

  return {
    generatedAt: new Date().toISOString(),
    organizationId: ORG,
    poolTotalsLive: {
      pool: dec(Number(poolTotals.pool)),
      allocated: dec(Number(poolTotals.allocated)),
      unallocatable: dec(Number(poolTotals.unallocatable)),
    },
    referenceTargets: {
      directFourProjects: 883801.18,
      generalPool: 355293.07,
      companyActual: 1239094.25,
      internalValueFour: 2671100.0,
      internalMarginFourPlusUnalloc: 1432005.75,
    },
    byMode,
    conservation,
    fullModeBusinessCostCheck: businessCostByFullMode,
    duplicateGcmCheck: {
      laborVsGcmAllocatedGap: dec(
        conservation.labor_work_cost.allocatedSumFour -
          conservation.gcm_existing.allocatedSumFour,
      ),
    },
  };
});

const out = 'docs/audits/evidence/exlfy-product-toggle-engine-verification-readonly.json';
writeFileSync(out, JSON.stringify(report, null, 2));
console.log('Wrote', out);
console.log('pool', report.poolTotalsLive);
console.log('direct labor gcm gaps', report.duplicateGcmCheck);