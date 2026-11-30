/**
 * Focused UI checks for EXLFY pickers and wizard. Does not run a Worker analysis.
 * Folder pick is diagnosed via a real change event (DataTransfer), not setInputFiles alone.
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { loadWorld } from '../fixtures/world';

const evidenceDir = path.resolve('docs/audits/evidence/exlfy-master-remainder-2026-11-30');
const folder3643 = path.resolve('tmp-3643-original');
const world = loadWorld();
const listUrl = `/he-IL/projects/${world.projectId}/takeoff`;

function readUiFile(rel: string) {
  const full = path.join(folder3643, rel);
  return {
    name: path.basename(rel),
    relativePath: rel.replaceAll('\\', '/'),
    mime: rel.toLowerCase().endsWith('.dwg') ? 'application/acad' : 'application/octet-stream',
    buffer: [...fs.readFileSync(full)],
  };
}

async function dismissDevOverlay(page: Page) {
  await page.evaluate(() => {
    document.querySelectorAll('nextjs-portal').forEach((el) => el.remove());
  }).catch(() => undefined);
}

async function attachViaChangeEvent(
  page: Page,
  selector: string,
  files: Array<{ name: string; relativePath: string; mime: string; buffer: number[] }>,
) {
  return page.evaluate(
    ({ selector: sel, files: next }) => {
      const input = document.querySelector(sel) as HTMLInputElement | null;
      if (!input) return { ok: false, reason: 'input_missing' };
      const dt = new DataTransfer();
      for (const file of next) {
        const blob = new File([new Uint8Array(file.buffer)], file.name, { type: file.mime });
        Object.defineProperty(blob, 'webkitRelativePath', { value: file.relativePath });
        dt.items.add(blob);
      }
      const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'files');
      proto?.set?.call(input, dt.files);
      if (input.files?.length !== next.length) {
        try {
          Object.defineProperty(input, 'files', { configurable: true, value: dt.files });
        } catch {
          return { ok: false, reason: 'files_not_assignable', count: input.files?.length ?? 0 };
        }
      }
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, count: input.files?.length ?? 0, webkitdirectory: input.hasAttribute('webkitdirectory') };
    },
    { selector, files },
  );
}

test.describe.configure({ timeout: 90_000 });

test.describe('EXLFY focused UI', () => {
  test.beforeEach(async ({ page }) => {
    fs.mkdirSync(evidenceDir, { recursive: true });
    await page.route('**/api/tools/external/sessions/**/analyze', (route) => route.abort());
  });

  test('folder pick wires a directory input and a real change event lists files then starts upload', async ({
    page,
  }) => {
    const posts: string[] = [];
    page.on('request', (req) => {
      if (req.method() === 'POST' && req.url().includes('/api/tools/external/sessions')) posts.push(req.url());
    });
    await page.goto('/he-IL/tools', { waitUntil: 'domcontentloaded' });
    await dismissDevOverlay(page);
    await expect(page.getByTestId('external-tools-home')).toHaveAttribute('data-client-ready', '1', { timeout: 30_000 });
    const folderBtn = page.getByTestId('external-tools-takeoff-folder');
    await expect(folderBtn).toBeVisible();
    const input = page.getByTestId('external-tools-takeoff-folder-input');
    await expect(input).toBeAttached();
    const attrs = await input.evaluate((el: HTMLInputElement) => ({
      type: el.type,
      multiple: el.multiple,
      webkitdirectory: el.hasAttribute('webkitdirectory') || Boolean((el as HTMLInputElement & { webkitdirectory?: boolean }).webkitdirectory),
      accept: el.getAttribute('accept'),
    }));
    expect(attrs.type).toBe('file');
    expect(attrs.webkitdirectory).toBeTruthy();
    const files = [
      readUiFile('3643-EL - Standard/3643-EL.dwg'),
      readUiFile('electric black 50.ctb'),
    ];
    const chain = await attachViaChangeEvent(page, '[data-testid="external-tools-takeoff-folder-input"]', files);
    fs.writeFileSync(path.join(evidenceDir, 'ui-folder-event-chain.json'), JSON.stringify({ attrs, chain }, null, 2));
    expect(chain.ok, `folder change event failed: ${JSON.stringify(chain)}`).toBeTruthy();
    await expect(page.getByTestId('external-tools-selected-file').filter({ hasText: '3643-EL.dwg' }).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect.poll(() => posts.some((url) => /\/sessions$/.test(new URL(url).pathname) || url.endsWith('/sessions')), {
      timeout: 15_000,
    }).toBeTruthy();
    await page.screenshot({ path: path.join(evidenceDir, 'ui-folder-pick.png') });
  });

  test('ZIP pick is a separate input from folder pick', async ({ page }) => {
    await page.goto('/he-IL/tools', { waitUntil: 'domcontentloaded' });
    await dismissDevOverlay(page);
    await expect(page.getByTestId('external-tools-home')).toHaveAttribute('data-client-ready', '1', { timeout: 30_000 });
    await expect(page.getByRole('button', { name: 'פתיחת ZIP לכתב כמויות' })).toBeVisible();
    const zipInput = page.locator('input[type="file"][accept=".zip"]');
    await expect(zipInput.first()).toBeAttached();
    const folderInput = page.getByTestId('external-tools-takeoff-folder-input');
    const zipIsFolder = await zipInput.first().evaluate((el) => el.hasAttribute('webkitdirectory'));
    const folderIsZip = await folderInput.evaluate((el) => el.getAttribute('accept') === '.zip');
    expect(zipIsFolder).toBeFalsy();
    expect(folderIsZip).toBeFalsy();
  });

  test('single file pick uses the files input and shows the chosen drawing', async ({ page }) => {
    await page.goto('/he-IL/tools', { waitUntil: 'domcontentloaded' });
    await dismissDevOverlay(page);
    await expect(page.getByTestId('external-tools-home')).toHaveAttribute('data-client-ready', '1', { timeout: 30_000 });
    await expect(page.getByTestId('external-tools-takeoff-files')).toBeAttached();
    const files = [readUiFile('3643-EL - Standard/3643-EL.dwg')];
    const chain = await attachViaChangeEvent(page, '[data-testid="external-tools-takeoff-files"]', files);
    expect(chain.ok).toBeTruthy();
    await expect(page.getByTestId('external-tools-selected-file').filter({ hasText: '3643-EL.dwg' }).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('פותחים סשן זמני')).toBeVisible({ timeout: 15_000 });
    await page.screenshot({ path: path.join(evidenceDir, 'ui-single-file.png') });
  });

  test('wizard shows office select, regular mode, pending file, start, and export actions on workspace', async ({
    page,
  }) => {
    await page.goto(listUrl, { waitUntil: 'domcontentloaded' });
    await dismissDevOverlay(page);
    await expect(page.getByTestId('takeoff-analyses-list')).toHaveAttribute('data-client-ready', '1', { timeout: 30_000 });
    await expect(page.getByTestId('takeoff-new-analysis')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('takeoff-new-analysis').click();
    await dismissDevOverlay(page);
    await expect(page.getByTestId('takeoff-upload-wizard')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('takeoff-mode-regular')).toBeVisible();
    await expect(page.getByTestId('takeoff-mode-office')).toBeVisible();
    await page.getByTestId('takeoff-mode-office').check();
    await expect(page.getByTestId('takeoff-office-select')).toBeVisible();
    await page.getByTestId('takeoff-mode-regular').check();
    const files = [readUiFile('3643-EL - Standard/3643-EL.dwg')];
    const chain = await attachViaChangeEvent(page, '[data-testid="takeoff-upload-input"]', files);
    expect(chain.ok).toBeTruthy();
    await expect(page.getByTestId('takeoff-pending-file')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('takeoff-start-analysis')).toBeVisible();
    await page.screenshot({ path: path.join(evidenceDir, 'ui-wizard-office-regular.png') });
    await page.getByTestId('takeoff-wizard-close').click();
    await expect(page.getByTestId('takeoff-upload-wizard')).toHaveCount(0, { timeout: 10_000 });
    await page.getByTestId('takeoff-analysis-open').filter({ hasText: 'מאושר' }).first().click();
    await expect(page).toHaveURL(/\/takeoff\/[0-9a-f-]{36}/, { timeout: 15_000 });
    await expect(page.getByTestId('takeoff-action-bar')).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId('takeoff-export-xlsx')).toBeVisible();
    await expect(page.getByTestId('takeoff-export-boq-pdf')).toBeVisible();
    await page.screenshot({ path: path.join(evidenceDir, 'ui-export-actions.png') });
  });
});
