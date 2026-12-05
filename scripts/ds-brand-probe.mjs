import { chromium } from '@playwright/test';

const base = process.env.BASE_URL ?? 'http://127.0.0.1:3100';
const browser = await chromium.launch();
const context = await browser.newContext();
await context.addCookies([
  { name: 'pf-ui-ds', value: 'a', url: base },
  { name: 'pf-ui-style', value: 'classic', url: base },
  { name: 'pf-ui-design', value: 'current', url: base },
  { name: 'pf-ui-theme', value: 'light', url: base },
]);
const page = await context.newPage();
const cssRes = await page.request.get(`${base}/theme/ds/a`);
console.log('cssStatus', cssRes.status(), 'len', (await cssRes.text()).length);
await page.goto(`${base}/he-IL`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
await page.waitForTimeout(1500);
const probe = await page.evaluate(() => {
  const html = document.documentElement;
  const sheets = [...document.querySelectorAll('link[data-pf-ds-sheet]')].map((l) => ({
    href: l.getAttribute('href'),
    sheet: l.sheet != null,
    parent: l.parentElement?.tagName,
  }));
  const cs = getComputedStyle(html);
  return {
    ds: html.dataset.pfDs,
    style: html.dataset.pfStyle,
    brand: cs.getPropertyValue('--pf-text-brand').trim(),
    navMode: cs.getPropertyValue('--pf-nav-mode').trim(),
    action: cs.getPropertyValue('--pf-action-primary').trim(),
    sheets,
  };
});
console.log(JSON.stringify(probe, null, 2));
await browser.close();
