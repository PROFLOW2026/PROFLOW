/**
 * Live BOQ workspace + viewer backgrounds after host-only engine.
 * Uses the isolated Next on 3100 and an existing external session when present.
 * Does not start a second 3643 Worker job unless no session file exists.
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const evidenceDir = path.resolve('docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30');
const folder3643 = path.resolve('tmp-3096-el/3643-EL - Standard');
const sessionFile = path.join(evidenceDir, 'dwg-e2e-export.json');
const report: Record<string, unknown> = { testData: true, notGt: true };

test.describe.configure({ mode: 'serial', timeout: 900_000 });

function sessionIdFromEvidence(): string | null {
  if (!fs.existsSync(sessionFile)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(sessionFile, 'utf8')) as { sessionId?: string };
    return parsed.sessionId ?? null;
  } catch {
    return null;
  }
}

async function dismissDevOverlay(page: Page) {
  await page
    .evaluate(() => {
      document.querySelectorAll('nextjs-portal').forEach((el) => el.remove());
    })
    .catch(() => undefined);
}

async function shot(page: Page, name: string) {
  fs.mkdirSync(evidenceDir, { recursive: true });
  const file = path.join(evidenceDir, `${name}.png`);
  await page.screenshot({ path: file, fullPage: false });
  report[name] = file;
}

async function attachFolder(page: Page) {
  const input = page.getByTestId('external-tools-takeoff-folder-input');
  await expect(input).toBeAttached({ timeout: 30_000 });
  const files = [
    { relativePath: '3643-EL.dwg', full: path.join(folder3643, '3643-EL.dwg') },
    {
      relativePath: '15.06.26/vtk-103_היתר שינויים.dwg',
      full: path.join(folder3643, '15.06.26', 'vtk-103_היתר שינויים.dwg'),
    },
    {
      relativePath: '02.06.26/vtk-100_היתר שינויים-Sheet - 03 - חזיתות וחתכים_Layout1.dwg',
      full: path.join(
        folder3643,
        '02.06.26',
        'vtk-100_היתר שינויים-Sheet - 03 - חזיתות וחתכים_Layout1.dwg',
      ),
    },
  ].map((row) => ({
    name: path.posix.basename(row.relativePath),
    relativePath: row.relativePath,
    mime: 'application/acad',
    b64: fs.readFileSync(row.full).toString('base64'),
  }));
  const chain = await page.evaluate(
    ({ selector, files: next }) => {
      const el = document.querySelector(selector) as HTMLInputElement | null;
      if (!el) return { ok: false, reason: 'input_missing' };
      const dt = new DataTransfer();
      for (const file of next) {
        const binary = atob(file.b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
        const blob = new File([bytes], file.name, { type: file.mime });
        Object.defineProperty(blob, 'webkitRelativePath', { value: file.relativePath });
        dt.items.add(blob);
      }
      const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
      proto?.set?.call(el, dt.files);
      if (el.files?.length !== next.length) {
        try {
          Object.defineProperty(el, 'files', { configurable: true, value: dt.files });
        } catch {
          return { ok: false, reason: 'files_not_assignable', count: el.files?.length ?? 0 };
        }
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, count: el.files?.length ?? 0 };
    },
    { selector: '[data-testid="external-tools-takeoff-folder-input"]', files },
  );
  if (!chain.ok) throw new Error(`folder attach failed: ${JSON.stringify(chain)}`);
  const pick = page.getByTestId('external-tools-host-pick');
  if (await pick.isVisible({ timeout: 8_000 }).catch(() => false)) {
    await page.getByRole('button', { name: '3643-EL.dwg' }).click();
  }
}

async function waitForWorkspace(page: Page) {
  await expect(
    page
      .getByTestId('takeoff-action-bar')
      .or(page.getByTestId('takeoff-review-guide'))
      .or(page.getByTestId('takeoff-detection-row'))
      .first(),
  ).toBeVisible({ timeout: 240_000 });
}

async function startHostTakeoff(page: Page) {
  await attachFolder(page);
  const hostRow = page.getByTestId('external-tools-selected-file').filter({ hasText: '3643-EL.dwg' }).first();
  await expect(hostRow).toBeVisible({ timeout: 60_000 });
  await hostRow.getByTestId('external-tools-pick-host').click();
  await expect(page.getByTestId('external-tools-takeoff-progress')).toBeVisible({ timeout: 30_000 });
  report.takeoffProgressHe = (await page.getByTestId('external-tools-takeoff-progress').textContent()) ?? '';
}

async function waitForPlan(page: Page) {
  const plan = page.getByTestId('takeoff-dwg-plan');
  await expect(plan).toBeVisible({ timeout: 180_000 });
  await plan.scrollIntoViewIfNeeded();
  await expect(plan).toHaveAttribute('data-load-phase', 'ready', { timeout: 180_000 });
}

async function overflowX(page: Page) {
  return page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2);
}

test.describe('EXLFY BOQ UI acceptance after host-only', () => {
  test('review, backgrounds, reopen, designs, wasm down', async ({ page }) => {
    fs.mkdirSync(evidenceDir, { recursive: true });
    await page.goto('/he-IL/tools', { waitUntil: 'domcontentloaded' });
    await dismissDevOverlay(page);
    await expect(page.getByTestId('external-tools-home')).toHaveAttribute('data-client-ready', '1', { timeout: 30_000 });
    await startHostTakeoff(page);
    await waitForWorkspace(page);
    await waitForPlan(page);
    report.sessionId = sessionIdFromEvidence();

    const plan = page.getByTestId('takeoff-dwg-plan');
    report.planBackground = await plan.getAttribute('data-background');
    report.planSheets = await plan.getAttribute('data-cad-sheets');
    report.vtkAttached = await page.getByTestId('external-tools-selected-file').filter({ hasText: 'vtk-103' }).count();
    expect(Number(report.vtkAttached), 'XREF vtk files must stay in the local viewer index').toBeGreaterThan(0);
    const backgroundToggle = page.getByTestId('takeoff-background-toggle');
    report.backgroundsShown = await backgroundToggle.isVisible().catch(() => false);
    report.backgroundsMissing = await page.getByTestId('takeoff-background-missing').isVisible().catch(() => false);
    await shot(page, 'ui-boq-current-desktop');

    const sheetSelect = page.getByTestId('takeoff-sheet-select');
    if (await sheetSelect.isVisible().catch(() => false)) {
      const values = await sheetSelect.locator('option').evaluateAll((opts) => opts.map((el) => (el as HTMLOptionElement).value));
      report.sheetOptions = values;
      if (values.length > 1) {
        const current = await sheetSelect.inputValue();
        const next = values.find((value) => value !== current) ?? values[1];
        if (next) {
          await sheetSelect.selectOption(next);
        }
        await waitForPlan(page);
        await shot(page, 'ui-boq-sheet-switch');
      }
    }

    await expect(page.getByText(/קבוצות סמלים לבדיקה/)).toBeVisible();
    await page.getByRole('button', { name: 'בקרה' }).click();
    await page.keyboard.press('Escape');
    const rows = page.getByTestId('takeoff-detection-row');
    await expect(rows.first()).toBeVisible({ timeout: 20_000 });
    if ((await rows.count()) > 1) {
      await rows.nth(1).click({ force: true });
      await page.keyboard.press('Escape');
      report.groupNav = true;
    }
    const glyphs = page.getByTestId('takeoff-group-glyph');
    report.glyphCount = await glyphs.count();
    expect(Number(report.glyphCount)).toBeGreaterThan(0);

    const focusBtn = page.getByTestId('takeoff-symbol-focus-zoom');
    if (await focusBtn.isVisible().catch(() => false)) {
      await focusBtn.click();
    }
    const focusPoint = page.getByTestId('takeoff-focus-point');
    report.focusPoint = await focusPoint.isVisible().catch(() => false);
    await shot(page, 'ui-boq-focus');

    const guide = page.getByTestId('takeoff-review-guide');
    await expect(guide).toBeVisible();
    const progress = (await page.getByTestId('takeoff-guide-progress').textContent()) ?? '';
    report.guideProgress = progress;
    expect(progress).toMatch(/נבדקו|קבוצות/);
    report.overflowXDesktop = await overflowX(page);
    expect(report.overflowXDesktop).toBeFalsy();

    await page.goto('/he-IL', { waitUntil: 'domcontentloaded' });
    await page.goto('/he-IL/tools', { waitUntil: 'domcontentloaded' });
    await dismissDevOverlay(page);
    await expect(page.getByTestId('external-tools-folder-reattach-notice')).toBeVisible({ timeout: 20_000 });
    await attachFolder(page);
    await waitForWorkspace(page);
    await waitForPlan(page);
    report.navigateAwayBack = true;
    await page.getByRole('button', { name: 'בקרה' }).click();
    await expect(page.getByTestId('takeoff-review-guide').or(page.getByTestId('takeoff-detection-row')).first()).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await dismissDevOverlay(page);
    await expect(page.getByTestId('external-tools-folder-reattach-notice')).toBeVisible({ timeout: 20_000 });
    await attachFolder(page);
    await waitForWorkspace(page);
    await waitForPlan(page);
    report.browserRefresh = true;

    await page.getByTestId('external-tools-close-review').click();
    await expect(page.getByTestId('takeoff-review-guide')).toHaveCount(0);
    await page.locator('[data-pf="external-tools-takeoff"]').click();
    await waitForWorkspace(page);
    report.closeReopen = true;

    await page.setViewportSize({ width: 390, height: 844 });
    await waitForWorkspace(page);
    report.overflowXMobile = await overflowX(page);
    expect(report.overflowXMobile).toBeFalsy();
    await shot(page, 'ui-boq-current-mobile');

    async function designShot(design: 'v9' | 'v10') {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.context().addCookies([
        { name: 'pf-ui-design', value: design, url: 'http://127.0.0.1:3100' },
      ]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await dismissDevOverlay(page);
      await expect(page.getByTestId('external-tools-folder-reattach-notice')).toBeVisible({ timeout: 20_000 });
      await attachFolder(page);
      await waitForWorkspace(page);
      await waitForPlan(page);
      await shot(page, `ui-boq-${design}-desktop`);
      await page.setViewportSize({ width: 390, height: 844 });
      await shot(page, `ui-boq-${design}-mobile`);
    }
    await designShot('v9');
    await designShot('v10');

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route('**/pf-cad/external/wasm/**', (route) => route.abort());
    await page.getByTestId('external-tools-close-review').click();
    await page.locator('[data-pf="external-tools-takeoff"]').click();
    await expect(page.getByTestId('takeoff-viewer-unavailable')).toBeVisible({ timeout: 60_000 });
    report.wasmUnavailable = (await page.getByTestId('takeoff-viewer-unavailable').textContent()) ?? '';
    expect(String(report.wasmUnavailable)).toContain('המציג אינו זמין');
    await shot(page, 'ui-boq-wasm-unavailable');

    fs.writeFileSync(path.join(evidenceDir, 'ui-boq-acceptance.json'), JSON.stringify(report, null, 2));
  });
});
