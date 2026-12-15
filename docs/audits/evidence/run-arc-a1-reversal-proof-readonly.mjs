/**
 * READ ONLY — prove Arc reversal pairs net to 0 after A1 (no double void).
 * Run: npx tsx --tsconfig scripts/profile-tsconfig.json docs/audits/evidence/run-arc-a1-reversal-proof-readonly.mjs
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
const ARC_PAIRS = [
  { originalId: '7f31c326-2f00-4130-a866-9b15bf417196', reversalId: 'f59305ca-886e-4a92-a6b3-d1c1ecd3a82d' },
  { originalId: 'b068332b-ac7b-469d-935e-dd237eb94956', reversalId: '6906893f-9748-4e86-81e5-5da5c83a3a69' },
  { originalId: '9637b0ad-e611-4943-bb47-de6f41d241f1', reversalId: '227eaec3-48ec-4cf0-a4b2-46ec0d4d3032' },
];
const YEAR_MONTHS = [
  '2026-01', '2026-02', '2026-03', '2026-04', '2026-05', '2026-06',
  '2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12',
];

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
  const { loadExpensePaymentRecognitionFieldsByIds, listAutoPoolUnallocatedExpenseIds } =
    await import('@/modules/financials/data/expenses.repository.ts');
  const { recognizedExpenseNetInYearMonth } = await import(
    '@/modules/expenses/domain/installment-payment-recognition.ts',
  );
  const { resolveOrganizationGeneralPoolTotals } = await import(
    '@/modules/financials/application/resolve-organization-general-pool-totals.ts',
  );
  const { sumOrganizationGeneralPoolTotals } = await import(
    '@/modules/financials/data/general-cost-months.repository.ts',
  );
  const { getOrganizationProjectRollup } = await import(
    '@/modules/financials/application/get-organization-project-rollup.ts',
  );
  const { aggregateOrgCost } = await import('@/modules/financials/domain/aggregate-org-report.ts');
  const { composeCompanyActual } = await import('@/modules/financials/domain/company-actual.ts');
  const { fromNumericString, zeroMoney } = await import('@/shared/money/index.ts');

  const currency = context.organization.baseCurrency.toUpperCase();
  const allIds = [...new Set(ARC_PAIRS.flatMap((p) => [p.originalId, p.reversalId]))];
  const metaRows = await context.db.execute(sql`
    SELECT id, status, net_amount::text, gross_amount::text, paid_gross_amount::text,
           paid_at::text, payment_status, voids_expense_id, adjusts_expense_id, expense_date::text
    FROM expenses
    WHERE organization_id = ${ORG}::uuid
      AND id IN (${sql.join(
        allIds.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
  `);
  const metaById = Object.fromEntries(metaRows.map((r) => [r.id, r]));
  const fieldsById = await loadExpensePaymentRecognitionFieldsByIds(context.db, ORG, allIds);
  const eligibleIds = new Set(await listAutoPoolUnallocatedExpenseIds(context.db, ORG, currency));

  function annualNet(id) {
    const f = fieldsById.get(id);
    if (!f) return { annual: 0, byMonth: {} };
    let sum = 0;
    const byMonth = {};
    for (const ym of YEAR_MONTHS) {
      const slice = recognizedExpenseNetInYearMonth(f, ym);
      const v = slice ? dec(slice.amount) : 0;
      if (v !== 0) byMonth[ym] = v;
      sum += v;
    }
    return { annual: dec(sum), byMonth };
  }

  const pairs = ARC_PAIRS.map((pair) => {
    const orig = metaById[pair.originalId];
    const rev = metaById[pair.reversalId];
    const o = annualNet(pair.originalId);
    const r = annualNet(pair.reversalId);
    const beforeBothInPool = dec(o.annual + r.annual);
    const brokenExcludeOrigOnly = r.annual;
    const afterCorrect =
      (eligibleIds.has(pair.originalId) ? o.annual : 0) +
      (eligibleIds.has(pair.reversalId) ? r.annual : 0);
    return {
      originalId: pair.originalId,
      reversalId: pair.reversalId,
      originalNetAmount: orig ? dec(orig.net_amount) : null,
      reversalNetAmount: rev ? dec(rev.net_amount) : null,
      originalStatus: orig?.status ?? null,
      paidGrossOriginal: orig?.paid_gross_amount ?? null,
      paidAtOriginal: orig?.paid_at ?? null,
      paidGrossReversal: rev?.paid_gross_amount ?? null,
      refundReturned: null,
      recognitionOriginalIfCounted: o.annual,
      recognitionReversalIfCounted: r.annual,
      netBeforeFix_bothRowsInPool: beforeBothInPool,
      netBrokenA1v1_excludeOriginalOnly: dec(brokenExcludeOrigOnly),
      netAfterFix_correctPolicy: dec(afterCorrect),
      correctEconomicNet: 0,
      recognitionByMonthOriginal: o.byMonth,
      recognitionByMonthReversal: r.byMonth,
    };
  });

  const poolLive = await resolveOrganizationGeneralPoolTotals(context);
  const poolStored = await sumOrganizationGeneralPoolTotals(context.db, ORG, currency);
  const rollup = await getOrganizationProjectRollup(context, { workKindFilter: 'all' });
  const direct = aggregateOrgCost(rollup.eligibleRows, currency).actual?.value ?? zeroMoney(currency);
  const companyLive = composeCompanyActual({
    currency,
    directProjectActual: direct,
    generalPool: fromNumericString(poolLive.pool, currency) ?? zeroMoney(currency),
    allocatedGeneralToProjects: fromNumericString(poolLive.allocated, currency) ?? zeroMoney(currency),
    unallocatableGeneral: fromNumericString(poolLive.unallocatable, currency) ?? zeroMoney(currency),
  });

  return {
    generatedAt: new Date().toISOString(),
    arcPairs: pairs,
    sumArcCorrectNet: dec(pairs.reduce((a, p) => a + p.netAfterFix_correctPolicy, 0)),
    sumArcBeforeBoth: dec(pairs.reduce((a, p) => a + p.netBeforeFix_bothRowsInPool, 0)),
    sumArcBrokenA1v1: dec(pairs.reduce((a, p) => a + p.netBrokenA1v1_excludeOriginalOnly, 0)),
    canonicalFromData: {
      directRollup: dec(direct.amount),
      generalPoolLive: dec(poolLive.pool),
      generalPoolStored: dec(poolStored.pool),
      companyActualLive: dec(companyLive.companyActual.amount),
      storedVsLivePoolGap: dec(dec(poolStored.pool) - dec(poolLive.pool)),
    },
    policy:
      'Eligible auto_pool: not void; adjusts_expense_id null; voids_expense_id null; no active finalized reversal on original.',
  };
});

writeFileSync('docs/audits/evidence/exlfy-arc-a1-reversal-proof-readonly.json', JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));