import { QuotesOrgListView } from '@/modules/quotes/ui/quotes-org-list-view';

export default function EmployeeQuotesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <div data-pf-region="employee"><QuotesOrgListView routeBase="/employee/quotes" surface="employee" searchParams={searchParams} /></div>
  );
}
