import { ClientsOrgDetailPage } from '@/modules/clients/ui/clients-org-detail-page';

interface PageProps {
  params: Promise<{ locale: string; clientId: string }>;
}

export default async function EmployeeClientDetailPage({ params }: PageProps) {
  const { locale, clientId } = await params;
  return (
    <div data-pf-region="employee"><ClientsOrgDetailPage
      clientId={clientId}
      routeBase="/employee/clients"
      surface="employee"
      locale={locale}
    /></div>
  );
}
