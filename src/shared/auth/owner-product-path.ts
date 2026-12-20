import { stripLocalePrefix } from '@/shared/i18n/auth-locale';

const NON_OWNER_PREFIXES = [
  '/employee',
  '/contractor',
  '/sign-in',
  '/sign-up',
  '/login',
  '/onboarding',
  '/setup',
  '/auth',
  '/forgot-password',
  '/reset-password',
  '/invite',
  '/legal',
  '/privacy',
  '/terms',
  '/demo',
  '/dev',
] as const;

/** Owner AppShell routes: signed-in dashboard at `/` and `(app)` product pages. */
export function isOwnerProductPath(pathname: string): boolean {
  const path = stripLocalePrefix(pathname.split('?')[0] || '/');
  if (path === '/' || path === '') return true;
  return !NON_OWNER_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export function isOwnerDashboardPath(pathname: string): boolean {
  const path = stripLocalePrefix(pathname.split('?')[0] || '/');
  return path === '/' || path === '';
}
