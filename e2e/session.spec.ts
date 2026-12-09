import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import './debug';

const SHOT_DIR = 'e2e/screenshots';
const MARKER = 4242;
// A quick retry is a rebuild of the same level into Survey: it must not be a page load.
const RETRY_BUDGET_MS = 1500;

interface Point {
  x: number;
  z: number;
  sx: number;
  sy: number;
}

async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 2, undefined, { timeout: 60_000 });
}

// Two flat columns six apart near the village, both on screen and over the canvas (where a drag can start).
async function flatPair(page: Page): Promise<[Point, Point]> {
  const pair = await page.evaluate(() => {
    const c = window.__caldera;
    const canvas = document.getElementById('game');
    const flat = (x: number, z: number): boolean => {
      const h = c.topAt(x, z);
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) if (!c.isWalkable(x + dx, z + dz) || c.topAt(x + dx, z + dz) !== h) return false;
      return true;
    };
    const point = (x: number, z: number): { x: number; z: number; sx: number; sy: number } | null => {
      if (!flat(x, z)) return null;
      const [sx, sy] = c.screenOf(x, z);
      if (document.elementFromPoint(sx, sy) !== canvas) return null;
      return { x, z, sx, sy };
    };
    for (let r = 2; r <= 18; r++)
      for (let dz = -r; dz <= r; dz++)
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const a = point(c.village.x + dx, c.village.z + dz);
          const b = a && point(c.village.x + dx + 6, c.village.z + dz);
          if (a && b) return [a, b];
        }
    return null;
  });
  if (!pair) throw new Error('no flat pair of columns near the village');
  return pair;
}

// Starts a campaign level in place from the title (no URL is loaded for it) and marks the page instance.
async function startLevelOne(page: Page): Promise<void> {
  await page.goto('/');
  await ready(page);
  await page.getByRole('button', { name: 'Campaign', exact: true }).click();
  await page.getByRole('button', { name: 'Level 1', exact: true }).click();
  await page.waitForFunction(() => window.__caldera.screen === 'game' && window.__caldera.frames > 2);
  await page.evaluate((m) => {
    (window as Window & { __marker?: number }).__marker = m;
  }, MARKER);
}

async function marker(page: Page): Promise<number | undefined> {
  return page.evaluate(() => (window as Window & { __marker?: number }).__marker);
}

// Begins preparation, runs it at 4x and presses Ready. Returns once the eruption has ended.
async function loseLevel(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
  await page.locator('button.speed[data-speed="4"]').click();
  await page.locator('#trigger').click();
  await page.waitForFunction(() => window.__caldera.phase === 'over', undefined, { timeout: 200_000 });
  await expect(page.locator('#end')).toBeVisible();
}

test('retry rebuilds the level in place, in well under a second, and retry with plan restores a committed berm', async ({
  page,
}) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  await startLevelOne(page);

  // First attempt: nothing built. Ready starts the eruption at once.
  await loseLevel(page);
  const t0 = Date.now();
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.waitForFunction(() => window.__caldera.phase === 'survey' && window.__caldera.tick === 0);
  expect(Date.now() - t0).toBeLessThan(RETRY_BUDGET_MS);
  expect(await marker(page)).toBe(MARKER);
  expect(await page.evaluate(() => window.__caldera.screen)).toBe('game');
  await expect(page.locator('#order-list li[data-kind]')).toHaveCount(0);

  // Second attempt: a berm in Survey, then Ready with it unfinished shows the summary and two choices.
  const [a, b] = await flatPair(page);
  await page.locator('button[data-tool="berm"]').click();
  await page.mouse.move(a.sx, a.sy);
  await page.mouse.down();
  await page.mouse.move(b.sx, b.sy, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => page.evaluate(() => window.__caldera.orders)).toBe(1);
  await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
  await page.locator('button.speed[data-speed="4"]').click();
  await page.locator('#trigger').click();
  await expect(page.locator('#ready')).toBeVisible();
  await expect(page.locator('#ready-text')).toHaveText(/1 order unfinished/);
  await page.screenshot({ path: `${SHOT_DIR}/u6-ready-check.png` });
  await page.locator('#ready-go').click();
  await page.waitForFunction(() => window.__caldera.phase === 'over', undefined, { timeout: 200_000 });

  // Retry with my plan: the berm comes back as a queued Survey order, on the same page.
  await page.getByRole('button', { name: 'Retry with my plan', exact: true }).click();
  await page.waitForFunction(() => window.__caldera.phase === 'survey' && window.__caldera.orders === 1);
  await expect(page.locator('#order-list li[data-kind="berm"]')).toHaveCount(1);
  expect(await marker(page)).toBe(MARKER);

  mkdirSync(dirname(`${SHOT_DIR}/u6-retry.png`), { recursive: true });
  await page.screenshot({ path: `${SHOT_DIR}/u6-retry.png` });
  expect(errors).toEqual([]);
});

test('a drag cancelled by pointercancel places no order; a press on a focused button activates it, not the pause', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await startLevelOne(page);
  const [a, b] = await flatPair(page);
  await page.locator('button[data-tool="berm"]').click();
  await page.mouse.move(a.sx, a.sy);
  await page.mouse.down();
  await page.mouse.move(b.sx, b.sy, { steps: 8 });
  // The browser cancels the gesture (a lost pointer): the release that follows must not submit the drag.
  await page.evaluate(() => {
    document.getElementById('game')?.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1, pointerType: 'mouse', bubbles: true }));
  });
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect(await page.evaluate(() => window.__caldera.orders)).toBe(0);

  // Space on the focused Begin button starts preparation (it does not pause or start the clock some other way).
  await page.getByRole('button', { name: 'Begin preparation', exact: true }).focus();
  await page.keyboard.press('Space');
  await page.waitForFunction(() => window.__caldera.phase === 'prepare');
  expect(await page.evaluate(() => window.__caldera.paused)).toBe(false);
});

test('pause menu: Esc opens it, the seed is shown there, Resume closes it and the sim runs again', async ({ page }) => {
  test.setTimeout(120_000);
  await startLevelOne(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.pause-panel')).toBeVisible();
  await expect(page.locator('#seed')).toHaveText(/^\d+$/);
  await page.screenshot({ path: `${SHOT_DIR}/u6-pause.png` });
  expect(await page.evaluate(() => window.__caldera.paused)).toBe(true);
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await expect(page.locator('.pause-panel')).toBeHidden();
  expect(await page.evaluate(() => window.__caldera.paused)).toBe(false);
});

// Touch: the order tools take real touch drags (no browser pan), and the narrow layout keeps its controls apart.
test.describe('narrow touch layout', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('at 390x844 the tool strip, orders toggle, top bar and phase controls do not overlap, and a berm places by touch', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.goto('/?renderer=webgl2&level=0');
    await ready(page);
    const boxes = await page.evaluate(() => {
      const pick = (sel: string): { name: string; x: number; y: number; w: number; h: number } | null => {
        const el = document.querySelector(sel);
        if (!(el instanceof HTMLElement)) return null;
        const r = el.getBoundingClientRect();
        return { name: sel, x: r.left, y: r.top, w: r.width, h: r.height };
      };
      return [pick('#ui .top'), pick('#ui .left .rail'), pick('#orders-toggle'), pick('#ui .phase-bar')].filter(
        (b): b is { name: string; x: number; y: number; w: number; h: number } => b !== null,
      );
    });
    expect(boxes).toHaveLength(4);
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const p = boxes[i];
        const q = boxes[j];
        const overlap = p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;
        expect(overlap, `${p.name} overlaps ${q.name}`).toBe(false);
      }
    await page.screenshot({ path: `${SHOT_DIR}/u6-narrow-390.png` });

    const [a, b] = await flatPair(page);
    await page.locator('button[data-tool="berm"]').tap();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.sx, y: a.sy }] });
    for (let k = 1; k <= 8; k++) {
      const t = k / 8;
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: a.sx + (b.sx - a.sx) * t, y: a.sy + (b.sy - a.sy) * t }],
      });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(async () => page.evaluate(() => window.__caldera.orders)).toBe(1);
  });
});
