import { DS_COOKIE_NAME, type DsPreference } from './resolve';

const ONE_YEAR_SECONDS = 60 * 60 * 24 * 365;

export function writeClientDsCookie(preference: DsPreference): void {
  if (typeof document === 'undefined') return;
  const secure = window.location.protocol === 'https:' ? '; secure' : '';
  document.cookie = `${DS_COOKIE_NAME}=${preference}; path=/; max-age=${ONE_YEAR_SECONDS}; samesite=lax${secure}`;
}
