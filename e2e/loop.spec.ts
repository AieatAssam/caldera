import { test, expect, type Page } from '@playwright/test';
import './debug';
import { dailyIndex, freshProfile, serialize, STORAGE_KEY, type Profile } from '../src/game/meta';
import { LEVEL_COUNT } from '../src/game/levels';

const SHOT = 'e2e/screenshots';

// Opens url with empty storage: the page is loaded once to reach the origin, storage is cleared, then url is loaded.
async function fresh(page: Page, url = '/'): Promise<void> {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.goto(url);
  await ready(page);
}

// Opens url with a profile already in storage.
async function seeded(page: Page, profile: Profile, url = '/'): Promise<void> {
  await page.goto('/');
  await page.evaluate(
    ([key, value]) => localStorage.setItem(key, value),
    [STORAGE_KEY, serialize(profile)] as const,
  );
  await page.goto(url);
  await ready(page);
}

async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 2, null, { timeout: 60_000 });
}

test('losing a level shows its cause, banks nothing and keeps the next level locked', async ({ page }) => {
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await fresh(page, '/?level=0&speed=4');
  expect(await page.evaluate(() => window.__caldera.bank)).toBe(0);
  // No walls and no evacuation: the village is lost once the eruption runs out.
  await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
  await page.getByRole('button', { name: 'Ready', exact: true }).click();
  await expect(page.locator('#end')).toBeVisible({ timeout: 280_000 });
  await expect(page.locator('#end-title')).toHaveText('VILLAGE LOST');
  await expect(page.locator('#end-wrong')).toBeVisible();
  await expect(page.locator('#end-causes li').first()).toContainText(/Wall breached|house was lost|died to/);
  await expect(page.getByRole('button', { name: 'Show me' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next level', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__caldera.bank)).toBe(0);
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await ready(page);
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Level 2', exact: true })).toBeDisabled();
  await page.screenshot({ path: `${SHOT}/loop-loss.png` });
  expect(errors).toEqual([]);
});

test('a win with the solver plan shows a medal, the next target, and the medal in the campaign list', async ({ page }) => {
  // Eruption is 900 ticks at 1x whatever the speed setting, so a full win takes minutes on a loaded machine.
  test.setTimeout(660_000);
  await fresh(page, '/?level=0&autoplan=1&speed=4');
  await expect(page.locator('#end')).toBeVisible({ timeout: 600_000 });
  await expect(page.locator('#end-title')).toHaveText('VILLAGE SAVED');
  await expect(page.locator('#end-medal')).toBeVisible();
  const medal = (await page.locator('#end-medal').textContent())?.toLowerCase() ?? '';
  expect(medal).toMatch(/bronze|silver|gold/);
  await expect(page.locator('#end-target')).not.toHaveText('');
  await page.screenshot({ path: `${SHOT}/loop-win.png` });
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await ready(page);
  // A cleared level counts as the tutorial being done: the title's primary button continues the campaign.
  await expect(page.locator('[data-view="menu"] button.primary')).toHaveText('Continue: level 2');
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  await expect(page.locator('table.levels tbody tr').nth(0).locator('td.medal')).toHaveText(new RegExp(medal, 'i'));
  await page.screenshot({ path: `${SHOT}/loop-campaign.png` });
});

test('a rescue run moves to its second island in place', async ({ page }) => {
  test.setTimeout(480_000);
  await fresh(page, '/?series=2026-12-08&autoplan=1&speed=4');
  await expect(page.locator('#mode')).toHaveText(/RESCUE 1 OF 3/);
  const first = await page.evaluate(() => window.__caldera.level);
  await expect(page.locator('#end')).toBeVisible({ timeout: 440_000 });
  await expect(page.locator('#end-title')).toHaveText('VILLAGE SAVED');
  await expect(page.locator('#end-series')).toContainText('1 of 3');
  await page.getByRole('button', { name: 'Next island', exact: true }).click();
  await expect(page.locator('#mode')).toHaveText(/RESCUE 2 OF 3/);
  expect(await page.evaluate(() => window.__caldera.screen)).toBe('game');
  expect(await page.evaluate(() => window.__caldera.level)).not.toBe(first);
});

test('sound starts on a click, the credits list the assets, and the settings persist', async ({ page }) => {
  await fresh(page);
  expect(await page.evaluate(() => window.__caldera.audioState)).toBe('locked');
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  await page.getByRole('button', { name: 'Back', exact: true }).click();
  const state = await page.evaluate(() => window.__caldera.audioState);
  expect(['running', 'suspended']).toContain(state);

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Credits', exact: true }).click();
  expect(await page.locator('.credit-list li').count()).toBeGreaterThanOrEqual(8);
  await page.getByRole('button', { name: 'Credits', exact: true }).click();

  // The pause menu renders its own copy of the settings panel (hidden here), so target the visible one.
  await page.locator('input[data-vol="master"]:visible').fill('0.3');
  await expect(page.locator('output[data-out="master"]:visible')).toHaveText('30 %');
  await page.reload();
  await ready(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.locator('input[data-vol="master"]:visible')).toHaveValue('0.3');
});

test('the achievements panel shows the count out of 12', async ({ page }) => {
  await fresh(page);
  await page.getByRole('button', { name: /^Achievements \d+\/12$/ }).click();
  await expect(page.locator('[data-ach-title]')).toHaveText(/Achievements \d+\/12/);
  await expect(page.locator('.achievement-list li')).toHaveCount(12);
  await page.screenshot({ path: `${SHOT}/loop-achievements.png` });
});

test('a returning Daily player sees today\'s best, attempts and streak on the title, and the best to beat in the HUD', async ({ page }) => {
  test.setTimeout(120_000);
  const today = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const profile = freshProfile();
  profile.dailies[today] = { date: today, challengeId: dailyIndex(today, LEVEL_COUNT), bestScore: 500, attempts: 2 };
  await seeded(page, profile);
  await expect(page.locator('[data-view="menu"]')).toContainText('Today: best 500, 2 attempts · streak 1 day');
  await page.getByRole('button', { name: 'Daily challenge', exact: true }).click();
  await ready(page);
  await expect(page.locator('#beat-stat')).toBeVisible();
  // Before the eruption the HUD shows the best alone: a delta against an untouched village would flatter.
  await expect(page.locator('#beat')).toHaveText('500');
  await page.screenshot({ path: `${SHOT}/loop-daily.png` });
});
