import { notFound } from 'next/navigation';
import YearSummaryPrintPage from '@/app/[locale]/(app)/reports/year-summary/print/page';
import { withOrgContext } from '@/shared/auth/session';
import { assertEmployeeAppContext } from '@/modules/employee-app/application/session-guard';
import { employeeHasPermission } from '@/modules/employee-app/application/load-employee-app-context';
import { PERMISSIONS } from '@/shared/permissions/catalog';

export default async function EmployeeYearSummaryPrintPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string }>;
}) {
  const allowed = await withOrgContext(async (context) => {
    await assertEmployeeAppContext(context);
    return employeeHasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ);
  });
  if (!allowed) notFound();
  return <YearSummaryPrintPage searchParams={searchParams} />;
}
