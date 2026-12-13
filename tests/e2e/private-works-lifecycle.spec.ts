import { readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { SEED_PASSWORD } from './harness/config';

const seed = JSON.parse(
  readFileSync(path.join(process.cwd(), 'docs/audits/private-works-acceptance/seed.json'), 'utf8'),
) as { plainId: string };
const outDir = path.join(process.cwd(), 'docs/audits/private-works-acceptance');

async function openFold(page: Page, fold: string): Promise<void> {
  const target = page.locator(`[data-pf-private-fold="${fold}"]`);
  const summary = target.locator('> summary');
  if (!(await summary.isVisible())) {
    await page.locator('[data-pf-private-fold="more"] > summary').click();
  }
  await expect(summary).toBeVisible();
  const opened = await target.evaluate((node) => (node as HTMLDetailsElement).open);
  if (!opened) await summary.click();
}

async function signIn(page: Page): Promise<void> {
  await page.goto('/he-IL/sign-in', { waitUntil: 'domcontentloaded' });
  await page.locator('#sign-in-email').fill('owner@e2e.test');
  await page.locator('#sign-in-password').fill(SEED_PASSWORD);
  await page.getByRole('button', { name: 'כניסה' }).click();
  await expect(page.locator('[data-pf-shell="app"]')).toBeVisible({ timeout: 120_000 });
}

test.describe('private works lifecycle and unchanged screens', () => {
  test.setTimeout(300_000);

  test('adjusts, receives, credits, finishes and cancels without touching attendance or expenses', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await signIn(page);
    await page.goto(`/he-IL/projects/${seed.plainId}?tab=privateWorks`, { waitUntil: 'domcontentloaded' });
    const label = `תיקון ${Date.now().toString().slice(-4)}`;
    await page.getByRole('button', { name: 'עבודה חדשה' }).click();
    const create = page.getByRole('dialog').locator('form');
    await create.locator('input[name="label"]').fill(label);
    await create.locator('input[name="amount"]').fill('1000');
    await create.getByRole('radio', { name: 'לפני מע״מ' }).click();
    await create.getByRole('button', { name: 'שמירה' }).click();
    await expect(page.getByRole('heading', { name: label })).toBeVisible({ timeout: 60_000 });
    await openFold(page, 'adjust');

    const adjustFold = page.locator('[data-pf-private-fold="adjust"]');
    const adjust = adjustFold.locator('form');
    await adjust.locator('input[name="amountNet"]').fill('200');
    await adjust.locator('input[name="reason"]').fill('תוספת');
    await adjust.getByRole('button', { name: 'התאמת שווי' }).click();
    await expect(adjust.getByRole('button', { name: 'התאמת שווי' })).toBeEnabled({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: label }).locator('xpath=ancestor::section[1]')).toContainText('1,200.00', { timeout: 60_000 });

    await openFold(page, 'received');
    const receiptFold = page.locator('[data-pf-private-fold="received"]');
    const receipt = receiptFold.locator('form');
    await receipt.locator('input[name="amount"]').fill('300');
    await receipt.locator('input[name="paymentDate"]').fill('2026-12-08');
    await receipt.getByRole('button', { name: 'תשלום שהתקבל' }).click();
    await openFold(page, 'history');
    await page.screenshot({ path: path.join(outDir, '11-one-step-receipt.png'), fullPage: true });

    const history = page.locator('[data-pf-private-fold="history"]');
    const credit = history.locator('form');
    await credit.locator('input[name="amount"]').fill('50');
    await credit.locator('input[name="issueDate"]').fill('2026-12-09');
    await credit.getByRole('button', { name: 'זיכוי' }).click();
    await openFold(page, 'done');
    const doneFold = page.locator('[data-pf-private-fold="done"]');
    await doneFold.getByRole('button', { name: 'העבודה הסתיימה' }).click();
    await expect(page.getByRole('heading', { name: label })).toBeVisible();
    await expect(page.getByText('הסתיימה').first()).toBeVisible({ timeout: 60_000 });
    await openFold(page, 'cancel');
    const cancelFold = page.locator('[data-pf-private-fold="cancel"]');
    const cancel = cancelFold.getByRole('button', { name: 'ביטול העבודה' });
    await expect(cancel).toBeEnabled({ timeout: 60_000 });
    await cancelFold.locator('input[name="confirm"]').check();
    await cancel.click();
    await expect(page.getByText('בוטלה').first()).toBeVisible({ timeout: 60_000 });
    await page.screenshot({ path: path.join(outDir, '12-cancelled.png'), fullPage: true });

    await page.goto('/he-IL/workforce/attendance', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-pf-shell="app"]')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'עבודות פרטיות' })).toHaveCount(0);
    await page.screenshot({ path: path.join(outDir, '13-attendance-unchanged.png'), fullPage: true });

    await page.goto('/he-IL/expenses', { waitUntil: 'domcontentloaded' });
    await expect(page.locator('[data-pf-shell="app"]')).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('heading', { name: 'עבודות פרטיות' })).toHaveCount(0);
    await page.screenshot({ path: path.join(outDir, '14-expenses-unchanged.png'), fullPage: true });
  });
});
