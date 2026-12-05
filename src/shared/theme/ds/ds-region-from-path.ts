import { classifyDesignHref, type DesignRouteFamily } from '@/shared/theme/design/route-family';

/**
 * Stable product region id for DS CSS / coverage.
 * Prefer an explicit `data-pf-region` on the page when present; otherwise the
 * design frame derives one from the live pathname so every signed-in route is covered.
 */
export function dsRegionFromPathname(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  const localeMaybe = parts[0];
  const rest =
    localeMaybe === 'he-IL' || localeMaybe === 'en' || localeMaybe === 'ru' || localeMaybe === 'ar'
      ? parts.slice(1)
      : parts;
  const path = rest.join('/');

  if (path.startsWith('employee')) return 'employee';
  if (path.startsWith('contractor')) return 'contractor';
  if (
    path.startsWith('sign-') ||
    path.startsWith('forgot') ||
    path.startsWith('reset') ||
    path.startsWith('accept-invite') ||
    path.startsWith('portal-access') ||
    path.startsWith('onboarding') ||
    path.startsWith('setup') ||
    path.startsWith('demo') ||
    path.startsWith('legal') ||
    path.startsWith('portal')
  ) {
    return 'auth';
  }
  if (path === '' || path.startsWith('live/') || path === 'live') return path === '' ? 'marketing' : 'live';

  const family = classifyDesignHref(pathname);
  return regionFromFamily(family, path);
}

function regionFromFamily(family: DesignRouteFamily, path: string): string {
  switch (family) {
    case 'finance':
      return 'finance';
    case 'settings':
      return 'settings';
    case 'engine':
      return 'field';
    case 'print':
      return 'print';
    case 'project-home':
      return 'projects';
    case 'surface-home':
      return path.startsWith('today') || path === 'today' ? 'today' : 'operations';
    case 'home-dual':
      return 'marketing';
    case 'public-auth':
      return 'auth';
    case 'public-live':
      return 'live';
    case 'dev-harness':
      return 'dev';
    case 'form':
    case 'detail':
    case 'list':
    default: {
      const top = path.split('/')[0] || 'app';
      if (top === 'projects') return 'projects';
      if (top === 'expenses' || top === 'billing' || top === 'ap' || top === 'vendors') return 'finance';
      if (top === 'workforce' || top === 'attendance') return 'people';
      if (top === 'documents' || top === 'company-files') return 'documents';
      if (top === 'tasks') return 'tasks';
      return top;
    }
  }
}
