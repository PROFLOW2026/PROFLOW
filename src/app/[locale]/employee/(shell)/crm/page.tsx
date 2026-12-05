import { CrmOpportunitiesHubView } from '@/modules/crm/ui/crm-opportunities-hub-view';

export default async function EmployeeCrmPage() {
  return <div data-pf-region="employee"><CrmOpportunitiesHubView surface="employee" /></div>;
}
