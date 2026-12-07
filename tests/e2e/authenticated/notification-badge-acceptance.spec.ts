import { readFileSync, writeFileSync } from 'node:fs';
import postgres from 'postgres';
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
  DATABASE_URL as PGLITE_URL,
  DUAL_ORG_USER,
  E2E_SINGLE_EMPLOYEE,
  OWNER,
  WORKER,
} from '../harness/config';
import { resolveHarnessDatabaseUrl } from '../harness/database-mode';
import { signInThroughForm } from '../fixtures/sign-in';

const databaseUrl = resolveHarnessDatabaseUrl(PGLITE_URL);
if (/supabase\.co|pooler\.supabase/i.test(databaseUrl) || !/(127\.0\.0\.1|localhost)/.test(databaseUrl)) {
  throw new Error('notification acceptance refused a non-local database');
}

const TRACE = 'tests/e2e/.badge-trace.jsonl';
const MEASURE = 'tests/e2e/.badge-measure.json';
const TITLE = 'התראת מונה בדיקה';

type TraceRow = { t: number; kind?: string; ms?: number; queries?: number; txs?: number; writes?: number };

function world(): { organizationId: string; otherOrganizationId: string } {
  return JSON.parse(readFileSync('tests/e2e/.world.json', 'utf8')) as {
    organizationId: string;
    otherOrganizationId: string;
  };
}

function readTrace(): TraceRow[] {
  try {
    return readFileSync(TRACE, 'utf8')
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as TraceRow);
  } catch {
    return [];
  }
}

function rowsSince(start: number, kind?: string): TraceRow[] {
  return readTrace().filter((row) => row.t >= start && (kind === undefined || row.kind === kind));
}

async function withSql<T>(fn: (sql: postgres.Sql) => Promise<T>): Promise<T> {
  const sql = postgres(databaseUrl, { max: 1, prepare: false, onnotice: () => {} });
  try {
    return await fn(sql);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

function bell(page: Page) {
  return page.getByRole('button', { name: /התראות/ }).first();
}

async function openHome(page: Page): Promise<number> {
  const started = Date.now();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      await page.goto('/he-IL/', { waitUntil: 'commit', timeout: 120_000 });
      break;
    } catch (error) {
      if (attempt === 1) throw error;
      await page.waitForTimeout(1_000);
    }
  }
  await expect(page.locator('[data-pf-shell="app"]')).toBeVisible({ timeout: 120_000 });
  await expect(bell(page)).toBeVisible({ timeout: 60_000 });
  return Date.now() - started;
}

async function insertNotice(userId: string, organizationId: string, title: string): Promise<void> {
  await withSql((sql) =>
    sql`
      insert into notifications (
        organization_id, recipient_user_id, type, domain, title, body, severity, dedupe_key, created_at, updated_at
      ) values (
        ${organizationId}::uuid, ${userId}::uuid, 'billing_overdue', 'billing', ${title},
        'בדיקת מונה', 'info', ${`badge-e2e-${title}`}, now(), now()
      )
      on conflict (organization_id, recipient_user_id, dedupe_key) do update
        set read_at = null, dismissed_at = null, resolved_at = null, title = excluded.title
    `,
  );
}

async function clearNotices(userId: string): Promise<void> {
  await withSql((sql) => sql`delete from notifications where recipient_user_id = ${userId}::uuid`);
}

async function expireSnapshot(userId: string, organizationId: string): Promise<void> {
  await withSql((sql) =>
    sql`
      update notification_attention_badge_snapshots
      set valid_until = now() - interval '1 minute',
          next_retry_at = null,
          refresh_owner = null,
          refresh_until = null
      where organization_id = ${organizationId}::uuid and user_id = ${userId}::uuid
    `,
  );
}

async function holdLease(userId: string, organizationId: string): Promise<void> {
  await withSql((sql) =>
    sql`
      update notification_attention_badge_snapshots
      set valid_until = now() - interval '1 minute',
          next_retry_at = null,
          refresh_owner = ${userId}::uuid,
          refresh_until = now() + interval '40 seconds'
      where organization_id = ${organizationId}::uuid and user_id = ${userId}::uuid
    `,
  );
}

async function emptyFreshSnapshot(userId: string, organizationId: string): Promise<void> {
  await withSql(async (sql) => {
    await sql`
      update notification_attention_badge_snapshots
      set cc_count = 0,
          active_attention_count = 0,
          valid_until = now() + interval '2 hours',
          next_retry_at = null,
          refresh_owner = null,
          refresh_until = null
      where organization_id = ${organizationId}::uuid and user_id = ${userId}::uuid
    `;
    await sql`
      update notification_badge_stored_items
      set cc_items = '[]'::jsonb
      where organization_id = ${organizationId}::uuid and user_id = ${userId}::uuid
    `;
  });
}

async function generation(userId: string, organizationId: string): Promise<number> {
  return withSql(async (sql) => {
    const rows = await sql<{ generation: string }[]>`
      select generation::text as generation
      from notification_attention_badge_snapshots
      where organization_id = ${organizationId}::uuid and user_id = ${userId}::uuid
    `;
    return Number(rows[0]?.generation ?? 0);
  });
}

async function setVisibility(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((isHidden) => {
    const state = isHidden ? 'hidden' : 'visible';
    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true,
      get: () => state,
    });
    Object.defineProperty(Document.prototype, 'hidden', {
      configurable: true,
      get: () => isHidden,
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}

test.describe.configure({ mode: 'serial', timeout: 600_000 });

test('empty bell, new notice, matching list, and removal', async ({ page }) => {
  const orgId = world().organizationId;
  await clearNotices(OWNER.id);
  const shellStarted = Date.now();
  await signInThroughForm(page, OWNER.email);
  await page.context().storageState({ path: 'tests/e2e/.auth/owner.json' });
  await expect(bell(page)).toBeVisible();
  const shellMs = Date.now() - shellStarted;
  await bell(page).click();
  await expect(
    page.getByText('אין התראות').or(page.getByRole('list', { name: 'התראות' })).first(),
  ).toBeVisible({ timeout: 180_000 });
  await page.keyboard.press('Escape');
  await emptyFreshSnapshot(OWNER.id, orgId);
  const emptyShellMs = await openHome(page);
  const emptyStart = Date.now();
  const emptyPosts = countPosts(page);
  await bell(page).click();
  await expect(page.getByText('אין התראות')).toBeVisible({ timeout: 30_000 });
  const emptyOpenMs = Date.now() - emptyStart;
  const emptyTrace = rowsSince(emptyStart, 'bell-open');
  const emptyCollects = rowsSince(emptyStart, 'collect').length;
  expect(emptyCollects).toBe(0);
  await page.keyboard.press('Escape');

  await insertNotice(OWNER.id, orgId, TITLE);
  await expireSnapshot(OWNER.id, orgId);
  const staleShellMs = await openHome(page);
  await expect(bell(page)).toHaveAccessibleName(/שלא נקרא/);
  const staleStart = Date.now();
  countPosts(page);
  await bell(page).click();
  await expect(page.getByText(TITLE)).toBeVisible({ timeout: 45_000 });
  const staleOpenMs = Date.now() - staleStart;
  const list = page.getByRole('list', { name: 'התראות' });
  await expect(list.getByText(TITLE)).toBeVisible();
  const itemCount = await list.locator('li').count();
  await expect(bell(page).locator('span')).toHaveText(itemCount > 99 ? '99+' : String(itemCount));
  const staleTrace = rowsSince(staleStart, 'bell-open');
  const staleCollects = rowsSince(staleStart, 'collect').length;
  await page.keyboard.press('Escape');

  const freshStart = Date.now();
  await bell(page).click();
  await expect(page.getByText(TITLE)).toBeVisible({ timeout: 30_000 });
  const freshOpenMs = Date.now() - freshStart;
  const freshTrace = rowsSince(freshStart, 'bell-open');
  const freshCollects = rowsSince(freshStart, 'collect').length;
  expect(freshCollects).toBe(0);
  await page.getByRole('button', { name: 'סמן הכול כנקרא' }).click();
  const notice = page.getByRole('list', { name: 'התראות' }).locator('li', { hasText: TITLE });
  await expect(notice).not.toHaveClass(/pf-bg-muted/, { timeout: 45_000 });
  const rows = page.getByRole('list', { name: 'התראות' }).locator('li');
  const rowCount = await rows.count();
  let unreadRows = 0;
  for (let index = 0; index < rowCount; index += 1) {
    const className = (await rows.nth(index).getAttribute('class')) ?? '';
    if (className.includes('pf-bg-muted')) unreadRows += 1;
  }
  if (unreadRows === 0) {
    await expect(bell(page)).toHaveAccessibleName('התראות');
  } else {
    await expect(bell(page).locator('span')).toHaveText(unreadRows > 99 ? '99+' : String(unreadRows));
  }

  const measure = {
    shellMs,
    emptyShellMs,
    staleShellMs,
    emptyOpenMs,
    emptyPosts: emptyPosts(),
    emptyQueries: emptyTrace.at(-1)?.queries ?? null,
    emptyTxs: emptyTrace.at(-1)?.txs ?? null,
    emptyWrites: emptyTrace.at(-1)?.writes ?? null,
    emptyServerMs: emptyTrace.at(-1)?.ms ?? null,
    staleOpenMs,
    staleQueries: staleTrace.at(-1)?.queries ?? null,
    staleTxs: staleTrace.at(-1)?.txs ?? null,
    staleWrites: staleTrace.at(-1)?.writes ?? null,
    staleServerMs: staleTrace.at(-1)?.ms ?? null,
    staleCollects,
    freshOpenMs,
    freshQueries: freshTrace.at(-1)?.queries ?? null,
    freshTxs: freshTrace.at(-1)?.txs ?? null,
    freshWrites: freshTrace.at(-1)?.writes ?? null,
    freshServerMs: freshTrace.at(-1)?.ms ?? null,
    freshCollects,
  };
  writeFileSync(MEASURE, `${JSON.stringify(measure, null, 2)}\n`);
});

test('two tabs share one poll, and a hidden leader yields', async ({ page }) => {
  const orgId = world().organizationId;
  await insertNotice(OWNER.id, orgId, TITLE);
  await expireSnapshot(OWNER.id, orgId);
  const before = await generation(OWNER.id, orgId);
  const started = Date.now();
  await openHome(page);
  const second = await page.context().newPage();
  await openHome(second);
  await expect.poll(async () => rowsSince(started, 'collect').length, { timeout: 60_000 }).toBe(1);
  await expect(bell(page)).toHaveAccessibleName(/שלא נקרא/);
  await expect(bell(second)).toHaveAccessibleName(/שלא נקרא/);
  const afterTabs = await generation(OWNER.id, orgId);
  expect(afterTabs).toBeGreaterThan(before);
  expect(afterTabs).toBeLessThanOrEqual(before + 2);

  await second.evaluate(() => {
    const real = Date.now;
    Date.now = () => real() + 90_000;
  });
  const collectsBeforeHide = rowsSince(started, 'collect').length;
  await setVisibility(page, false);
  await page.close();
  await setVisibility(second, false);
  await setVisibility(second, true);
  await expect(bell(second)).toHaveAccessibleName(/שלא נקרא/);
  expect(rowsSince(started, 'collect').length - collectsBeforeHide).toBeLessThanOrEqual(1);
  await second.close();
});

test('separate browser contexts do not collect twice', async ({ browser }) => {
  const orgId = world().organizationId;
  await insertNotice(OWNER.id, orgId, TITLE);
  await expireSnapshot(OWNER.id, orgId);
  const before = await generation(OWNER.id, orgId);
  const started = Date.now();
  const left = await ownerContext(browser);
  const right = await ownerContext(browser);
  const leftPage = await left.newPage();
  const rightPage = await right.newPage();
  await Promise.all([openHome(leftPage), openHome(rightPage)]);
  await expect.poll(async () => rowsSince(started, 'collect').length, { timeout: 60_000 }).toBeLessThanOrEqual(1);
  expect(await generation(OWNER.id, orgId)).toBeLessThanOrEqual(before + 2);
  await expect(bell(leftPage)).toHaveAccessibleName(/שלא נקרא/);
  await expect(bell(rightPage)).toHaveAccessibleName(/שלא נקרא/);
  await left.close();
  await right.close();
});

test('organization switch, user switch, revoked read, and logout', async ({ browser, page }) => {
  const orgs = world();
  await insertNotice(DUAL_ORG_USER.id, orgs.organizationId, 'התראת ארגון א');
  await insertNotice(DUAL_ORG_USER.id, orgs.otherOrganizationId, 'התראת ארגון ב');
  await rememberOrg(DUAL_ORG_USER.id, orgs.otherOrganizationId);
  const dual = await browser.newContext({ locale: 'he-IL', viewport: { width: 1440, height: 900 } });
  const dualPage = await dual.newPage();
  await signInThroughForm(dualPage, DUAL_ORG_USER.email);
  await showOrg(dualPage, 'לוי שיפוצים');
  await bell(dualPage).click();
  await expect(dualPage.getByText('התראת ארגון ב')).toBeVisible({ timeout: 45_000 });
  await expect(dualPage.getByText('התראת ארגון א')).toHaveCount(0);
  await dualPage.keyboard.press('Escape');
  await showOrg(dualPage, 'חשמל דנה בע"מ');
  await bell(dualPage).click();
  await expect(dualPage.getByText('התראת ארגון א')).toBeVisible({ timeout: 45_000 });
  await expect(dualPage.getByText('התראת ארגון ב')).toHaveCount(0);
  await dual.close();

  await clearNotices(WORKER.id);
  await insertNotice(OWNER.id, orgs.organizationId, TITLE);
  await openHome(page);
  await page.getByRole('button', { name: 'תפריט משתמש' }).click();
  await page.getByRole('menuitem', { name: 'התנתקות' }).click();
  await expect(page).toHaveURL(/sign-in/, { timeout: 30_000 });
  await expect(bell(page)).toHaveCount(0);

  const worker = await browser.newContext({ locale: 'he-IL', viewport: { width: 1440, height: 900 } });
  const workerPage = await worker.newPage();
  await signInThroughForm(workerPage, WORKER.email);
  await bell(workerPage).click();
  await expect(workerPage.getByText(TITLE)).toHaveCount(0);
  const removed = await withSql(async (sql) => {
    const rows = await sql<{ role_id: string; organization_id: string }[]>`
      delete from role_permissions rp
      using role_assignments ra
      where ra.user_id = ${WORKER.id}::uuid
        and ra.role_id = rp.role_id
        and rp.permission_key = 'notifications.read'
      returning rp.role_id::text as role_id, rp.organization_id::text as organization_id
    `;
    return rows;
  });
  if (removed.length > 0) {
    await workerPage.reload({ waitUntil: 'commit' });
    await expect(bell(workerPage)).toHaveAccessibleName('התראות');
    await withSql(async (sql) => {
      for (const row of removed) {
        await sql`
          insert into role_permissions (organization_id, role_id, permission_key, created_at, updated_at)
          values (${row.organization_id}::uuid, ${row.role_id}::uuid, 'notifications.read', now(), now())
          on conflict (role_id, permission_key) do nothing
        `;
      }
    });
  }
  await worker.close();
});

test('mobile, service worker, missing locks, partial list, and a null poll', async ({ browser, page }) => {
  const orgId = world().organizationId;
  await insertNotice(OWNER.id, orgId, TITLE);
  await expireSnapshot(OWNER.id, orgId);
  const mobile = await browser.newContext({
    storageState: 'tests/e2e/.auth/owner.json',
    locale: 'he-IL',
    viewport: { width: 390, height: 844 },
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
  });
  const mobilePage = await mobile.newPage();
  await openHome(mobilePage);
  await expect(bell(mobilePage)).toBeVisible();
  const manifest = await mobilePage.locator('link[rel="manifest"]').getAttribute('href');
  expect(manifest).toContain('manifest');
  // `next dev` does not auto-register the worker (HMR). Prove the file is served
  // and can install, then unregister so it does not keep controlling this origin.
  const workerState = await mobilePage.evaluate(async () => {
    const response = await Promise.race([
      fetch('/sw.js', { cache: 'no-store' }).then((result) => result.status).catch(() => 0),
      new Promise<number>((resolve) => {
        window.setTimeout(() => resolve(0), 8_000);
      }),
    ]);
    if (!('serviceWorker' in navigator) || response !== 200) {
      return { response, hasServiceWorker: 'serviceWorker' in navigator, state: 'absent' };
    }
    const registration = await Promise.race([
      navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }),
      new Promise<ServiceWorkerRegistration | null>((resolve) => {
        window.setTimeout(() => resolve(null), 15_000);
      }),
    ]);
    const worker = registration?.active ?? registration?.installing ?? registration?.waiting ?? null;
    const state = worker?.state ?? 'missing';
    await registration?.unregister().catch(() => undefined);
    return { response, hasServiceWorker: true, state };
  });
  expect(workerState.response).toBe(200);
  expect(workerState.hasServiceWorker).toBe(true);
  expect(['installing', 'installed', 'activating', 'activated']).toContain(workerState.state);
  await bell(mobilePage).click();
  await expect(mobilePage.getByText(TITLE)).toBeVisible({ timeout: 45_000 });
  await mobile.close();

  const employee = await browser.newContext({ locale: 'he-IL', viewport: { width: 390, height: 844 } });
  const employeePage = await employee.newPage();
  await employeePage.goto('/he-IL/employee/login');
  await employeePage.locator('#username').fill(E2E_SINGLE_EMPLOYEE.username);
  await employeePage.locator('#pin').fill(E2E_SINGLE_EMPLOYEE.pin);
  await employeePage.getByRole('button', { name: 'כניסה' }).click();
  await expect(employeePage.locator('[data-pf-employee-app]')).toBeVisible({ timeout: 45_000 });
  await expect(employeePage.getByRole('button', { name: /התראות/ }).first()).toBeVisible();
  await employee.close();

  const bare = await browser.newContext({
    storageState: 'tests/e2e/.auth/owner.json',
    locale: 'he-IL',
    viewport: { width: 1440, height: 900 },
  });
  await bare.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { configurable: true, get: () => undefined });
    Object.defineProperty(window, 'BroadcastChannel', { configurable: true, get: () => undefined });
  });
  const barePage = await bare.newPage();
  await expireSnapshot(OWNER.id, orgId);
  const bareStart = Date.now();
  await openHome(barePage);
  await expect.poll(async () => rowsSince(bareStart, 'badge-poll').length, { timeout: 45_000 }).toBeGreaterThan(0);
  await expect(barePage.getByRole('button', { name: /התראות/ }).first()).toHaveAccessibleName(/שלא נקרא/);
  await barePage.evaluate(() => {
    const real = Date.now;
    Date.now = () => real() + 90_000;
  });
  const beforeBackground = rowsSince(0, 'badge-poll').length;
  await setVisibility(barePage, false);
  await setVisibility(barePage, true);
  await expect
    .poll(async () => rowsSince(0, 'badge-poll').length, { timeout: 20_000 })
    .toBeGreaterThan(beforeBackground);
  await bare.close();

  await holdLease(OWNER.id, orgId);
  const nullStart = Date.now();
  await openHome(page);
  await expect.poll(async () => rowsSince(nullStart, 'badge-poll').length, { timeout: 45_000 }).toBeGreaterThan(0);
  await expect(bell(page)).toHaveAttribute('aria-busy', 'true');
  await expect(bell(page)).toHaveAccessibleName(/שלא נקרא/);
  await bell(page).click();
  await expect(page.getByText('חלק מההתראות לא נטענו')).toBeVisible({ timeout: 30_000 });
  await expect(bell(page)).toHaveAccessibleName(/שלא נקרא/);
});

function countPosts(page: Page): () => number {
  let posts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST') posts += 1;
  });
  return () => posts;
}

async function ownerContext(browser: Browser) {
  return browser.newContext({
    storageState: 'tests/e2e/.auth/owner.json',
    locale: 'he-IL',
    viewport: { width: 1440, height: 900 },
  });
}

async function rememberOrg(userId: string, organizationId: string): Promise<void> {
  await withSql((sql) =>
    sql`
      insert into user_preferences (id, user_id, active_organization_id, created_at, updated_at)
      values (gen_random_uuid(), ${userId}::uuid, ${organizationId}::uuid, now(), now())
      on conflict (user_id) do update
        set active_organization_id = excluded.active_organization_id,
            updated_at = now()
    `,
  );
}

async function showOrg(page: Page, name: string): Promise<void> {
  const current = page.getByRole('button', { name: /ארגון נוכחי/ });
  const label = `${(await current.getAttribute('aria-label')) ?? ''} ${(await current.textContent()) ?? ''}`;
  if (!label.includes(name)) {
    await current.click();
    await page.getByRole('menuitem', { name }).click();
  }
  await expect(page.locator('[data-pf-shell="app"], [data-pf-shell="employee"]')).toBeVisible({
    timeout: 120_000,
  });
  await expect(page.getByText(name).first()).toBeVisible({ timeout: 30_000 });
}
