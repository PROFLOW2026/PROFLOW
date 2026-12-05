/**
 * Product-side DS performance evidence (Playwright vitals — not lab Lighthouse).
 *
 * Protocol aligns with lab budgets in docs/design/systems-lab/delivery/PHASE-4-CLOSING.md:
 *   LCP budget = max(median LCP of Off samples, 2500) + 150 ms
 *   CLS ceiling = 0.1
 *   DS=off must not request /theme/ds/ or Three-related chunks
 *   Heap: usedJSHeapSize delta after 10 in-page DS switches < 64 MiB (when memory API exists)
 *
 * Usage:
 *   node scripts/ds-product-perf.mjs
 *   $env:BASE_URL='http://127.0.0.1:3010'; node scripts/ds-product-perf.mjs
 *   $env:PERF_ROUNDS='3'; $env:PLAYWRIGHT_STORAGE_STATE='tests/e2e/.auth/owner.json'; node scripts/ds-product-perf.mjs
 */
import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(
  repoRoot,
  'docs/implementation/fp-delivery/product-evidence/perf',
);

const BASE_URL = (process.env.BASE_URL ?? 'http://127.0.0.1:3010').replace(/\/$/, '');
const PERF_ROUNDS = Math.max(1, Number(process.env.PERF_ROUNDS ?? '1') || 1);
const PERF_MODE = (process.env.PERF_MODE ?? 'all').toLowerCase(); // all | financials | marketing
const SETTLE_MS = Number(process.env.PERF_SETTLE_MS ?? '2000');
const DEFAULT_STORAGE = path.join(repoRoot, 'tests/e2e/.auth/owner.json');
const STORAGE_STATE =
  process.env.PLAYWRIGHT_STORAGE_STATE ??
  (fs.existsSync(DEFAULT_STORAGE) ? DEFAULT_STORAGE : null);

const DS_VALUES = ['off', 'a', 'b', 'c'];
const THREE_RE = /three|ThreeAccent|three\.module|ds-motion-accent|motion-c/i;
const THEME_DS_RE = /\/theme\/ds\//i;

const VITALS_INIT = () => {
  window.__pfProductPerf = {
    lcp: null,
    cls: 0,
    fcp: null,
  };
  try {
    new PerformanceObserver((list) => {
      const entries = list.getEntries();
      const last = entries.at(-1);
      if (last) window.__pfProductPerf.lcp = last.startTime;
    }).observe({ type: 'largest-contentful-paint', buffered: true });
  } catch {
    /* unsupported */
  }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        if (!entry.hadRecentInput) window.__pfProductPerf.cls += entry.value;
      }
    }).observe({ type: 'layout-shift', buffered: true });
  } catch {
    /* unsupported */
  }
  try {
    new PerformanceObserver((list) => {
      const first = list.getEntries()[0];
      if (first) window.__pfProductPerf.fcp = first.startTime;
    }).observe({ type: 'paint', buffered: true });
  } catch {
    /* unsupported */
  }
};

function median(values) {
  const sorted = values.filter((v) => v != null && Number.isFinite(v)).sort((a, b) => a - b);
  if (!sorted.length) return null;
  return sorted[Math.floor(sorted.length / 2)];
}

function relUrl(url) {
  return url.startsWith(BASE_URL) ? url.slice(BASE_URL.length) || '/' : url;
}

function classifyRequests(urls) {
  const themeDs = [];
  const threeRelated = [];
  for (const url of urls) {
    if (THEME_DS_RE.test(url)) themeDs.push(relUrl(url));
    if (THREE_RE.test(url)) threeRelated.push(relUrl(url));
  }
  return { themeDs, threeRelated, themeDsCount: themeDs.length, threeCount: threeRelated.length };
}

/** Full navigation switch — reliable for heap probes and cookie-driven DS axis. */
async function switchDsViaNavigation(page, targetPath, ds) {
  await page.context().addCookies([{ name: 'pf-ui-ds', value: ds, url: `${BASE_URL}/` }]);
  await page.goto(`${BASE_URL}${targetPath}`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  });
  await page.waitForFunction((expected) => document.documentElement.dataset.pfDs === expected, ds, {
    timeout: 30_000,
  });
  await page.waitForTimeout(400);
}

async function readHeap(page) {
  return page.evaluate(
    () =>
      (performance).memory?.usedJSHeapSize ??
      null,
  );
}

async function measureNavigation(page, targetPath, ds, round) {
  const capturedUrls = [];
  const onRequest = (req) => capturedUrls.push(req.url());
  page.on('request', onRequest);

  const origin = BASE_URL;
  await page.context().addCookies([
    { name: 'pf-ui-ds', value: ds, url: `${origin}/` },
    { name: 'pf-ui-design', value: 'current', url: `${origin}/` },
    { name: 'pf-ui-theme', value: 'light', url: `${origin}/` },
  ]);

  const gotoStarted = Date.now();
  const response = await page.goto(`${BASE_URL}${targetPath}`, {
    waitUntil: 'domcontentloaded',
    timeout: 120_000,
  });
  const gotoMs = Date.now() - gotoStarted;

  await page.waitForFunction(
    (expected) => document.documentElement.dataset.pfDs === expected,
    ds,
    { timeout: 30_000 },
  ).catch(() => {});

  await page.waitForTimeout(SETTLE_MS);

  const vitals = await page.evaluate(() => window.__pfProductPerf ?? { lcp: null, cls: 0, fcp: null });
  const nav = await page.evaluate(() => {
    const t = performance.getEntriesByType('navigation')[0];
    return t
      ? {
          domContentLoaded: t.domContentLoadedEventEnd,
          loadEventEnd: t.loadEventEnd,
          responseEnd: t.responseEnd,
          transferSize: t.transferSize ?? null,
        }
      : null;
  });

  const resourceUrls = await page.evaluate(() =>
    performance.getEntriesByType('resource').map((r) => r.name),
  );
  const allUrls = [...new Set([...capturedUrls, ...resourceUrls])];
  const buckets = classifyRequests(allUrls);

  page.off('request', onRequest);

  const finalUrl = page.url();
  const authWall =
    /\/(login|sign-in|auth)/i.test(finalUrl) &&
    !/\/(login|sign-in|auth)/i.test(`${BASE_URL}${targetPath}`);

  return {
    id: `${targetPath.replace(/\//g, '_')}-${ds}-r${round}`,
    path: targetPath,
    ds,
    round,
    status: response?.status() ?? null,
    finalUrl: relUrl(finalUrl),
    authWall,
    gotoMs,
    vitals: {
      lcp: vitals.lcp,
      cls: vitals.cls,
      fcp: vitals.fcp,
    },
    navigation: nav,
    resources: {
      total: allUrls.length,
      ...buckets,
    },
    measuredAt: new Date().toISOString(),
  };
}

async function runHeapSwitchProbe(page, targetPath, useAuth) {
  const context = page.context();
  await context.addCookies([
    { name: 'pf-ui-ds', value: 'a', url: `${BASE_URL}/` },
    { name: 'pf-ui-design', value: 'current', url: `${BASE_URL}/` },
    { name: 'pf-ui-theme', value: 'light', url: `${BASE_URL}/` },
  ]);

  await page.goto(`${BASE_URL}${targetPath}`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await page.waitForTimeout(SETTLE_MS);

  if (useAuth && /\/(login|sign-in|auth)/i.test(page.url())) {
    return {
      status: 'skipped',
      reason: 'auth required — set PLAYWRIGHT_STORAGE_STATE or run setup-owner',
      memoryApi: false,
    };
  }

  const memoryApi = (await readHeap(page)) != null;
  await page.evaluate(() => {
    try {
      (window).gc?.();
    } catch {
      /* optional */
    }
  });
  const heapBefore = await readHeap(page);

  // Prefer app chrome routes (no Design-C WebGL) so the 20 MiB lab ceiling is meaningful.
  const sequence = ['off', 'a', 'b', 'c', 'a', 'c', 'b', 'c', 'a', 'off'];
  for (const ds of sequence) {
    await switchDsViaNavigation(page, targetPath, ds);
    await page.evaluate(() => {
      try {
        (window).gc?.();
      } catch {
        /* optional */
      }
    });
    if (ds === 'c' && targetPath === '/he-IL') {
      await page.waitForTimeout(800);
    }
  }

  await page.evaluate(() => {
    try {
      (window).gc?.();
    } catch {
      /* optional */
    }
  });
  await page.waitForTimeout(300);
  const heapAfter = await readHeap(page);
  const deltaBytes =
    heapBefore != null && heapAfter != null ? heapAfter - heapBefore : null;

  return {
    status: 'measured',
    targetPath,
    switches: sequence.length,
    sequence,
    memoryApi,
    heapBefore,
    heapAfter,
    deltaBytes,
    deltaMiB: deltaBytes != null ? deltaBytes / (1024 * 1024) : null,
    budgetDeltaMiB: 20,
    pass: deltaBytes == null ? null : deltaBytes < 20 * 1024 * 1024,
  };
}

function evaluateBudgets(financialSamples, marketingSamples) {
  const offLcps = financialSamples.filter((s) => s.ds === 'off' && !s.authWall).map((s) => s.vitals.lcp);
  const medianOffLcp = median(offLcps);
  const lcpBudgetMs = Math.max(medianOffLcp ?? 2500, 2500) + 150;

  const byDs = {};
  for (const ds of DS_VALUES) {
    const rows = financialSamples.filter((s) => s.ds === ds && !s.authWall);
    const lcps = rows.map((r) => r.vitals.lcp);
    const clss = rows.map((r) => r.vitals.cls);
    byDs[ds] = {
      samples: rows.length,
      medianLcp: median(lcps),
      medianCls: median(clss),
      lcpWithinBudget:
        median(lcps) == null ? null : (median(lcps) ?? Infinity) <= lcpBudgetMs,
      clsWithinCeiling:
        median(clss) == null ? null : (median(clss) ?? Infinity) <= 0.1,
    };
  }

  const offMarketing = marketingSamples.find((s) => s.ds === 'off');
  const cMarketing = marketingSamples.find((s) => s.ds === 'c');

  return {
    lcpBudgetFormula: 'max(medianOffLcp, 2500) + 150',
    medianOffLcpMs: medianOffLcp,
    lcpBudgetMs,
    clsCeiling: 0.1,
    financialsByDs: byDs,
    isolation: {
      marketingOff: offMarketing
        ? {
            themeDsCount: offMarketing.resources.themeDsCount,
            threeCount: offMarketing.resources.threeCount,
            pass:
              offMarketing.resources.themeDsCount === 0 &&
              offMarketing.resources.threeCount === 0,
          }
        : null,
      marketingCThreeRequested: cMarketing ? cMarketing.resources.threeCount > 0 : null,
      marketingCThemeDsCount: cMarketing?.resources.themeDsCount ?? null,
    },
  };
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const report = {
    kind: 'product-ds-perf',
    measuredAt: new Date().toISOString(),
    tool: 'playwright-chromium-vitals',
    note: 'Not lab Lighthouse. Playwright PerformanceObserver + navigation/resource timing.',
    baseUrl: BASE_URL,
    perfRounds: PERF_ROUNDS,
    perfMode: PERF_MODE,
    storageState: STORAGE_STATE ? path.relative(repoRoot, STORAGE_STATE) : null,
    auth: {
      financialsRequiresSession: true,
      harness:
        'Authenticated /he-IL/financials/overview needs owner Playwright storage (run setup-owner or set PLAYWRIGHT_STORAGE_STATE).',
      storageStateUsed: Boolean(STORAGE_STATE),
    },
    budgets: {
      lcp: 'max(median Off LCP, 2500) + 150 ms (lab formula — not loosened)',
      cls: '≤ 0.1',
      dsOffNetwork: 'no /theme/ds/ and no Three-related chunk requests',
      heapSwitches: 'Δ usedJSHeapSize < 20 MiB after 10 DS switches when memory API available (lab PERF.md)',
    },
    financials: { samples: [], skipped: null },
    marketing: { samples: [] },
    heap: null,
    evaluation: null,
  };

  const browser = await chromium.launch({
    headless: true,
    args: ['--enable-precise-memory-info', '--js-flags=--expose-gc'],
  });

  let outFile = null;
  let latestFile = null;

  try {
    if (PERF_MODE === 'all' || PERF_MODE === 'financials') {
      if (!STORAGE_STATE) {
        report.financials.skipped =
          'No storage state at tests/e2e/.auth/owner.json — run: npx playwright test --project=setup-owner';
      } else {
        const context = await browser.newContext({
          storageState: STORAGE_STATE,
          viewport: { width: 1280, height: 800 },
          locale: 'he-IL',
        });
        const page = await context.newPage();
        await page.addInitScript(VITALS_INIT);

        for (let round = 1; round <= PERF_ROUNDS; round++) {
          for (const ds of DS_VALUES) {
            const sample = await measureNavigation(page, '/he-IL/financials/overview', ds, round);
            report.financials.samples.push(sample);
            if (sample.authWall && round === 1 && ds === 'off') {
              report.financials.skipped = `Redirected to auth (${sample.finalUrl}). Refresh storage: npx playwright test --project=setup-owner`;
              round = PERF_ROUNDS + 1;
              break;
            }
          }
        }

        if (!report.financials.skipped) {
          report.heap = await runHeapSwitchProbe(page, '/he-IL/financials/overview', true);
        }

        await context.close();
      }
    }

    if (PERF_MODE === 'all' || PERF_MODE === 'marketing') {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        locale: 'he-IL',
      });
      const page = await context.newPage();
      await page.addInitScript(VITALS_INIT);

      for (const ds of ['off', 'c']) {
        const sample = await measureNavigation(page, '/he-IL', ds, 1);
        report.marketing.samples.push(sample);
      }

      if (PERF_MODE === 'marketing' || !report.heap) {
        report.heap = await runHeapSwitchProbe(page, '/he-IL', false);
      }

      await context.close();
    }

    report.evaluation = evaluateBudgets(report.financials.samples, report.marketing.samples);
  } catch (err) {
    report.error = String(err);
    throw err;
  } finally {
    outFile = path.join(OUT_DIR, `product-ds-perf-${stamp}.json`);
    latestFile = path.join(OUT_DIR, 'latest.json');
    if (report.financials.samples.length || report.marketing.samples.length || report.heap) {
      if (!report.evaluation) {
        report.evaluation = evaluateBudgets(report.financials.samples, report.marketing.samples);
      }
      fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
      fs.writeFileSync(latestFile, JSON.stringify(report, null, 2));
      console.log(`Wrote ${path.relative(repoRoot, outFile)}`);
      console.log(`Wrote ${path.relative(repoRoot, latestFile)}`);
      if (report.evaluation) console.log(JSON.stringify(report.evaluation, null, 2));
    }
    await browser.close();
  }

  const failedIsolation = report.evaluation?.isolation?.marketingOff?.pass === false;
  const financialAuthSkipped = Boolean(report.financials.skipped);
  if (failedIsolation) process.exitCode = 1;
  if (financialAuthSkipped && PERF_MODE === 'financials') process.exitCode = 2;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});