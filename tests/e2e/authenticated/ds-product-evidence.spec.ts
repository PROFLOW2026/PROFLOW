import { expect, test } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { gotoWithDs, setProductAxes, type DsValue } from '../helpers/ds-axis';

/**
 * Captures product screenshots (test fixtures only) for the delivery pack.
 * Output: docs/implementation/fp-delivery/product-evidence/screenshots/
 */

const OUT = path.join(process.cwd(), 'docs/implementation/fp-delivery/product-evidence/screenshots');

const ROUTES: Array<{ id: string; path: string; auth: boolean }> = [
  { id: 'marketing', path: '/he-IL', auth: false },
  { id: 'sign-in', path: '/he-IL/sign-in', auth: false },
  { id: 'today', path: '/he-IL/today', auth: true },
  { id: 'financials', path: '/he-IL/financials/overview', auth: true },
  { id: 'projects', path: '/he-IL/projects', auth: true },
  { id: 'expenses-form', path: '/he-IL/expenses/new', auth: true },
  { id: 'employee-login', path: '/he-IL/employee/login', auth: false },
  { id: 'contractor-sign-in', path: '/he-IL/contractor/sign-in', auth: false },
];

const DESIGNS: Array<{ id: string; ds: DsValue; theme: 'light' | 'dark' }> = [
  { id: 'off-light', ds: 'off', theme: 'light' },
  { id: 'a-light', ds: 'a', theme: 'light' },
  { id: 'a-dark', ds: 'a', theme: 'dark' },
  { id: 'b-light', ds: 'b', theme: 'light' },
  { id: 'c-light', ds: 'c', theme: 'light' },
];

test.describe('product DS evidence capture', () => {
  test.beforeAll(() => {
    fs.mkdirSync(OUT, { recursive: true });
  });

  test('desktop and mobile stills for representative routes', async ({ page, browser }) => {
    test.setTimeout(600_000);

    for (const design of DESIGNS) {
      for (const route of ROUTES) {
        const runner = route.auth
          ? page
          : await (async () => {
              const ctx = await browser.newContext();
              await setProductAxes(ctx, { ds: design.ds, theme: design.theme, design: 'current' });
              return ctx.newPage();
            })();

        if (route.auth) {
          await setProductAxes(page.context(), {
            ds: design.ds,
            theme: design.theme,
            design: 'current',
          });
        }

        await runner.setViewportSize({ width: 1440, height: 900 });
        await runner.goto(route.path, { waitUntil: 'domcontentloaded' });
        await expect(runner.locator('html')).toHaveAttribute('data-pf-ds', design.ds, {
          timeout: 45_000,
        });
        const desktopFile = path.join(OUT, `${route.id}-${design.id}-1440.png`);
        await runner.screenshot({ path: desktopFile, fullPage: false });

        await runner.setViewportSize({ width: 390, height: 844 });
        await runner.waitForTimeout(300);
        const mobileFile = path.join(OUT, `${route.id}-${design.id}-390.png`);
        await runner.screenshot({ path: mobileFile, fullPage: false });

        if (!route.auth) await runner.context().close();
      }
    }
  });

  test('video: DS picker round-trip on projects preserves query', async ({ browser }) => {
    test.setTimeout(180_000);
    const videoDir = path.join(OUT, '..', 'videos');
    fs.mkdirSync(videoDir, { recursive: true });
    const context = await browser.newContext({
      storageState: 'tests/e2e/.auth/owner.json',
      recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
      viewport: { width: 1280, height: 720 },
      locale: 'he-IL',
    });
    await setProductAxes(context, { ds: 'off', design: 'current', theme: 'light' });
    const page = await context.newPage();
    await page.goto('/he-IL/projects?q=demo', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 45_000 });

    const picker = page.getByLabel('מערכת עיצוב');
    await expect(picker).toBeVisible({ timeout: 20_000 });
    for (const step of ['a', 'b', 'c', 'off'] as const) {
      await picker.selectOption(step);
      await expect(page.locator('html')).toHaveAttribute('data-pf-ds', step, { timeout: 15_000 });
      await expect(page).toHaveURL(/q=/);
    }
    await context.close();
  });
});
