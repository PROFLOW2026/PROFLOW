import { ChangesOrgListView } from '@/modules/commercial/ui/changes-org-list-view';

export default function EmployeeChangesPage() {
  return <div data-pf-region="employee"><ChangesOrgListView routeBase="/employee/changes" surface="employee" /></div>;
}
