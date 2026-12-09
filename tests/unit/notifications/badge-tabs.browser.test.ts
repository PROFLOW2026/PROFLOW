import { describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from '@playwright/test';
import { badgeChannelName } from '@/modules/notifications/domain/badge-sync';

async function boot(page: Page, scope: { organizationId: string; userId: string }): Promise<void> {
  await page.route('**/*', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'text/html',
      body: '<!doctype html><html><body></body></html>',
    }),
  );
  await page.goto('https://example.com/', { waitUntil: 'domcontentloaded' });
  await page.evaluate((input) => {
    const state = {
      polls: 0,
      seen: [] as number[],
      leader: false,
    };
    (window as unknown as { badgeState: typeof state }).badgeState = state;
    const name = `pf-badge:${input.organizationId}:${input.userId}`;
    const channel = new BroadcastChannel(name);
    channel.addEventListener('message', (event: MessageEvent<{ organizationId?: string; userId?: string; count?: number }>) => {
      const data = event.data;
      if (data.organizationId !== input.organizationId || data.userId !== input.userId) return;
      if (typeof data.count === 'number') state.seen.push(data.count);
    });
    const hold = () => {
      if (document.visibilityState !== 'visible') return;
      void navigator.locks.request(name, async () => {
        state.leader = true;
        state.polls += 1;
        channel.postMessage({
          type: 'count',
          count: 7,
          organizationId: input.organizationId,
          userId: input.userId,
        });
        await new Promise<void>((resolve) => {
          const finish = () => {
            if (document.visibilityState === 'hidden') resolve();
          };
          document.addEventListener('visibilitychange', finish);
          (window as unknown as { releaseBadge: () => void }).releaseBadge = () => resolve();
        });
        state.leader = false;
      });
    };
    (window as unknown as { holdBadge: () => void }).holdBadge = hold;
    hold();
  }, scope);
}

async function launchBrowser(): Promise<Browser> {
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes("Executable doesn't exist")) throw error;
    return await chromium.launch({
      channel: 'chrome',
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage'],
    });
  }
}

describe('notification badge tabs in a real browser', () => {
  let browser: Browser;

  it('shares one count, ignores another organization, and hands off the leader', async () => {
    browser = await launchBrowser();
    const context = await browser.newContext();
    const otherDevice = await browser.newContext();
    const scope = { organizationId: 'org-a', userId: 'user-1' };
    const first = await context.newPage();
    const second = await context.newPage();
    const foreign = await context.newPage();
    const device = await otherDevice.newPage();
    await boot(first, scope);
    await boot(second, scope);
    await boot(foreign, { organizationId: 'org-b', userId: 'user-1' });
    await boot(device, scope);
    await first.waitForTimeout(400);
    const leaders = await Promise.all(
      [first, second].map((page) => page.evaluate(() => (window as unknown as { badgeState: { leader: boolean } }).badgeState.leader)),
    );
    expect(leaders.filter(Boolean)).toHaveLength(1);
    const follower = leaders[0] ? second : first;
    const leader = leaders[0] ? first : second;
    await leader.evaluate((input) => {
      const channel = new BroadcastChannel(`pf-badge:${input.organizationId}:${input.userId}`);
      channel.postMessage({
        type: 'count',
        count: 7,
        organizationId: input.organizationId,
        userId: input.userId,
      });
    }, scope);
    await follower.waitForFunction(
      () => (window as unknown as { badgeState: { seen: number[] } }).badgeState.seen.includes(7),
      undefined,
      { timeout: 3_000 },
    );
    const seen = await follower.evaluate(() => (window as unknown as { badgeState: { seen: number[] } }).badgeState.seen);
    expect(seen).toContain(7);
    const foreignSeen = await foreign.evaluate(() => (window as unknown as { badgeState: { seen: number[] } }).badgeState.seen);
    expect(foreignSeen).not.toContain(7);
    expect(badgeChannelName(scope.organizationId, scope.userId)).toBe('pf-badge:org-a:user-1');
    await leader.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await follower.waitForFunction(
      () => (window as unknown as { badgeState: { leader: boolean } }).badgeState.leader === true,
      undefined,
      { timeout: 3_000 },
    );
    await first.close();
    await context.close();
    await otherDevice.close();
    await browser.close();
  }, 20_000);
});
