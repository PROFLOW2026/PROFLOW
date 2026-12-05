import { ExpensesOrgListPage } from '@/modules/expenses/ui/expenses-org-list-page';

export default async function EmployeeExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <div data-pf-region="employee"><ExpensesOrgListPage
      routeBase="/employee/expenses"
      surface="employee"
      searchParams={searchParams}
    /></div>
  );
}
