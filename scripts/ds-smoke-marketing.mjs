import { chromium } from '@playwright/test';
import fs from 'node:fs';

const OUT = 'docs/implementation/fp-delivery/product-evidence/screenshots';
fs.mkdirSync(OUT, { recursive: true });
const base = process.env.BASE_URL ?? 'http://127.0.0.1:3010';

const browser = await chromium.launch();
for (const ds of ['off', 'a', 'b', 'c']) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: 'pf-ui-ds', value: ds, url: base }]);
  const page = await context.newPage();
  const res = await page.goto(`${base}/he-IL`, { waitUntil: 'domcontentloaded', timeout: 90_000 });
  const attr = await page.locator('html').getAttribute('data-pf-ds');
  const sheets = await page.locator('link[data-pf-ds-sheet]').count();
  console.log(ds, 'status', res?.status(), 'attr', attr, 'sheets', sheets);
  await page.screenshot({ path: `${OUT}/marketing-${ds}-1440.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${OUT}/marketing-${ds}-390.png` });
  await context.close();
}
await browser.close();
