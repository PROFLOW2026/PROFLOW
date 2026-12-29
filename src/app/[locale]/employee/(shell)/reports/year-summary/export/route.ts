import { NextResponse } from 'next/server';
import { withOrgContext } from '@/shared/auth/session';
import { assertEmployeeAppContext } from '@/modules/employee-app/application/session-guard';
import { employeeHasPermission } from '@/modules/employee-app/application/load-employee-app-context';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { GET as yearSummaryExport } from '@/app/[locale]/(app)/reports/year-summary/export/route';

export async function GET(request: Request) {
  const allowed = await withOrgContext(async (context) => {
    await assertEmployeeAppContext(context);
    return employeeHasPermission(context, PERMISSIONS.PROJECT_FINANCIALS_READ);
  });
  if (!allowed) return new NextResponse(null, { status: 404 });
  return yearSummaryExport(request);
}
