import { test, expect, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import './debug';
import { dailyIndex, freshProfile, serialize, STORAGE_KEY, UNLOCKS, type Profile } from '../src/game/meta';

// Read from the committed list rather than imported: src/game/levels.ts loads JSON, which Playwright's Node loader
// rejects without an import attribute.
const LEVELS: readonly { seed: number; budget: number; par: number }[] = JSON.parse(
  readFileSync('src/game/levels.json', 'utf8'),
);
const LEVEL_COUNT = LEVELS.length;

const SHOT = 'e2e/screenshots';
const DAILY_DATE = '2026-12-08';

// The local calendar date, as the title screen's Daily button computes it.
function localToday(): string {
  const d = new Date();
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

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

test('title menu shows the three modes with no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await fresh(page);
  await expect(page.getByRole('heading', { name: 'CALDERA', exact: true })).toBeVisible();
  for (const name of ['Campaign', 'Daily challenge', 'Workshop'])
    await expect(page.getByRole('button', { name, exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__caldera.screen)).toBe('menu');
  await page.screenshot({ path: `${SHOT}/m6-menu.png` });
  expect(errors).toEqual([]);
});

test('campaign lists every level, only level 1 is open on a fresh profile, and a level starts with its budget', async ({
  page,
}) => {
  await fresh(page);
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  const rows = page.locator('table.levels tbody tr');
  await expect(rows).toHaveCount(LEVEL_COUNT);
  await expect(page.getByRole('button', { name: 'Level 1', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Level 2', exact: true })).toBeDisabled();
  await expect(rows.nth(1).locator('td').last()).toHaveText('locked: clear level 1 first');
  await page.screenshot({ path: `${SHOT}/m6-campaign.png` });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Campaign', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  await page.getByRole('button', { name: 'Level 1', exact: true }).click();
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.level === 0 && window.__caldera.frames > 2);
  expect(await page.evaluate(() => window.__caldera.screen)).toBe('game');
  const budget = LEVELS[0].budget;
  await expect(page.locator('#budget')).toHaveText(`${budget} / ${budget}`);
  await expect(page.locator('#mode')).toHaveText('LEVEL 1');
});

test('workshop: a fresh profile cannot afford anything; a purchase is paid, shown and kept across a reload', async ({
  page,
}) => {
  await fresh(page);
  await page.getByRole('button', { name: 'Workshop', exact: true }).click();
  const panel = page.locator('.workshop-panel');
  await expect(panel.locator('.ws-row')).toHaveCount(UNLOCKS.length);
  await expect(panel.locator('.ws-row[data-state="funds"]')).toHaveCount(UNLOCKS.length);
  await expect(panel.locator('[data-bank]')).toHaveText('0');

  await seeded(page, { ...freshProfile(), bank: 2000, lifetime: 2000 });
  await page.getByRole('button', { name: 'Workshop', exact: true }).click();
  const excavator = UNLOCKS.find((u) => u.id === 'excavator');
  if (!excavator) throw new Error('excavator unlock missing');
  await page.getByRole('button', { name: `Buy ${excavator.name} for ${excavator.cost}`, exact: true }).click();
  await expect(panel.locator('[data-bank]')).toHaveText(String(2000 - excavator.cost));
  const row = panel.locator('.ws-row', { hasText: excavator.name });
  await expect(row.locator('.ws-state')).toHaveText('owned');
  await expect(panel.locator('.ws-row', { hasText: 'Deep Charges' }).locator('.ws-state')).toHaveText('needs drill');
  await page.screenshot({ path: `${SHOT}/m6-workshop.png` });

  await page.reload();
  await ready(page);
  expect(await page.evaluate(() => window.__caldera.unlocked)).toEqual(['excavator']);
  expect(await page.evaluate(() => window.__caldera.bank)).toBe(2000 - excavator.cost);
  await page.getByRole('button', { name: 'Workshop', exact: true }).click();
  await expect(panel.locator('.ws-row', { hasText: excavator.name }).locator('.ws-state')).toHaveText('owned');
});

test('reset progress needs two steps and then clears the bank and unlocks', async ({ page }) => {
  await seeded(page, { ...freshProfile(), bank: 900, lifetime: 900, unlocked: ['excavator'] });
  await page.getByRole('button', { name: 'Workshop', exact: true }).click();
  await page.getByRole('button', { name: 'Reset progress', exact: true }).click();
  await page.getByRole('button', { name: 'Keep progress', exact: true }).click();
  expect(await page.evaluate(() => window.__caldera.bank)).toBe(900);
  await page.getByRole('button', { name: 'Reset progress', exact: true }).click();
  await page.getByRole('button', { name: 'Erase progress', exact: true }).click();
  await expect(page.locator('.workshop-panel [data-bank]')).toHaveText('0');
  expect(await page.evaluate(() => window.__caldera.unlocked)).toEqual([]);
});

test('the Charge steppers follow the loadout caps', async ({ page }) => {
  await fresh(page, '/?level=0');
  await page.getByRole('button', { name: 'Charge', exact: true }).click();
  await expect(page.locator('#step-0 .lbl')).toHaveText('RADIUS');
  await expect(page.locator('#step-0 .num')).toHaveText('1');
  await expect(page.getByRole('button', { name: 'Increase radius', exact: true })).toBeDisabled();
  await expect(page.locator('#step-1')).toBeHidden();

  await seeded(page, { ...freshProfile(), unlocked: ['charge-2'] }, '/?level=0');
  await page.getByRole('button', { name: 'Charge', exact: true }).click();
  await expect(page.locator('#step-0 .num')).toHaveText('2');
  await expect(page.getByRole('button', { name: 'Increase radius', exact: true })).toBeDisabled();
});

test('loadout: a fresh profile gets no hire buttons, an excavator profile gets exactly one', async ({ page }) => {
  await fresh(page, '/?level=0');
  await expect(page.getByRole('button', { name: /^Hire /, exact: false })).toHaveCount(0);
  // Nothing to hire: the plant panel is not shown at all, and nothing tells the player to buy where they cannot.
  await expect(page.locator('#plant')).toBeHidden();
  await expect(page.locator('#ui').getByText(/Workshop/)).toHaveCount(0);

  await seeded(page, { ...freshProfile(), bank: 0, unlocked: ['excavator'] }, '/?level=0');
  await expect(page.getByRole('button', { name: /^Hire /, exact: false })).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Hire excavator', exact: true })).toBeVisible();
});

test('a campaign win pays out once, banks it, and unlocks level 2', async ({ page }) => {
  test.setTimeout(240_000);
  await fresh(page, '/?level=0&autoplan=1&speed=4');
  await expect(page.locator('#end')).toBeVisible({ timeout: 220_000 });
  await expect(page.locator('#end-title')).toHaveText('VILLAGE SAVED');
  const earned = Number((await page.locator('#end-earned').textContent())?.match(/Earned (\d+)/)?.[1]);
  expect(earned).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__caldera.bank)).toBe(earned);
  await expect(page.locator('#end-earned')).toHaveText(`Earned ${earned} · bank ${earned}`);
  await expect(page.locator('#end-par')).toContainText(/under par by|over par by|at par/);
  // The counter is shown only on a lost level.
  await expect(page.locator('#end-counter')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Next level', exact: true })).toBeVisible();
  await page.screenshot({ path: `${SHOT}/m6-win.png` });

  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await ready(page);
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Level 2', exact: true })).toBeEnabled();
  await expect(page.locator('table.levels tbody tr').nth(0).locator('td').last()).toHaveText('cleared');
});

test('daily challenge plays the level for the date and is marked DAILY', async ({ page }) => {
  const idx = dailyIndex(DAILY_DATE, LEVEL_COUNT);
  await fresh(page, `/?daily=${DAILY_DATE}`);
  expect(await page.evaluate(() => window.__caldera.isDaily)).toBe(true);
  expect(await page.evaluate(() => window.__caldera.level)).toBe(idx);
  await expect(page.locator('#seed')).toHaveText(String(LEVELS[idx].seed));
  await expect(page.locator('#mode')).toHaveText('DAILY');
});

test('the Daily button plays today in the local calendar', async ({ page }) => {
  await fresh(page);
  await page.getByRole('button', { name: 'Daily challenge', exact: true }).click();
  await page.waitForURL(`**/?daily=${localToday()}`);
  await ready(page);
  expect(await page.evaluate(() => window.__caldera.isDaily)).toBe(true);
});

test('forecast: the toggle marks columns and changes the survey frame', async ({ page }) => {
  await seeded(page, { ...freshProfile(), unlocked: ['forecast'] }, '/?level=0');
  await page.waitForTimeout(500);
  const off = await page.screenshot({ path: `${SHOT}/m6-forecast-off.png` });
  await page.locator('#tog-forecast').click();
  await page.waitForFunction(() => window.__caldera.forecastCount > 0, null, { timeout: 60_000 });
  await expect(page.locator('#tog-forecast')).toHaveAttribute('aria-pressed', 'true');
  await page.waitForTimeout(500);
  const on = await page.screenshot({ path: `${SHOT}/m6-forecast.png` });
  expect(on.equals(off)).toBe(false);
});
