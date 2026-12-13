import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { SEED_PASSWORD } from './harness/config';

const seed = JSON.parse(
  readFileSync(path.join(process.cwd(), 'docs/audits/private-works-acceptance/seed.json'), 'utf8'),
) as { acceptanceId: string; plainId?: string };
const outDir = path.join(process.cwd(), 'docs/audits/private-works-acceptance');
const projectUrl = `/he-IL/projects/${seed.acceptanceId}?tab=privateWorks`;

async function signIn(page: Page): Promise<void> {
  await page.goto('/he-IL/sign-in', { waitUntil: 'domcontentloaded' });
  await page.locator('#sign-in-email').fill('owner@e2e.test');
  await page.locator('#sign-in-password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'כניסה' }).click();
  await expect(page.locator('[data-pf-shell="app"]')).toBeVisible({ timeout: 90_000 });
}

async function shot(page: Page, name: string): Promise<void> {
  await page.screenshot({ path: path.join(outDir, `${name}.png`), fullPage: true });
}

async function noHorizontalScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(1);
}

test.describe('private works browser acceptance', () => {
  test.setTimeout(600_000);

  test('creates, bills, collects and shows the split without changing ordinary screens', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page);
    await page.goto(projectUrl, { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'עבודות פרטיות' })).toBeVisible({ timeout: 60_000 });
    await shot(page, '01-list-desktop');
    await noHorizontalScroll(page);

    await page.getByRole('button', { name: 'עבודה חדשה' }).click();
    const create = page.getByRole('dialog').locator('form');
    await create.locator('input[name="label"]').fill('דירה 12');
    await create.locator('input[name="amount"]').fill('25000');
    await create.getByRole('radio', { name: 'ללא מע״מ' }).click();
    await shot(page, '02-new-work');
    await create.getByRole('button', { name: 'שמירה' }).click();
    await expect(page.getByRole('heading', { name: 'דירה 12' })).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: 'חיוב חדש' })).toBeVisible();
    await page.getByRole('button', { name: 'חיוב חדש' }).click();
    const bill = page.getByRole('dialog').locator('form');
    await bill.locator('input[name="amount"]').fill('12000');
    await bill.locator('input[name="issueDate"]').fill('2026-12-02');
    await bill.getByRole('button', { name: 'חיוב חדש' }).click();
    await expect(page.getByRole('button', { name: 'רישום תשלום' })).toBeVisible({ timeout: 60_000 });

    await page.getByRole('button', { name: 'רישום תשלום' }).click();
    const pay = page.getByRole('dialog').locator('form');
    await pay.locator('input[name="amount"]').fill('5000');
    await pay.locator('input[name="paymentDate"]').fill('2026-12-02');
    await shot(page, '04-record-payment');
    await pay.getByRole('button', { name: 'רישום תשלום' }).click();
    await expect(page.getByRole('button', { name: 'רישום תשלום' })).toBeEnabled({ timeout: 60_000 });
    await page.getByRole('button', { name: 'רישום תשלום' }).click();
    const payAgain = page.getByRole('dialog').locator('form');
    await payAgain.locator('input[name="amount"]').fill('3000');
    await payAgain.locator('input[name="paymentDate"]').fill('2026-12-10');
    await payAgain.getByRole('button', { name: 'רישום תשלום' }).click();
    await expect(page.getByText('8,000.00').first()).toBeVisible({ timeout: 60_000 });
    await shot(page, '03-work-with-money');

    await page.locator('[data-pf-private-fold="more"] > summary').click();
    const links = page.locator('[data-pf-private-fold="links"]');
    await links.locator('summary').click();
    await shot(page, '05-labor-links');
    await shot(page, '06-expense-links');
    const labor = links.locator('input[type="checkbox"][name="timeEntryId"]');
    if (await labor.count()) {
      await labor.first().check();
      await links.getByRole('button', { name: 'שיוך השעות שנבחרו' }).click();
      await expect(page.getByRole('button', { name: 'הסרה' }).first()).toBeVisible({ timeout: 60_000 });
    }
    const source = links.locator('select[name="source"]');
    if (await source.count()) {
      await links.locator('input[name="amountNet"]').fill('1000');
      await links.getByRole('button', { name: 'שיוך הוצאה או חשבון ספק' }).click();
      await expect(page.getByRole('button', { name: 'הסרה' }).first()).toBeVisible({ timeout: 60_000 });
      await shot(page, '06-expense-linked');
      await page.getByRole('button', { name: 'הסרה' }).first().click();
    }

    await page.goto(`/he-IL/projects/${seed.acceptanceId}?tab=financials`, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('875,000.00').first()).toBeVisible({ timeout: 60_000 });
    await expect(page.getByText('25,000.00').first()).toBeVisible();
    await expect(page.getByText('12,000.00').first()).toBeVisible();
    await expect(page.getByText('8,000.00').first()).toBeVisible();
    await shot(page, '07-project-financials');
    await noHorizontalScroll(page);

    await page.goto('/he-IL/financials/overview', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-pf-shell="app"]')).toBeVisible();
    await shot(page, '08-org-financials');

    if (seed.plainId) {
      await page.goto(`/he-IL/projects/${seed.plainId}?tab=financials`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByText('100,000.00').first()).toBeVisible({ timeout: 60_000 });
      await shot(page, '10-plain-project-financials');
      await page.goto(`/he-IL/projects/${seed.plainId}?tab=privateWorks`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: 'עבודה חדשה' }).click();
      const extra = page.getByRole('dialog').locator('form');
      await extra.locator('input[name="label"]').fill('מחסן');
      await extra.locator('input[name="amount"]').fill('1000');
      await extra.getByRole('radio', { name: 'לפני מע״מ' }).click();
      await extra.getByRole('button', { name: 'שמירה' }).click();
      await expect(page.getByText('מחסן').first()).toBeVisible({ timeout: 60_000 });
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(projectUrl, { waitUntil: 'domcontentloaded' });
    await expect(page.getByText('דירה 12').first()).toBeVisible({ timeout: 60_000 });
    await shot(page, '09-mobile');
    await noHorizontalScroll(page);

    const axes = [
      ['pf-ui-design', 'current'],
      ['pf-ui-design', 'v9'],
      ['pf-ui-design', 'v10'],
      ['pf-ui-style', 'classic'],
      ['pf-ui-style', 'modern'],
      ['pf-ui-style', 'premium'],
      ['pf-ui-ds', 'a'],
      ['pf-ui-ds', 'b'],
      ['pf-ui-ds', 'c'],
    ] as const;
    for (const [cookie, value] of axes) {
      await page.context().addCookies([
        { name: cookie, value, url: 'http://127.0.0.1:3100' },
      ]);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(projectUrl, { waitUntil: 'domcontentloaded' });
      await expect(page.getByText('דירה 12').first()).toBeVisible({ timeout: 60_000 });
      await noHorizontalScroll(page);
      await shot(page, `design-${cookie}-${value}-desktop`);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(projectUrl, { waitUntil: 'domcontentloaded' });
      await expect(page.getByText('דירה 12').first()).toBeVisible({ timeout: 60_000 });
      await noHorizontalScroll(page);
      await shot(page, `design-${cookie}-${value}-mobile`);
    }
  });
});
