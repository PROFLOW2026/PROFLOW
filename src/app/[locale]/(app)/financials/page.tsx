import { redirect } from '@/shared/i18n/navigation';
import { setRequestLocale } from 'next-intl/server';

/** Canonical money home is overview — keep `/financials` as a stable entry. */
export default async function FinancialsIndexPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  redirect({ href: '/financials/overview', locale });
}
