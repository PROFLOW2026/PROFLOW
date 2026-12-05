import type { BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { APP_URL } from '../harness/config';

export type DsValue = 'off' | 'a' | 'b' | 'c';
export type DesignValue = 'current' | 'v9' | 'v10';
export type ThemeValue = 'light' | 'dark' | 'system';

const ORIGIN = APP_URL;

/** Product brand tokens used for isolation checks (light theme). */
export const DS_BRAND: Record<DsValue, string> = {
  off: '', // resolved from classic theme; assert sheet absence instead
  a: '#1e4d5c',
  b: '#1e4d8c',
  c: '#5b21b6',
};

export async function setProductAxes(
  context: BrowserContext,
  opts: { ds?: DsValue; design?: DesignValue; theme?: ThemeValue; style?: 'classic' | 'modern' | 'premium' },
): Promise<void> {
  const cookies: Array<{ name: string; value: string; url: string }> = [];
  if (opts.ds) cookies.push({ name: 'pf-ui-ds', value: opts.ds, url: ORIGIN });
  if (opts.design) cookies.push({ name: 'pf-ui-design', value: opts.design, url: ORIGIN });
  if (opts.theme) cookies.push({ name: 'pf-ui-theme', value: opts.theme, url: ORIGIN });
  if (opts.style) cookies.push({ name: 'pf-ui-style', value: opts.style, url: ORIGIN });
  if (cookies.length) await context.addCookies(cookies);
}

export async function gotoWithDs(page: Page, path: string, ds: DsValue): Promise<void> {
  await setProductAxes(page.context(), { ds, design: 'current', theme: 'light' });
  await page.goto(path, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-pf-ds', ds, { timeout: 30_000 });
}

export async function expectDsSheet(page: Page, ds: DsValue): Promise<void> {
  if (ds === 'off') {
    await expect(page.locator('link[data-pf-ds-sheet]')).toHaveCount(0);
    return;
  }
  await expect(page.locator(`link[data-pf-ds-sheet="${ds}"]`)).toHaveCount(1);
  const href = await page.locator(`link[data-pf-ds-sheet="${ds}"]`).getAttribute('href');
  expect(href).toBe(`/theme/ds/${ds}.css`);
  // Dev / first paint can apply the sheet after the attribute is set.
  await page.waitForFunction(
    (id) => {
      const link = document.querySelector(`link[data-pf-ds-sheet="${id}"]`) as HTMLLinkElement | null;
      if (!link) return false;
      // sheet.loaded or complete stylesheet list includes our href
      const sheets = Array.from(document.styleSheets);
      return (
        link.sheet != null ||
        sheets.some((s) => typeof s.href === 'string' && s.href.includes(`/theme/ds/${id}.css`))
      );
    },
    ds,
    { timeout: 20_000 },
  );
}

export async function readCssVar(page: Page, name: string): Promise<string> {
  return page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
}

function normalizeHex(raw: string): string {
  const v = raw.trim().toLowerCase();
  if (v.startsWith('#')) return v;
  const m = v.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
  if (!m) return v;
  const hex = (n: string) => Number(n).toString(16).padStart(2, '0');
  return `#${hex(m[1]!)}${hex(m[2]!)}${hex(m[3]!)}`;
}

export async function expectActiveBrand(page: Page, ds: Exclude<DsValue, 'off'>): Promise<void> {
  const expected = DS_BRAND[ds];
  await page.waitForFunction(
    ({ name, want }) => {
      const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim().toLowerCase();
      if (raw === want) return true;
      const m = raw.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/i);
      if (!m) return false;
      const hex = (n: string) => Number(n).toString(16).padStart(2, '0');
      return `#${hex(m[1]!)}${hex(m[2]!)}${hex(m[3]!)}` === want;
    },
    { name: '--pf-text-brand', want: expected },
    { timeout: 20_000 },
  );
  const brand = normalizeHex(await readCssVar(page, '--pf-text-brand'));
  expect(brand).toBe(expected);
}

export async function assertNoHorizontalPageScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    const body = document.body;
    return {
      doc: doc.scrollWidth - doc.clientWidth,
      body: body.scrollWidth - body.clientWidth,
    };
  });
  expect(overflow.doc, 'html horizontal overflow').toBeLessThanOrEqual(1);
  expect(overflow.body, 'body horizontal overflow').toBeLessThanOrEqual(1);
}
