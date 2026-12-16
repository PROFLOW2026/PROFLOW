import { getOrganizationReportsAnalytics } from '@/modules/financials';
import { ReportsAnalyticsView } from '@/modules/financials/ui';
import type { ReportsSection } from '@/modules/financials/domain/reports-section';
import { withOrgContext } from '@/shared/auth/session';

export async function ReportsAnalyticsLoader({
  workKindFilter,
  section,
  fromDate,
  toDate,
}: {
  workKindFilter: string;
  section: ReportsSection | null;
  fromDate?: string;
  toDate?: string;
}) {
  const loaded = await withOrgContext(async (context) => {
    const { resolveBusinessProfitabilityAllocationMode } = await import(
      '@/modules/financials/application/business-profitability-allocation-mode-preference'
    );
    const [analytics, allocationMode] = await Promise.all([
      getOrganizationReportsAnalytics(context, { workKindFilter, fromDate, toDate }),
      resolveBusinessProfitabilityAllocationMode(context),
    ]);
    return { analytics, allocationMode };
  });

  return (
    <ReportsAnalyticsView
      analytics={loaded.analytics}
      focusSection={section}
      allocationMode={loaded.allocationMode}
    />
  );
}
