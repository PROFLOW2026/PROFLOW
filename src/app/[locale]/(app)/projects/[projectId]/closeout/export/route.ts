import { withOrgContext } from '@/shared/auth/session';
import { loadProjectCloseReport } from '@/modules/closeout/application/load-project-close-report';

function csvEscape(value: string): string {
  if (value.includes(',') || value.includes('"') || value.includes('\n')) {
    return `"${value.replaceAll('"', '""')}"`;
  }
  return value;
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ projectId: string }> },
) {
  const { projectId } = await context.params;
  const csv = await withOrgContext(async (org) => {
    const report = await loadProjectCloseReport(org, projectId);
    const rows = [
      ['field', 'value'],
      ['projectName', report.projectName],
      ['clientName', report.clientName ?? ''],
      ['startDate', report.startDate ?? ''],
      ['executionCompletedOn', report.executionCompletedOn ?? ''],
      ['handedOverOn', report.handedOverOn ?? ''],
      ['durationDays', report.durationDays == null ? '' : String(report.durationDays)],
      ['originalContract', report.originalContract?.amount ?? ''],
      ['currentContract', report.currentContract?.amount ?? ''],
      ['approvedChanges', report.approvedChanges?.amount ?? ''],
      ['budgetAmount', report.budgetAmount?.amount ?? ''],
      ['budgetVariance', report.budgetVariance?.amount ?? ''],
      ['billed', report.billed.amount],
      ['collected', report.collected.amount],
      ['unbilled', report.unbilled?.amount ?? ''],
      ['totalDebt', report.outstanding.amount],
      ['held', report.held.amount],
      ['available', report.available.amount],
      ['recognizedCost', report.lifetimeCost.amount],
      ['warrantyCost', report.warrantyCost.amount],
      ['materials', report.materialsNet.amount],
      ['labor', report.laborActual.amount],
      ['laborHours', report.laborHours],
      ['laborDays', String(report.laborDays)],
      ['vendors', report.vendorActual.amount],
      ['expectedCost', report.expectedCost.amount],
      ['allocatedGeneral', report.allocatedGeneral.amount],
      ['committedOpen', report.committedOpen.amount],
      ['openAp', report.openApPayable.amount],
      ['lateIncome', report.lateIncome.amount],
      ['cashCollected', report.cashCollected.amount],
      ['actualProfit', report.actualProfit?.amount ?? ''],
      ['profitAtClose', report.profitAtClose?.amount ?? ''],
      ['temporary', report.resultTemporary ? 'true' : 'false'],
    ];
    return rows.map((row) => row.map(csvEscape).join(',')).join('\n');
  });

  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="project-close-report.csv"`,
    },
  });
}
