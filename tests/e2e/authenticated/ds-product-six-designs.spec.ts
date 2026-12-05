import { expect, test } from '@playwright/test';
import { he } from '../fixtures/locales';
import {
  assertNoHorizontalPageScroll,
  expectActiveBrand,
  expectDsSheet,
  gotoWithDs,
  setProductAxes,
  type DesignValue,
  type DsValue,
} from '../helpers/ds-axis';

/**
 * Product acceptance — six visual designs on the real authenticated app.
 * Requires NEXT_PUBLIC_ENABLED_DS non-empty in the Playwright harness env.
 */

const DS_STEPS: DsValue[] = ['off', 'a', 'b', 'c'];
const LEGACY: DesignValue[] = ['current', 'v9', 'v10'];

test.describe('product DS six designs', () => {
  test('today + financials + projects honor each DS sheet and brand', async ({ page }) => {
    for (const ds of DS_STEPS) {
      await gotoWithDs(page, '/he-IL/today', ds);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 45_000 });
      await expectDsSheet(page, ds);
      if (ds !== 'off') await expectActiveBrand(page, ds);
      await assertNoHorizontalPageScroll(page);

      await page.goto('/he-IL/financials/overview', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('data-pf-ds', ds);
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 45_000 });
      await expectDsSheet(page, ds);
      await assertNoHorizontalPageScroll(page);

      await page.goto('/he-IL/projects', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('heading', { name: he.nav.projects, level: 1 })).toBeVisible({
        timeout: 45_000,
      });
      await expect(page.locator('[data-pf-region]').first()).toBeVisible();
      await assertNoHorizontalPageScroll(page);
    }
  });

  test('picker Off→A→B→C→Off keeps sort/filter query and restores legacy design cookie', async ({
    page,
  }) => {
    await setProductAxes(page.context(), { ds: 'off', design: 'v9', theme: 'light' });
    await page.goto('/he-IL/projects?q=רמת', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: he.nav.projects, level: 1 })).toBeVisible({
      timeout: 45_000,
    });
    await expect(page.locator('html')).toHaveAttribute('data-pf-design', 'v9');

    const picker = page.getByLabel('מערכת עיצוב');
    await expect(picker).toBeVisible({ timeout: 20_000 });

    for (const step of ['a', 'b', 'c', 'off'] as const) {
      await picker.selectOption(step);
      await expect(page.locator('html')).toHaveAttribute('data-pf-ds', step, { timeout: 15_000 });
      await expectDsSheet(page, step);
      // Design cookie must not be rewritten by DS picker.
      await expect(page.locator('html')).toHaveAttribute('data-pf-design', 'v9');
      await expect(page).toHaveURL(/q=/);
    }

    // Back to off: V9 landmarks may remount; design attr stays v9.
    await expect(page.locator('html')).toHaveAttribute('data-pf-ds', 'off');
    await expect(page.locator('html')).toHaveAttribute('data-pf-design', 'v9');
  });

  test('Current/V9/V10 still work when DS=off and stay visually inert while DS=a', async ({ page }) => {
    for (const design of LEGACY) {
      await setProductAxes(page.context(), { ds: 'off', design, theme: 'light' });
      await page.goto('/he-IL/today', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('data-pf-ds', 'off');
      await expect(page.locator('html')).toHaveAttribute('data-pf-design', design);
      await expectDsSheet(page, 'off');
    }

    await setProductAxes(page.context(), { ds: 'a', design: 'v10', theme: 'light' });
    await page.goto('/he-IL/today', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-pf-ds', 'a');
    await expect(page.locator('html')).toHaveAttribute('data-pf-design', 'v10');
    // Structural V9/V10 landmarks must not mount while DS is active.
    await expect(page.locator('[data-pf-design-landmark^="v9-"], [data-pf-design-landmark^="v10-"]')).toHaveCount(0);
    await expectDsSheet(page, 'a');
  });

  test('dark theme + DS=b and mobile viewport keep page usable', async ({ page }) => {
    await setProductAxes(page.context(), { ds: 'b', design: 'current', theme: 'dark' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/he-IL/expenses', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-pf-ds', 'b');
    await expect(page.locator('html')).toHaveClass(/dark/);
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 45_000 });
    await assertNoHorizontalPageScroll(page);
  });

  test('marketing public homepage loads Design C sheet and motion host when ds=c', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    await setProductAxes(context, { ds: 'c', theme: 'light' });
    const page = await context.newPage();
    await page.goto('/he-IL', { waitUntil: 'domcontentloaded' });
    // Signed-in owner storage is not applied in this context — public marketing.
    await expect(page.locator('html')).toHaveAttribute('data-pf-ds', 'c');
    await expectDsSheet(page, 'c');
    await expect(page.locator('[data-pf-region="marketing"]')).toBeVisible({ timeout: 30_000 });
    await context.close();
  });
});
