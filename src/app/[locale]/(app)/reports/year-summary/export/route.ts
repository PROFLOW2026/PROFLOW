import { withOrgContext } from '@/shared/auth/session';
import { todayInTimeZone } from '@/shared/dates';
import { loadYearSummary } from '@/modules/financials/application/load-year-summary';

function csvEscape(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const { ensureOrgMorningFinancialsCurrent } = await import(
    '@/modules/financials/application/ensure-org-morning-financials'
  );
  await ensureOrgMorningFinancialsCurrent();

  const csv = await withOrgContext(async (context) => {
    const today = todayInTimeZone(context.organization.timezone);
    const year = Number(url.searchParams.get('year')) || Number(today.slice(0, 4));
    const report = await loadYearSummary(context, year);
    const rows = [
      ['field', 'amount', 'currency'],
      ['recognizedCostNet', report.recognizedCostNet.amount, report.recognizedCostNet.currency],
      ['purchasesNet', report.purchasesNet.amount, report.purchasesNet.currency],
      ['materialsNet', report.materialsNet.amount, report.materialsNet.currency],
      ['billedGross', report.billedGross.amount, report.billedGross.currency],
      ['collectedGross', report.collectedGross.amount, report.collectedGross.currency],
      ['creditNotesGross', report.creditNotesGross.amount, report.creditNotesGross.currency],
      ['advancesGross', report.advancesGross.amount, report.advancesGross.currency],
      ['clientOpeningDebt', report.clientOpeningDebt.amount, report.clientOpeningDebt.currency],
      ['clientTotalDebt', report.clientTotalDebt.amount, report.clientTotalDebt.currency],
      ['clientHeld', report.clientHeld.amount, report.clientHeld.currency],
      ['clientAvailable', report.clientAvailable.amount, report.clientAvailable.currency],
      ['clientDueNow', report.clientDueNow.amount, report.clientDueNow.currency],
      ['vendorOpeningDebt', report.vendorOpeningDebt.amount, report.vendorOpeningDebt.currency],
      ['vendorTotalDebt', report.vendorTotalDebt.amount, report.vendorTotalDebt.currency],
      ['vendorHeld', report.vendorHeld.amount, report.vendorHeld.currency],
      ['vendorAvailable', report.vendorAvailable.amount, report.vendorAvailable.currency],
      ['vendorDueNow', report.vendorDueNow.amount, report.vendorDueNow.currency],
      ['laborHours', report.laborHours, ''],
      ['laborDays', String(report.laborDays), ''],
      ['lifetimeRecognizedCostNet', report.lifetimeRecognizedCostNet.amount, report.lifetimeRecognizedCostNet.currency],
      ['incurredCostNet', report.incurredCostNet.amount, report.incurredCostNet.currency],
      ['liabilitiesNet', report.liabilitiesNet.amount, report.liabilitiesNet.currency],
      ['subcontractorsNet', report.subcontractorsNet.amount, report.subcontractorsNet.currency],
      ['generalExpensesNet', report.generalExpensesNet.amount, report.generalExpensesNet.currency],
      ['clientRetentionReleased', report.clientRetentionReleased.amount, report.clientRetentionReleased.currency],
      ['vendorRetentionReleased', report.vendorRetentionReleased.amount, report.vendorRetentionReleased.currency],
    ];
    if (report.ownerSalaryNet) {
      rows.push(['ownerSalaryNet', report.ownerSalaryNet.amount, report.ownerSalaryNet.currency]);
    }
    if (report.allocatedGeneralNet) {
      rows.push(['allocatedGeneralNet', report.allocatedGeneralNet.amount, report.allocatedGeneralNet.currency]);
    }
    if (report.cashFlowNet) {
      rows.push(['cashFlowNet', report.cashFlowNet.amount, report.cashFlowNet.currency]);
    }
    if (report.cashPaidGross) {
      rows.push(['cashPaidGross', report.cashPaidGross.amount, report.cashPaidGross.currency]);
    }
    if (report.employerCostNet) {
      rows.push(['employerCostNet', report.employerCostNet.amount, report.employerCostNet.currency]);
    }
    if (report.contractProfitNet) {
      rows.push(['contractProfitNet', report.contractProfitNet.amount, report.contractProfitNet.currency]);
    }
    if (report.expectedCostNet) {
      rows.push(['expectedCostNet', report.expectedCostNet.amount, report.expectedCostNet.currency]);
    }
    if (report.privateWorksAgreedNet) {
      rows.push([
        'privateWorksAgreedNet',
        report.privateWorksAgreedNet.amount,
        report.privateWorksAgreedNet.currency,
      ]);
    }
    return rows.map((row) => row.map(csvEscape).join(',')).join('\n');
  });

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="year-summary.csv"`,
    },
  });
}
