/**
 * Focused visual proof: real XREF in the viewer, focus on background, mobile workspace.
 * Reuses the existing isolated session. Does not start a new Worker job.
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const evidenceDir = path.resolve('docs/audits/evidence/exlfy-takeoff-reliability-2026-11-30');
const folder3643 = path.resolve('tmp-3096-el/3643-EL - Standard');
const sessionFile = path.join(evidenceDir, 'dwg-e2e-export.json');
const report: Record<string, unknown> = { testData: true, notGt: true };

test.describe.configure({ mode: 'serial', timeout: 180_000 });

async function dismissDevOverlay(page: Page) {
  await page
    .evaluate(() => {
      document.querySelectorAll('nextjs-portal').forEach((el) => el.remove());
    })
    .catch(() => undefined);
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
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, count: el.files?.length ?? 0, paths: next.map((f) => f.relativePath) };
    },
    { selector: '[data-testid="external-tools-takeoff-folder-input"]', files },
  );
  if (!chain.ok) throw new Error(`folder attach failed: ${JSON.stringify(chain)}`);
  report.attachedPaths = chain.paths;
}

test('viewer XREF, focus, mobile workspace', async ({ page }) => {
  const sessionId = JSON.parse(fs.readFileSync(sessionFile, 'utf8')).sessionId as string;
  report.sessionId = sessionId;
  await page.addInitScript(
    ({ id }) => {
      sessionStorage.setItem('exlfy-external-review', JSON.stringify({ sessionId: id, hostName: '3643-EL.dwg' }));
    },
    { id: sessionId },
  );
  await page.goto('/he-IL/tools', { waitUntil: 'domcontentloaded' });
  await dismissDevOverlay(page);
  await expect(page.getByTestId('external-tools-home')).toHaveAttribute('data-client-ready', '1', { timeout: 30_000 });
  await expect(page.getByTestId('external-tools-folder-reattach-notice')).toBeVisible({ timeout: 20_000 });
  await attachFolder(page);
  await expect(page.getByTestId('takeoff-action-bar').or(page.getByTestId('takeoff-review-guide')).first()).toBeVisible({
    timeout: 60_000,
  });
  const plan = page.getByTestId('takeoff-dwg-plan');
  await plan.scrollIntoViewIfNeeded();
  await expect(plan).toHaveAttribute('data-load-phase', 'ready', { timeout: 180_000 });
  report.planBackground = await plan.getAttribute('data-background');
  report.planSheets = await plan.getAttribute('data-cad-sheets');
  report.backgroundToggle = await page.getByTestId('takeoff-background-toggle').isVisible().catch(() => false);
  report.backgroundMissing = await page.getByTestId('takeoff-background-missing').isVisible().catch(() => false);
  report.vtkListed = await page.getByTestId('external-tools-selected-file').filter({ hasText: 'vtk-' }).count();
  report.indexedNames = await page.getByTestId('external-tools-selected-file').allTextContents();
  await page.screenshot({
    path: path.join(evidenceDir, 'ui-boq-xref-desktop.png'),
    fullPage: false,
  });

  await page.getByRole('button', { name: 'בקרה' }).click().catch(() => undefined);
  await page.keyboard.press('Escape');
  const rows = page.getByTestId('takeoff-detection-row');
  if ((await rows.count()) > 0) {
    await rows.first().click({ force: true });
    await page.keyboard.press('Escape');
  }
  const focusBtn = page.getByTestId('takeoff-symbol-focus-zoom');
  if (await focusBtn.isVisible().catch(() => false)) await focusBtn.click();
  report.focusPoint = await page.getByTestId('takeoff-focus-point').isVisible().catch(() => false);
  report.focusId = await plan.getAttribute('data-focus-id');
  await page.screenshot({
    path: path.join(evidenceDir, 'ui-boq-xref-focus.png'),
    fullPage: false,
  });

  if (report.backgroundToggle) {
    await page.getByTestId('takeoff-background-toggle').selectOption('hidden').catch(() => undefined);
    await page.screenshot({
      path: path.join(evidenceDir, 'ui-boq-xref-hidden.png'),
      fullPage: false,
    });
    await page.getByTestId('takeoff-background-toggle').selectOption('shown').catch(() => undefined);
    await page.screenshot({
      path: path.join(evidenceDir, 'ui-boq-xref-shown.png'),
      fullPage: false,
    });
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId('takeoff-action-bar').scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(evidenceDir, 'ui-boq-mobile-toolbar.png'),
    fullPage: false,
  });
  await plan.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: path.join(evidenceDir, 'ui-boq-mobile-plan.png'),
    fullPage: false,
  });
  await page.screenshot({
    path: path.join(evidenceDir, 'ui-boq-mobile-workspace-full.png'),
    fullPage: true,
  });
  report.overflowXMobile = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth + 2,
  );
  fs.writeFileSync(path.join(evidenceDir, 'ui-boq-visual-xref.json'), JSON.stringify(report, null, 2));
  expect(report.vtkListed, 'vtk XREF files must remain in the local index').toBeGreaterThan(0);
});
