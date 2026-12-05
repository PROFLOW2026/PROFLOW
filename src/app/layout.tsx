import { cookies } from 'next/headers';
import { Noto_Sans, Noto_Sans_Hebrew } from 'next/font/google';
import type { ReactNode } from 'react';
import { getRequestPathname } from '@/shared/http/request-pathname';
import { LOCALE_COOKIE_NAME } from '@/shared/i18n/auth-locale';
import { documentLocale } from '@/shared/i18n/bare-path';
import { LOCALE_METADATA } from '@/shared/i18n/config';
import { cn } from '@/shared/ui/cn';
import { ThemeBootScript } from '@/shared/theme/theme-boot-script';
import { STYLE_COOKIE_NAME, normalizeStylePreference } from '@/shared/theme/style/config';
import { DESIGN_COOKIE_NAME, normalizeDesignPreference } from '@/shared/theme/design/config';
import { DS_COOKIE_NAME, isDsFlagEnabled, resolveProductDs } from '@/shared/theme/ds/resolve';
import { premiumFont } from '@/shared/theme/styles/premium-font';
import './globals.css';

/* Body 400 + heading 600 only — fewer next/font files at build on the 8 GB builder.
 * Arabic uses a CSS stylesheet (see globals.css) instead of next/font — Turbopack
 * currently breaks on Noto_Sans_Arabic ("queries have exactly one entry"). */
const notoSans = Noto_Sans({
  subsets: ['latin', 'cyrillic'],
  weight: ['400', '600'],
  display: 'swap',
  variable: '--font-noto-sans',
});

const notoHebrew = Noto_Sans_Hebrew({
  subsets: ['hebrew'],
  weight: ['400', '600'],
  display: 'swap',
  variable: '--font-noto-hebrew',
});

/**
 * Next.js requires `<html>` and `<body>` here. `lang`/`dir` follow the URL
 * locale when the path includes one (`/en` stays LTR even if the cookie is
 * Hebrew). The locale cookie is the fallback for bare paths. Client navigation
 * stays in sync via `LocaleDocumentAttributes` inside `[locale]/layout.tsx`.
 */
export default async function RootLayout({ children }: { children: ReactNode }) {
  const cookieStore = await cookies();
  const pathname = await getRequestPathname();
  const locale = documentLocale(pathname, cookieStore.get(LOCALE_COOKIE_NAME)?.value);
  const metadata = LOCALE_METADATA[locale];
  const style = normalizeStylePreference(cookieStore.get(STYLE_COOKIE_NAME)?.value);
  const design = normalizeDesignPreference(cookieStore.get(DESIGN_COOKIE_NAME)?.value);
  const ds = resolveProductDs(cookieStore.get(DS_COOKIE_NAME)?.value, isDsFlagEnabled());

  return (
    <html
      lang={metadata.htmlLang}
      dir={metadata.dir}
      data-pf-style={style}
      data-pf-design={design}
      data-pf-ds={ds}
      className={cn(notoSans.variable, notoHebrew.variable, premiumFont.variable)}
      suppressHydrationWarning
    >
      <head>
        {/* Boot before paint in <head> — avoids body-child hydration churn with React. */}
        <ThemeBootScript />
      </head>
      <body
        className="min-h-dvh min-w-0 max-w-full bg-page text-content antialiased"
        dir={metadata.dir}
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
