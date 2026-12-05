import { expect, test } from '@playwright/test';
import {
  assertNoHorizontalPageScroll,
  expectDsSheet,
  gotoWithDs,
  setProductAxes,
  type DsValue,
} from '../helpers/ds-axis';

/**
 * Broader product interaction acceptance across the six visual designs.
 * Register under desktop-he-authenticated in playwright.config.ts.
 */

const DESIGNS: DsValue[] = ['off', 'a', 'b', 'c'];

test.describe('product DS interactions', () => {
  for (const ds of DESIGNS) {
    test(`projects sort/filter + row chrome under ds=${ds}`, async ({ page }) => {
      await setProductAxes(page.context(), { ds, theme: 'light', design: 'current' });
      await page.goto('/he-IL/projects?q=demo', { waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('data-pf-ds', ds, { timeout: 45_000 });
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 45_000 });
      await expectDsSheet(page, ds);
      await assertNoHorizontalPageScroll(page);

      const search = page.getByRole('searchbox').or(page.locator('input[type="search"]')).first();
      if (await search.isVisible().catch(() => false)) {
        await search.fill('demo');
        await expect(page).toHaveURL(/q=/);
      }

      // Scroll main content; ensure no horizontal drift.
      await page.mouse.wheel(0, 800);
      await page.waitForTimeout(200);
      await assertNoHorizontalPageScroll(page);
    });
  }

  test('theme light→dark→system keeps ds=a and sheet', async ({ page }) => {
    await gotoWithDs(page, '/he-IL/financials/overview', 'a');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 45_000 });

    for (const theme of ['dark', 'system', 'light'] as const) {
      await setProductAxes(page.context(), { ds: 'a', theme, design: 'current' });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.locator('html')).toHaveAttribute('data-pf-ds', 'a');
      await expectDsSheet(page, 'a');
      await assertNoHorizontalPageScroll(page);
    }
  });

  test('tablet viewport financials under ds=c', async ({ page }) => {
    await setProductAxes(page.context(), { ds: 'c', theme: 'light', design: 'current' });
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto('/he-IL/financials/overview', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('html')).toHaveAttribute('data-pf-ds', 'c', { timeout: 45_000 });
    await expectDsSheet(page, 'c');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 45_000 });
    await assertNoHorizontalPageScroll(page);
  });

  test('DS=off does not load /theme/ds sheets on today', async ({ page }) => {
    const themeDs: string[] = [];
    page.on('request', (req) => {
      if (/\/theme\/ds\//i.test(req.url())) themeDs.push(req.url());
    });
    await gotoWithDs(page, '/he-IL/today', 'off');
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 45_000 });
    await expectDsSheet(page, 'off');
    expect(themeDs, 'DS=off must not request design sheets').toEqual([]);
  });
});
