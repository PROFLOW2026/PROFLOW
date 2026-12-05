import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ProductMark } from '@/components/brand/product-mark';
import { EmployeeLoginForm } from '@/modules/employee-app/ui/employee-login-form';
import { LocaleSwitcherInline } from '@/shared/i18n/locale-switcher-inline';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'employeeApp' });
  return { title: t('login.title') };
}

export default async function EmployeeLoginPage({
  searchParams,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = (await searchParams) ?? {};
  const defaultUsername =
    typeof raw.u === 'string'
      ? raw.u
      : typeof raw.username === 'string'
        ? raw.username
        : '';
  const tCommon = await getTranslations('common');

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-8">
      <div className="mb-6 flex min-w-0 justify-center">
        <ProductMark variant="auth" label={tCommon('appName')} />
      </div>
      <LocaleSwitcherInline className="mb-6" />
      <div
        className="w-full min-w-0 rounded-xl border border-[var(--pf-border-default)] bg-[var(--pf-bg-surface)] p-4 shadow-[var(--pf-shadow-sm)] sm:p-6"
        data-pf-slot="auth-card"
      >
        <EmployeeLoginForm defaultUsername={defaultUsername} />
      </div>
    </div>
  );
}
