import { expect, test } from '@playwright/test';
import { assertNoHorizontalPageScroll, gotoWithDs, setProductAxes } from '../helpers/ds-axis';

/**
 * Three-surface product smoke under DS=a (representative) plus employee/contractor routes
 * when available with the owner storage state (owner can open employee/contractor only if
 * the harness seeds allow — otherwise assert public auth chrome).
 */

test.describe('product DS three surfaces', () => {
  test('owner shell exposes app shell landmark under DS=a', async ({ page }) => {
    await gotoWithDs(page, '/he-IL/today', 'a');
    await expect(page.locator('[data-pf-shell="app"]')).toBeVisible({ timeout: 45_000 });
    await expect(page.locator('[data-pf-ds-nav="editorial"]').first()).toBeVisible();
    await assertNoHorizontalPageScroll(page);
  });

  test('employee public login region is auth under DS=b', async ({ browser }) => {
    const context = await browser.newContext();
    await setProductAxes(context, { ds: 'b', theme: 'light' });
    const page = await context.newPage();
    await page.goto('/he-IL/employee/login', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-pf-ds', 'b');
    await expect(page.locator('[data-pf-region="auth"]')).toBeVisible({ timeout: 30_000 });
    await assertNoHorizontalPageScroll(page);
    await context.close();
  });

  test('contractor sign-in region is auth under DS=c', async ({ browser }) => {
    const context = await browser.newContext();
    await setProductAxes(context, { ds: 'c', theme: 'light' });
    const page = await context.newPage();
    await page.goto('/he-IL/contractor/sign-in', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-pf-ds', 'c');
    await expect(page.locator('[data-pf-region="auth"]')).toBeVisible({ timeout: 30_000 });
    await assertNoHorizontalPageScroll(page);
    await context.close();
  });

  test('locales he/en/ar/ru keep dir and DS cookie', async ({ page }) => {
    const locales: Array<{ path: string; dir: 'rtl' | 'ltr' }> = [
      { path: '/he-IL/today', dir: 'rtl' },
      { path: '/en/today', dir: 'ltr' },
      { path: '/ar/today', dir: 'rtl' },
      { path: '/ru/today', dir: 'ltr' },
    ];
    await setProductAxes(page.context(), { ds: 'a', theme: 'light' });
    for (const { path, dir } of locales) {
      await page.goto(path, { waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('dir', dir, { timeout: 45_000 });
      await expect(page.locator('html')).toHaveAttribute('data-pf-ds', 'a');
    }
  });
});
