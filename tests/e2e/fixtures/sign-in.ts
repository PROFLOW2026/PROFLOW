import { expect, type Page } from '@playwright/test';
import { SEED_PASSWORD } from '../harness/config';
import { he } from './locales';

/** Desktop viewport so sidebar nav (`lg:flex`) is visible during auth setup. */
export const E2E_DESKTOP_VIEWPORT = { width: 1440, height: 900 } as const;

function isLocaleHome(url: URL): boolean {
  return url.pathname === '/he-IL' || url.pathname === '/he-IL/';
}

function isAuthedPath(href: string): boolean {
  try {
    const url = new URL(href);
    return isLocaleHome(url) || /\/(onboarding|setup)\/?$/.test(url.pathname);
  } catch {
    return false;
  }
}

/**
 * Owner/worker setup and persona sign-in.
 *
 * Sign-in uses stable `#sign-in-*` ids and controlled React inputs so Playwright
 * `fill()` updates React state (native value setter alone does not).
 */
export async function waitForAuthenticatedShell(page: Page): Promise<void> {
  const shell = page.locator('[data-pf-shell="app"]');
  const nav = page.getByRole('navigation', { name: he.common.a11y.mainNavigation });
  const errorRetry = page.getByRole('button', { name: he.errors.errorPage.retry });

  // Next.js RSC streaming often never fires `load`; wait for URL commit only.
  await page.waitForURL((url) => isLocaleHome(url) || /\/(onboarding|setup)\/?$/.test(url.pathname), {
    timeout: 90_000,
    waitUntil: 'commit',
  });

  if (/\/(onboarding|setup)\/?$/.test(new URL(page.url()).pathname)) {
    await page.goto('/he-IL/', { waitUntil: 'commit' });
    await page.waitForURL((url) => isLocaleHome(url), { timeout: 30_000, waitUntil: 'commit' });
  }

  // Recover if the first post-auth RSC render hit the error boundary (common right after harness boot).
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await shell.isVisible().catch(() => false)) break;
    if (await errorRetry.isVisible().catch(() => false)) {
      await errorRetry.click();
      await page.waitForURL((url) => isLocaleHome(url), { timeout: 30_000, waitUntil: 'commit' });
      continue;
    }
    if (attempt < 2) {
      await page.goto('/he-IL/', { waitUntil: 'commit' });
      await page.waitForURL((url) => isLocaleHome(url), { timeout: 30_000, waitUntil: 'commit' });
    }
  }

  // Wait for shell without thrashing navigations (CI aborts in-flight RSC streams).
  if (!(await shell.isVisible().catch(() => false))) {
    await page.reload({ waitUntil: 'commit', timeout: 60_000 }).catch(() => undefined);
  }
  await expect(shell).toBeVisible({ timeout: 90_000 });
  await expect(nav).toBeVisible({ timeout: 45_000 });
}

export async function signInThroughForm(
  page: Page,
  email: string,
  { expectDashboard = true }: { expectDashboard?: boolean } = {},
): Promise<void> {
  await page.context().clearCookies();
  await page.setViewportSize(E2E_DESKTOP_VIEWPORT);
  await page.goto('/he-IL/sign-in', { waitUntil: 'domcontentloaded' });
  const emailField = page.locator('#sign-in-email');
  const rscCrash = page.getByText('Unexpected end of JSON input');
  for (let attempt = 0; attempt < 3; attempt++) {
    if (await emailField.isVisible().catch(() => false)) break;
    if (await rscCrash.isVisible().catch(() => false)) {
      await page.reload({ waitUntil: 'domcontentloaded' });
      continue;
    }
    if (attempt < 2) await page.waitForTimeout(2_000);
  }
  await expect(emailField).toBeVisible({ timeout: 30_000 });

  const submitSignIn = async () => {
    await page.locator('#sign-in-email').fill(email);
    await page.locator('#sign-in-password').fill(SEED_PASSWORD);
    await expect(page.locator('#sign-in-email')).toHaveValue(email);
    await expect(page.locator('#sign-in-password')).toHaveValue(SEED_PASSWORD);
    await page.getByRole('button', { name: he.auth.signIn.submit }).click();
  };

  await submitSignIn();

  if (!expectDashboard) return;

  // next dev webpack: first POST /sign-in often 500 ("Manifest file is empty" /
  // truncated RSC JSON) then remounts the form. Retry is ENV, not a product bypass.
  for (let attempt = 0; attempt < 4; attempt++) {
    const leftSignIn = await page
      .waitForURL(
        (url) => isLocaleHome(url) || /\/(onboarding|setup)\/?$/.test(url.pathname),
        { timeout: 45_000, waitUntil: 'commit' },
      )
      .then(() => true)
      .catch(() => false);
    if (leftSignIn || isAuthedPath(page.url())) break;

    const jsonCrash = page.getByText('Unexpected end of JSON input');
    try {
      if (await jsonCrash.isVisible().catch(() => false)) {
        await page.reload({ waitUntil: 'commit' });
      } else if (page.url().includes('/sign-in') && (await emailField.isVisible().catch(() => false))) {
        // Form remounted in place; do not goto (races the delayed login redirect).
      } else {
        await page.goto('/he-IL/sign-in', { waitUntil: 'commit' });
      }
    } catch (err) {
      const msg = String(err);
      if (/interrupted by another navigation/i.test(msg) && isAuthedPath(page.url())) break;
      if (!/interrupted by another navigation/i.test(msg)) throw err;
    }
    if (isAuthedPath(page.url())) break;
    await expect(page.locator('#sign-in-email')).toBeVisible({ timeout: 30_000 });
    await submitSignIn();
  }

  await waitForAuthenticatedShell(page);
}
