// Phone play at 375x812 with touch: the tutorial is completed to the eruption with taps and drags only, and the phone
// layout keeps its panels apart and the middle of the map clear.
import { test, expect, type CDPSession, type Page } from '@playwright/test';
import { flatPair } from './debug';

const SHOT_DIR = 'e2e/screenshots';
const PHONE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 800 };

interface Box {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 10, undefined, { timeout: 60_000 });
}

// Layout boxes of the visible elements among `selectors`; hidden ones (no box) are left out.
function boxes(page: Page, selectors: readonly string[]): Promise<Box[]> {
  return page.evaluate((sels) => {
    const out: { name: string; x: number; y: number; w: number; h: number }[] = [];
    for (const sel of sels) {
      const el = document.querySelector(sel);
      if (!(el instanceof HTMLElement)) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) out.push({ name: sel, x: r.left, y: r.top, w: r.width, h: r.height });
    }
    return out;
  }, selectors);
}

const overlaps = (p: Box, q: Box): boolean => p.x < q.x + q.w && q.x < p.x + p.w && p.y < q.y + q.h && q.y < p.y + p.h;

// Pairs that are one control inside its own bar, not two panels.
const NESTED = new Set(['#ui .phase-bar|#begin', '#ui .phase-bar|#trigger']);

function expectApart(list: readonly Box[]): void {
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length; j++) {
      if (NESTED.has(`${list[i].name}|${list[j].name}`)) continue;
      expect(overlaps(list[i], list[j]), `${list[i].name} overlaps ${list[j].name}`).toBe(false);
    }
}

// No panel reaches into the middle half of the screen (both axes), where the map is played.
function expectCentreClear(list: readonly Box[], view: { width: number; height: number }): void {
  const centre: Box = { name: 'centre', x: view.width / 4, y: view.height / 4, w: view.width / 2, h: view.height / 2 };
  for (const b of list) expect(overlaps(b, centre), `${b.name} covers the map centre`).toBe(false);
}

// A one-finger touch drag through the given points, as real touch events (pointerType 'touch').
async function touchDrag(cdp: CDPSession, points: readonly [number, number][]): Promise<void> {
  const [x0, y0] = points[0];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: y0 }] });
  for (const [x, y] of points.slice(1)) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}

function line(a: [number, number], b: [number, number], steps: number): [number, number][] {
  return Array.from({ length: steps + 1 }, (_, k): [number, number] => [a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps]);
}

const PANELS = ['#ui .top', '#ui .left .rail', '#ui .phase-bar', '#ui .chips', '#ui .coach', '#ui .orders', '#ui .advisor'] as const;

test.describe('phone, touch', () => {
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test('the tutorial plays to the eruption with taps and drags only, and no panel covers the map or the control asked for', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto('/?renderer=webgl2');
    await ready(page);
    const title = await boxes(page, ['#screen .title-panel']);
    expect(title).toHaveLength(1);
    expect(title[0].x).toBeGreaterThanOrEqual(0);
    expect(title[0].x + title[0].w).toBeLessThanOrEqual(PHONE.width);
    await page.screenshot({ path: `${SHOT_DIR}/ux-title-375.png` });

    await page.getByRole('button', { name: 'Tutorial', exact: true }).tap();
    await page.waitForFunction(() => window.__caldera.screen === 'game' && window.__caldera.frames > 10, undefined, { timeout: 60_000 });
    await expect(page.locator('.coach-count')).toHaveText('STEP 1 OF 6');
    // Only the tool this step teaches is offered.
    await expect(page.locator('button[data-tool="berm"]')).toBeHidden();
    const step1 = await boxes(page, [...PANELS, '#begin']);
    expectApart(step1);
    expectCentreClear(step1.filter((b) => b.name !== '#begin'), PHONE);
    await page.screenshot({ path: `${SHOT_DIR}/ux-tutorial-1-375.png` });

    // Step 1 is done by looking around: a one-finger drag pans the camera.
    const cdp = await page.context().newCDPSession(page);
    await touchDrag(cdp, line([190, 450], [250, 380], 10));
    await expect(page.locator('.coach-count')).toHaveText('STEP 2 OF 6');
    await expect(page.locator('#begin')).toHaveClass(/coach-focus/);
    const step2 = await boxes(page, [...PANELS, '#begin']);
    expectApart(step2);
    expectCentreClear(step2.filter((b) => b.name !== '#begin'), PHONE);
    await page.screenshot({ path: `${SHOT_DIR}/ux-tutorial-2-375.png` });

    // The sheet opens from its chip with the briefing in it, and closes again.
    await page.locator('#orders-toggle').tap();
    await expect(page.locator('#sheet')).toBeVisible();
    await expect(page.locator('#survey-hints li').first()).toBeVisible();
    expectApart(await boxes(page, [...PANELS, '#begin']));
    await page.screenshot({ path: `${SHOT_DIR}/ux-sheet-375.png` });
    await page.locator('#orders-toggle').tap();
    await expect(page.locator('#sheet')).toBeHidden();

    await page.locator('#begin').tap();
    await expect(page.locator('.coach-count')).toHaveText('STEP 3 OF 6');
    await page.locator('button[data-tool="berm"]').tap();
    await page.locator('#step-0 .inc').tap();
    await expect(page.locator('#step-0 .num')).toHaveText('2');
    const [a, b] = await flatPair(page);
    await touchDrag(cdp, line([a.sx, a.sy], [b.sx, b.sy], 8));
    await expect.poll(() => page.evaluate(() => window.__caldera.orders)).toBe(1);
    await expect(page.locator('#undo')).toBeVisible();
    await expect(page.locator('.coach-count')).toHaveText('STEP 4 OF 6');
    await page.locator('button.speed[data-speed="4"]').tap();
    // On a slow runner the preparation clock can run out before the berm is done: the eruption then starts by itself.
    await expect(page.locator('.coach-count')).toHaveText(/STEP [56] OF 6/, { timeout: 180_000 });
    if ((await page.locator('.coach-count').textContent()) === 'STEP 5 OF 6') {
      await expect(page.locator('#trigger')).toHaveClass(/coach-focus/);
      expectApart(await boxes(page, ['#ui .coach', '#trigger']));
      await page.locator('#trigger').tap();
      if (await page.locator('#ready').isVisible()) await page.locator('#ready-go').tap();
    }
    await page.waitForFunction(() => window.__caldera.phase === 'eruption', undefined, { timeout: 30_000 });
    await expect(page.locator('.coach-count')).toHaveText('STEP 6 OF 6');
    expectApart(await boxes(page, [...PANELS]));
    await page.screenshot({ path: `${SHOT_DIR}/ux-eruption-375.png` });
  });

  test('a pyroclastic level offers the Shelter tool in the dock, and two fingers move the camera without drawing', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/?renderer=webgl2&level=21');
    await ready(page);
    const shelter = page.locator('button[data-tool="shelter"]');
    await expect(shelter).toBeVisible();
    await shelter.tap();
    await expect(shelter).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#rail-note')).toContainText('high ground away from the gully');
    const panels = await boxes(page, [...PANELS]);
    expectApart(panels);
    expectCentreClear(panels, PHONE);
    await page.screenshot({ path: `${SHOT_DIR}/ux-survey-375.png` });

    // Two fingers spreading apart: a pinch zoom, not a shelter order.
    const zoom = await page.evaluate(() => window.__caldera.zoom);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 170, y: 400, id: 0 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 170, y: 400, id: 0 }, { x: 210, y: 420, id: 1 }] });
    for (let k = 1; k <= 8; k++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: 170 - 8 * k, y: 400 - 8 * k, id: 0 }, { x: 210 + 8 * k, y: 420 + 8 * k, id: 1 }],
      });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => page.evaluate(() => window.__caldera.zoom)).not.toBe(zoom);
    expect(await page.evaluate(() => window.__caldera.orders)).toBe(0);

    // Turning the view: the Rotate chip, and two fingers twisting a quarter circle around their midpoint.
    const q0 = await page.evaluate(() => window.__caldera.quarter);
    await page.locator('[data-rotate]').tap();
    await expect.poll(() => page.evaluate(() => window.__caldera.quarter)).toBe((q0 + 1) % 4);
    const twistAt = (deg: number): { x: number; y: number; id: number }[] => {
      const r = (deg * Math.PI) / 180;
      return [
        { x: 190 - 60 * Math.cos(r), y: 400 - 60 * Math.sin(r), id: 0 },
        { x: 190 + 60 * Math.cos(r), y: 400 + 60 * Math.sin(r), id: 1 },
      ];
    };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [twistAt(0)[0]] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: twistAt(0) });
    for (let deg = 5; deg <= 40; deg += 5) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: twistAt(deg) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => page.evaluate(() => window.__caldera.quarter)).toBe(q0);
    expect(await page.evaluate(() => window.__caldera.orders)).toBe(0);

    // One finger with Shelter active digs a shelter, its square clamped to the allowed size.
    const [a, b] = await flatPair(page);
    await touchDrag(cdp, line([a.sx, a.sy], [b.sx, b.sy], 8));
    await expect.poll(() => page.evaluate(() => window.__caldera.orders)).toBe(1);
    await expect(page.locator('#order-list li[data-kind="shelter"]')).toHaveCount(1);
  });

  test('the debrief fits the phone', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto('/?renderer=webgl2&level=0&autoplan=1&speed=4');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.phase === 'over', undefined, { timeout: 220_000 });
    await expect(page.locator('#end')).toBeVisible();
    const end = await boxes(page, ['#ui .end']);
    expect(end[0].x).toBeGreaterThanOrEqual(0);
    expect(end[0].x + end[0].w).toBeLessThanOrEqual(PHONE.width);
    await page.screenshot({ path: `${SHOT_DIR}/ux-debrief-375.png` });
  });
});

test.describe('desktop', () => {
  test.use({ viewport: DESKTOP });

  test('the same screens at 1280x800 keep their panels apart', async ({ page }) => {
    test.setTimeout(720_000);
    await page.goto('/?renderer=webgl2');
    await ready(page);
    await page.screenshot({ path: `${SHOT_DIR}/ux-title-1280.png` });

    await page.goto('/?renderer=webgl2&tutorial=1');
    await ready(page);
    expectApart(await boxes(page, [...PANELS, '#begin']));
    await page.screenshot({ path: `${SHOT_DIR}/ux-tutorial-1-1280.png` });
    await page.mouse.move(640, 500);
    await page.mouse.down();
    await page.mouse.move(700, 450, { steps: 6 });
    await page.mouse.up();
    await expect(page.locator('.coach-count')).toHaveText('STEP 2 OF 6');
    expectApart(await boxes(page, [...PANELS, '#begin']));
    await page.screenshot({ path: `${SHOT_DIR}/ux-tutorial-2-1280.png` });

    await page.goto('/?renderer=webgl2&level=21');
    await ready(page);
    expectApart(await boxes(page, [...PANELS]));
    await page.screenshot({ path: `${SHOT_DIR}/ux-survey-1280.png` });
    await page.locator('#orders-toggle').click();
    await expect(page.locator('#sheet')).toBeHidden();
    await page.locator('#orders-toggle').click();
    await expect(page.locator('#sheet')).toBeVisible();
    await page.screenshot({ path: `${SHOT_DIR}/ux-sheet-1280.png` });

    await page.goto('/?renderer=webgl2&level=0&autoplan=1&speed=4');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.phase === 'eruption', undefined, { timeout: 300_000 });
    await page.waitForTimeout(1500);
    expectApart(await boxes(page, [...PANELS]));
    await page.screenshot({ path: `${SHOT_DIR}/ux-eruption-1280.png` });
    await page.waitForFunction(() => window.__caldera.phase === 'over', undefined, { timeout: 300_000 });
    await expect(page.locator('#end')).toBeVisible();
    await page.screenshot({ path: `${SHOT_DIR}/ux-debrief-1280.png` });
  });
});
