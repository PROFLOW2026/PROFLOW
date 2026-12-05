/**
 * FP5 product-real screenshot + video evidence (local only).
 *
 * Usage:
 *   node scripts/ds-product-evidence.mjs
 *   $env:BASE_URL='http://127.0.0.1:3010'; node scripts/ds-product-evidence.mjs
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EVIDENCE_ROOT = path.join(repoRoot, 'docs/implementation/fp-delivery/product-evidence');
const SCREENSHOTS_DIR = path.join(EVIDENCE_ROOT, 'screenshots');
const VIDEOS_DIR = path.join(EVIDENCE_ROOT, 'videos');

const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:3010').replace(/\/$/, '');
const DEFAULT_STORAGE = path.join(repoRoot, 'tests/e2e/.auth/owner.json');
const STORAGE_STATE =
  process.env.PLAYWRIGHT_STORAGE_STATE ??
  (fs.existsSync(DEFAULT_STORAGE) ? DEFAULT_STORAGE : null);

const DS_VALUES = ['off', 'a', 'b', 'c'];
const DESIGN_VALUES = ['current', 'v9', 'v10'];

/** Desktop stills: representative DS × theme grid (aligned with e2e spec + dark coverage). */
const DESKTOP_AXIS = [
  { tag: 'off-light', ds: 'off', theme: 'light' },
  { tag: 'off-dark', ds: 'off', theme: 'dark' },
  { tag: 'a-light', ds: 'a', theme: 'light' },
  { tag: 'a-dark', ds: 'a', theme: 'dark' },
  { tag: 'b-light', ds: 'b', theme: 'light' },
  { tag: 'b-dark', ds: 'b', theme: 'dark' },
  { tag: 'c-light', ds: 'c', theme: 'light' },
  { tag: 'c-dark', ds: 'c', theme: 'dark' },
];

const PUBLIC_ROUTES = [
  { id: 'marketing', path: '/he-IL' },
  { id: 'sign-in', path: '/he-IL/sign-in' },
];

const AUTH_ROUTES = [
  { id: 'today', path: '/he-IL/today' },
  { id: 'financials', path: '/he-IL/financials/overview' },
  { id: 'projects', path: '/he-IL/projects' },
];

/** Mobile subset: public + one authed hub. */
const MOBILE_AXIS = [
  { tag: 'off-light', ds: 'off', theme: 'light' },
  { tag: 'a-light', ds: 'a', theme: 'light' },
  { tag: 'c-dark', ds: 'c', theme: 'dark' },
];

const manifest = {
  capturedAt: new Date().toISOString(),
  baseUrl: BASE_URL,
  authStorage: STORAGE_STATE ? path.relative(repoRoot, STORAGE_STATE) : null,
  files: [],
  gaps: [],
  designAxisProbes: [],
};

function relEvidence(filePath) {
  return path.relative(repoRoot, filePath).split(path.sep).join('/');
}

function recordFile(filePath, meta) {
  manifest.files.push({ path: relEvidence(filePath), ...meta });
}

async function setAxes(context, { ds, theme, design = 'current' }) {
  const cookies = [
    { name: 'pf-ui-ds', value: ds, url: `${BASE_URL}/` },
    { name: 'pf-ui-theme', value: theme, url: `${BASE_URL}/` },
    { name: 'pf-ui-design', value: design, url: `${BASE_URL}/` },
  ];
  await context.addCookies(cookies);
}

async function waitForDs(page, ds, timeout = 45_000) {
  await page.waitForFunction(
    (expected) => document.documentElement.dataset.pfDs === expected,
    ds,
    { timeout },
  );
}

async function captureStill(page, filePath, viewport) {
  await page.setViewportSize(viewport);
  await page.waitForTimeout(300);
  await page.screenshot({ path: filePath, fullPage: false });
  recordFile(filePath, { viewport: `${viewport.width}x${viewport.height}` });
}

async function navigateRoute(page, routePath) {
  await page.goto(`${BASE_URL}${routePath}`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  });
}

async function captureRouteMatrix(browser, route, axes, viewports, opts = {}) {
  const { auth = false } = opts;
  for (const axis of axes) {
    const context = await browser.newContext({
      locale: 'he-IL',
      ...(auth && STORAGE_STATE ? { storageState: STORAGE_STATE } : {}),
    });
    await setAxes(context, axis);
    const page = await context.newPage();
    try {
      await navigateRoute(page, route.path);
      await waitForDs(page, axis.ds);
      if (auth && !(await page.locator('body').isVisible())) {
        manifest.gaps.push(`Auth route ${route.id} (${axis.tag}): body not visible — session may be expired`);
        continue;
      }
      const redirect = page.url();
      if (auth && /sign-in/.test(redirect)) {
        manifest.gaps.push(`Auth route ${route.id} (${axis.tag}): redirected to sign-in`);
        continue;
      }
      for (const vp of viewports) {
        const suffix = vp.width === 390 ? '390' : '1440';
        const filePath = path.join(
          SCREENSHOTS_DIR,
          `${route.id}-${axis.tag}-${suffix}.png`,
        );
        await captureStill(page, filePath, vp);
      }
    } catch (err) {
      manifest.gaps.push(
        `Route ${route.id} (${axis.tag}): ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      await context.close();
    }
  }
}

async function probeDesignAxis(browser) {
  for (const design of DESIGN_VALUES) {
    const context = await browser.newContext({ locale: 'he-IL' });
    await setAxes(context, { ds: 'off', theme: 'light', design });
    const page = await context.newPage();
    const filePath = path.join(SCREENSHOTS_DIR, `marketing-design-${design}-off-light-1440.png`);
    try {
      await navigateRoute(page, '/he-IL');
      await waitForDs(page, 'off');
      const applied = await page.evaluate(
        () => document.documentElement.dataset.pfDesign ?? null,
      );
      const reachable = applied === design;
      manifest.designAxisProbes.push({ design, applied, reachable });
      if (reachable) {
        await captureStill(page, filePath, { width: 1440, height: 900 });
      } else {
        manifest.gaps.push(
          `Design axis ${design}: cookie set but html data-pf-design=${applied ?? 'missing'}`,
        );
      }
    } catch (err) {
      manifest.gaps.push(
        `Design probe ${design}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      await context.close();
    }
  }
}

async function recordMarketingCookieVideo(browser) {
  /** Cookie-driven DS switches on marketing (same URL; DS attribute changes). */
  const context = await browser.newContext({
    locale: 'he-IL',
    recordVideo: { dir: VIDEOS_DIR, size: { width: 1280, height: 720 } },
    viewport: { width: 1280, height: 720 },
  });
  await setAxes(context, { ds: 'off', theme: 'light', design: 'current' });
  const page = await context.newPage();
  const video = page.video();
  const target = `${BASE_URL}/he-IL?fp5=ds-evidence`;
  try {
    await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    for (const step of ['off', 'a', 'b', 'c', 'off']) {
      await setAxes(context, { ds: step, theme: 'light', design: 'current' });
      await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 120_000 });
      await waitForDs(page, step, 15_000);
      await page.waitForTimeout(700);
    }
  } catch (err) {
    manifest.gaps.push(
      `Video (marketing cookies): ${err instanceof Error ? err.message : String(err)}`,
    );
  } finally {
    await context.close();
    if (video) {
      const webmPath = await video.path();
      const dest = path.join(VIDEOS_DIR, 'ds-cookie-marketing-roundtrip.webm');
      if (fs.existsSync(webmPath)) {
        fs.copyFileSync(webmPath, dest);
        recordFile(dest, { kind: 'video', scenario: 'marketing-cookie-off-a-b-c-off' });
      }
    }
  }
}

async function recordPickerVideo(browser) {
  fs.mkdirSync(VIDEOS_DIR, { recursive: true });

  if (STORAGE_STATE) {
    const context = await browser.newContext({
      storageState: STORAGE_STATE,
      locale: 'he-IL',
      recordVideo: { dir: VIDEOS_DIR, size: { width: 1280, height: 720 } },
      viewport: { width: 1280, height: 720 },
    });
    await setAxes(context, { ds: 'off', theme: 'light', design: 'current' });
    const page = await context.newPage();
    const video = page.video();
    let pickerOk = false;
    try {
      await page.goto(`${BASE_URL}/he-IL/projects?q=fp5-evidence`, {
        waitUntil: 'domcontentloaded',
        timeout: 120_000,
      });
      if (/sign-in/.test(page.url())) {
        manifest.gaps.push('Video (picker): projects redirected to sign-in — falling back to marketing cookie video');
      } else {
        await waitForDs(page, 'off');
        const picker = page.getByLabel('מערכת עיצוב');
        await picker.waitFor({ state: 'visible', timeout: 20_000 });
        for (const step of ['a', 'b', 'c', 'off']) {
          await picker.selectOption(step);
          await waitForDs(page, step, 15_000);
          await page.waitForTimeout(600);
          const url = page.url();
          if (!/q=fp5-evidence/.test(url)) {
            manifest.gaps.push(`Video (picker): query not preserved after DS=${step} (url=${url})`);
          }
        }
        pickerOk = true;
      }
    } catch (err) {
      manifest.gaps.push(
        `Video (picker): ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      await context.close();
      if (pickerOk && video) {
        const webmPath = await video.path();
        const dest = path.join(VIDEOS_DIR, 'ds-picker-projects-roundtrip.webm');
        if (fs.existsSync(webmPath)) {
          fs.copyFileSync(webmPath, dest);
          recordFile(dest, { kind: 'video', scenario: 'picker-projects-off-a-b-c-off' });
        }
      }
    }
    if (pickerOk) return;
  } else {
    manifest.gaps.push('No auth storage — using marketing cookie video only');
  }

  await recordMarketingCookieVideo(browser);
}

async function main() {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  fs.mkdirSync(VIDEOS_DIR, { recursive: true });

  const skipStills = process.env.EVIDENCE_SKIP_STILLS === '1';

  if (!STORAGE_STATE) {
    manifest.gaps.push('tests/e2e/.auth/owner.json missing — authenticated routes skipped');
  }

  const browser = await chromium.launch({ headless: true });

  try {
    if (skipStills) {
      const manifestPath = path.join(EVIDENCE_ROOT, 'manifest.json');
      const prior = fs.existsSync(manifestPath)
        ? JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
        : { files: [], gaps: [], designAxisProbes: [] };
      manifest.designAxisProbes = prior.designAxisProbes ?? [];
      await recordPickerVideo(browser);
      const kept = (prior.files ?? []).filter(
        (f) =>
          f.scenario !== 'picker-projects-off-a-b-c-off' &&
          f.path !== 'docs/implementation/fp-delivery/product-evidence/videos/ds-picker-projects-roundtrip.webm',
      );
      manifest.files = [...kept, ...manifest.files];
      manifest.gaps = [...(prior.gaps ?? []), ...manifest.gaps];
    } else {
    for (const route of PUBLIC_ROUTES) {
      await captureRouteMatrix(browser, route, DESKTOP_AXIS, [
        { width: 1440, height: 900 },
      ]);
    }

    if (STORAGE_STATE) {
      for (const route of AUTH_ROUTES) {
        await captureRouteMatrix(
          browser,
          route,
          DESKTOP_AXIS,
          [{ width: 1440, height: 900 }],
          { auth: true },
        );
      }
    }

    const mobileRoutes = [
      ...PUBLIC_ROUTES,
      ...(STORAGE_STATE ? [{ id: 'projects', path: '/he-IL/projects' }] : []),
    ];
    for (const route of mobileRoutes) {
      await captureRouteMatrix(
        browser,
        route,
        MOBILE_AXIS,
        [{ width: 390, height: 844 }],
        { auth: route.id !== 'marketing' && route.id !== 'sign-in' },
      );
    }

    await probeDesignAxis(browser);
    await recordPickerVideo(browser);
    }
  } finally {
    await browser.close();
  }

  const manifestPath = path.join(EVIDENCE_ROOT, 'manifest.json');
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`Wrote ${manifest.files.length} artifacts; manifest: ${relEvidence(manifestPath)}`);
  if (manifest.gaps.length) {
    console.log('Gaps:', manifest.gaps.length);
    for (const g of manifest.gaps) console.log(' -', g);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});