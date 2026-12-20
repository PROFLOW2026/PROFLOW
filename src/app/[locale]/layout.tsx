import type { Metadata, Viewport } from 'next';
import { hasLocale } from 'next-intl';
import { getMessages, getTranslations, setRequestLocale } from 'next-intl/server';
import { cookies } from 'next/headers';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { OwnerProductShell } from '@/components/shell/owner-product-shell';
import { ToastProvider } from '@/components/ui/toast';
import { TooltipProvider } from '@/components/ui/tooltip';
import { PwaBootstrap } from '@/modules/offline/ui/pwa-bootstrap';
import { IntlClientProvider } from '@/shared/i18n/intl-client-provider';
import { ROOT_CLIENT_MESSAGE_NAMESPACES } from '@/shared/i18n/config';
import { pickClientMessages } from '@/shared/i18n/pick-client-messages';
import { LocaleDocumentAttributes } from '@/shared/i18n/locale-document-attributes';
import { routing } from '@/shared/i18n/routing';
import { getThemeBootstrap } from '@/shared/theme/get-theme-bootstrap';
import { ThemeProvider } from '@/shared/theme/theme-provider';
import { StyleProvider } from '@/shared/theme/style/style-provider';
import { DesignProvider } from '@/shared/theme/design/design-provider';
import { DsProvider } from '@/shared/theme/ds/ds-provider';
import { DS_COOKIE_NAME, isDsFlagEnabled, resolveProductDs } from '@/shared/theme/ds/resolve';
import { ThemeColorSync } from '@/shared/theme/theme-color-sync';
import { PWA_THEME_COLOR_DARK, PWA_THEME_COLOR_LIGHT } from '@/shared/theme/pwa-theme-colors';

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // The mobile surface is a first-class product, not a zoomed page (doc 62).
  viewportFit: 'cover',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: PWA_THEME_COLOR_LIGHT },
    { media: '(prefers-color-scheme: dark)', color: PWA_THEME_COLOR_DARK },
  ],
  colorScheme: 'light dark',
};

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'common' });

  return {
    title: { default: t('appName'), template: `%s · ${t('appName')}` },
    description: t('appName'),
    applicationName: t('appName'),
    manifest: '/manifest.webmanifest',
    appleWebApp: {
      capable: true,
      title: t('appName'),
      statusBarStyle: 'default',
    },
    icons: [
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' },
    ],
  };
}

export default async function LocaleLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();

  // Required for static rendering of locale segments.
  setRequestLocale(locale);

  // Server Components still see full catalogs via getRequestConfig.
  // Client flights carry only universal shell namespaces; app/auth/marketing scopes nest below.
  const cookieStore = await cookies();
  const ds = resolveProductDs(cookieStore.get(DS_COOKIE_NAME)?.value, isDsFlagEnabled());
  const [clientMessages, themeBootstrap] = await Promise.all([
    pickClientMessages(await getMessages(), ROOT_CLIENT_MESSAGE_NAMESPACES),
    getThemeBootstrap(),
  ]);

  return (
    <IntlClientProvider locale={locale} messages={clientMessages}>
      <ThemeProvider preference={themeBootstrap.preference} userId={themeBootstrap.userId}>
        <StyleProvider style={themeBootstrap.style} userId={themeBootstrap.userId}>
        <DesignProvider design={themeBootstrap.design}>
        <DsProvider ds={ds}>
        <ThemeColorSync />
        <LocaleDocumentAttributes />
        <PwaBootstrap />
        <TooltipProvider delayDuration={200}>
          <ToastProvider>
            <OwnerProductShell>{children}</OwnerProductShell>
          </ToastProvider>
        </TooltipProvider>
        </DsProvider>
        </DesignProvider>
        </StyleProvider>
      </ThemeProvider>
    </IntlClientProvider>
  );
}
