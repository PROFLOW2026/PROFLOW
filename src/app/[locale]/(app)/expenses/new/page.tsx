import { MainAppPage, MainAppSection } from '@/components/patterns/main-app';
﻿import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { PageHeader } from '@/components/ui/page-header';
import { ContextualBackLink } from '@/components/ui/contextual-back-link';
import { Button } from '@/components/ui/button';
import { listInventoryItemsForOrg } from '@/modules/assets';
import { listCostCategoriesForOrg, listProjectsForOrg, listWorkPackagesForOrg } from '@/modules/expenses';
import { listBusinessCatalog } from '@/modules/business-catalog';
import { listApBillOverlapCandidates } from '@/modules/financials';
import { listApBillsForOrg } from '@/modules/ap';
import { resolveApplicableDefaultTax } from '@/modules/tax';
import { listVendorsForOrg } from '@/modules/vendors';
import { listActivePaymentInstruments } from '@/modules/payment-instruments';
import { hasPermission } from '@/shared/permissions/assert';
import { PERMISSIONS } from '@/shared/permissions/catalog';
import { getShellContext } from '@/shared/auth/session';
import { withOrgContext } from '@/shared/auth/session';
import { todayInTimeZone } from '@/shared/dates';
import { Link } from '@/shared/i18n/navigation';
import { ExpenseCaptureForm } from './expense-capture-form';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'expenses' });
  return { title: t('capture.title') };
}

export default async function NewExpensePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const t = await getTranslations('expenses');
  const tCommon = await getTranslations('common');
  const shell = await getShellContext();
  const params = await searchParams;
  const preselectedProjectId = typeof params.projectId === 'string' ? params.projectId : undefined;

  const [projects, categories, workPackages, vendors, paymentTerms, taxRatePercent, apBillOverlapCandidates, supplierBillReferences, inventoryItems, paymentInstruments] =
    await withOrgContext(
    async (context) => {
      const canReadAp = hasPermission(context, PERMISSIONS.AP_READ);
      const canManageAssets = hasPermission(context, PERMISSIONS.ASSETS_MANAGE);
      const projectRows = await listProjectsForOrg(context);
      const categoryRows = await listCostCategoriesForOrg(context);
      const packages = preselectedProjectId
        ? await listWorkPackagesForOrg(context, preselectedProjectId)
        : [];
      const vendorRows = hasPermission(context, PERMISSIONS.VENDORS_READ)
        ? await listVendorsForOrg(context, { status: 'active' }).catch(() => [])
        : [];
      const termRows = await listBusinessCatalog(context, 'payment_term').catch(() => []);
      const tax = await resolveApplicableDefaultTax(
        context,
        todayInTimeZone(context.organization.timezone),
      );
      const apCandidates = canReadAp
        ? await listApBillOverlapCandidates(context.db, context.organizationId)
        : [];
      const billReferences = canReadAp
        ? await listApBillsForOrg(context, { limit: 200 })
            .then((rows) =>
              rows.map((bill) => ({
                id: bill.id,
                vendorId: bill.vendorId,
                reference: bill.reference,
                status: bill.status,
              })),
            )
            .catch(() => [])
        : [];
      const inventoryRows = canManageAssets
        ? await listInventoryItemsForOrg(context).catch(() => [])
        : [];
      const instruments = await listActivePaymentInstruments(
        context.db,
        context.organizationId,
      ).catch(() => []);
      return [
        projectRows,
        categoryRows,
        packages,
        vendorRows,
        termRows.map((term) => ({ id: term.id, name: term.name })),
        tax.resolved?.ratePercent ?? null,
        apCandidates,
        billReferences,
        inventoryRows.map((item) => ({ id: item.id, name: item.name, unit: item.unit })),
        instruments,
      ] as const;
    },
  );

  const defaultToday = shell
    ? todayInTimeZone(shell.organization.timezone)
    : todayInTimeZone('Asia/Jerusalem');

  const defaultCurrency = shell?.organization.baseCurrency ?? 'ILS';

  return (
    <MainAppPage data-pf-region="finance">
      <PageHeader
        title={t('capture.title')}
        description={t('capture.subtitle')}
        breadcrumb={
          <ContextualBackLink href="/expenses">{t('backToList')}</ContextualBackLink>
        }
        actions={
          <Button asChild variant="ghost" size="sm">
            <Link href="/expenses">{tCommon('actions.cancel')}</Link>
          </Button>
        }
      />
      <MainAppSection>
        <ExpenseCaptureForm
        defaultCurrency={defaultCurrency}
        projects={projects}
        categories={categories}
        workPackages={workPackages}
        paymentTerms={paymentTerms}
        vendors={vendors.map((vendor) => ({
          id: vendor.id,
          name: vendor.name,
          defaultPaymentTermId: vendor.defaultPaymentTermId,
        }))}
        inventoryItems={inventoryItems}
        initialProjectId={preselectedProjectId}
        taxRatePercent={taxRatePercent}
        apBillOverlapCandidates={apBillOverlapCandidates}
        supplierBillReferences={supplierBillReferences}
        paymentInstruments={paymentInstruments}
        defaultToday={defaultToday}
      />
    
      </MainAppSection>
    </MainAppPage>
  );
}
