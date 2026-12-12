import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import './debug';
import { generateLevel } from '../src/game/procgen';
import { Game } from '../src/game/game';

const SHOT_DIR = 'e2e/screenshots';
// Floor for the share of rock-grey pixels in the end frame, panel showing. Measured at 0.055 on seed 1 at 1280x720;
// the floor sits at about half of that.
const ROCK_FRACTION_MIN = 0.025;

interface Column {
  x: number;
  z: number;
  sx: number;
  sy: number;
}

interface Debug {
  tick: number;
  frames: number;
  phase: string;
  alive: number;
  evacuated: number;
  orders: number;
  ordersDone: number;
  speed: number;
  budget: number;
  spent: number;
  machines: number;
}

const read = (page: Page): Promise<Debug> =>
  page.evaluate(() => {
    const c = window.__caldera;
    return {
      tick: c.tick,
      frames: c.frames,
      phase: c.phase,
      alive: c.alive,
      evacuated: c.evacuated,
      orders: c.orders,
      ordersDone: c.ordersDone,
      speed: c.speed,
      budget: c.budget,
      spent: c.spent,
      machines: c.machines,
    };
  });

// Two pairs of flat, walkable columns near the village, each pair six columns apart along one axis.
// Every endpoint must have a flat 3x3 patch and be the element a click lands on, so the pick is unambiguous.
async function findPairs(page: Page): Promise<[Column, Column][]> {
  return page.evaluate(() => {
    const c = window.__caldera;
    const canvas = document.getElementById('game');
    const flat = (x: number, z: number): boolean => {
      const h = c.topAt(x, z);
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          if (!c.isWalkable(x + dx, z + dz) || c.topAt(x + dx, z + dz) !== h) return false;
        }
      return true;
    };
    const column = (x: number, z: number): Column | null => {
      if (!flat(x, z)) return null;
      const [sx, sy] = c.screenOf(x, z);
      if (document.elementFromPoint(sx, sy) !== canvas) return null;
      return { x, z, sx, sy };
    };
    const pairs: [Column, Column][] = [];
    const used = new Set<string>();
    for (let r = 2; r <= 18 && pairs.length < 2; r++)
      for (let dz = -r; dz <= r && pairs.length < 2; dz++)
        for (let dx = -r; dx <= r && pairs.length < 2; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          const x = c.village.x + dx;
          const z = c.village.z + dz;
          const key = `${x},${z}`;
          if (used.has(key)) continue;
          const a = column(x, z);
          const b = a && column(x + 6, z);
          if (a && b) {
            pairs.push([a, b]);
            for (let k = -6; k <= 12; k++) used.add(`${x + k},${z}`);
          }
        }
    return pairs;
  });
}

// Counts pixels in the neutral rock-grey band (the volcano and its ash), which the HUD panels and water do not hit.
const rockPixels = (page: Page, path: string): Promise<number> =>
  page.evaluate(
    async (src: string) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, img.width, img.height).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i];
        const g = px[i + 1];
        const b = px[i + 2];
        if (r >= 90 && r <= 170 && g >= 90 && g <= 180 && b >= 100 && b <= 190 && Math.max(r, g, b) - Math.min(r, g, b) <= 30) n++;
      }
      return n;
    },
    `data:image/png;base64,${readFileSync(path).toString('base64')}`,
  );

test('browser sim matches headless sim', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('/?renderer=webgl2&seed=1&phase=eruption&stopAt=600');
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.tick >= 600, undefined, {
    timeout: 200_000,
  });
  const browser = await page.evaluate(() => ({ tick: window.__caldera.tick, hash: window.__caldera.hash }));
  const game = new Game(generateLevel(1));
  game.startPrepare();
  game.startEruption();
  for (let i = 0; i < 600; i++) game.step();
  expect(browser.tick).toBe(600);
  expect(browser.hash).toBe(game.hash());
});

test('plays a level from survey to eruption', async ({ page }) => {
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?renderer=webgl2&seed=1');
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 10, undefined, {
    timeout: 60_000,
  });
  expect((await read(page)).phase).toBe('survey');
  await expect(page.locator('.hint')).toBeVisible();
  const still = await read(page);
  await page.waitForTimeout(1000);
  expect((await read(page)).tick).toBe(still.tick);

  const flow = page.getByRole('button', { name: 'Downhill route', exact: true });
  await flow.click();
  await expect(flow).toHaveAttribute('aria-pressed', 'true');
  mkdirSync(dirname(`${SHOT_DIR}/m3-survey.png`), { recursive: true });
  await page.screenshot({ path: `${SHOT_DIR}/m3-survey.png` });

  const [berm, trench] = await findPairs(page);
  expect(berm, 'two flat columns near the village').toBeDefined();
  expect(trench, 'a second pair of flat columns').toBeDefined();

  // Berm, height 2 (one step up from the default 1).
  await page.locator('button[data-tool="berm"]').focus();
  await page.keyboard.press('3');
  await expect(page.locator('button[data-tool="berm"]')).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Increase height', exact: true }).click();
  await expect(page.locator('#step-0 .num')).toHaveText('2');
  await page.mouse.move(berm[0].sx, berm[0].sy);
  await page.mouse.down();
  await page.mouse.move(berm[1].sx, berm[1].sy, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await read(page)).orders).toBe(1);
  await expect(page.locator('#order-list li[data-kind="berm"]')).toHaveCount(1);
  await expect(page.locator('#order-list li[data-kind="berm"] .param')).toHaveText('height 2');

  // Trench elsewhere.
  await page.keyboard.press('2');
  await page.mouse.move(trench[0].sx, trench[0].sy);
  await page.mouse.down();
  await page.mouse.move(trench[1].sx, trench[1].sy, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await read(page)).orders).toBe(2);
  await expect(page.locator('#order-list li[data-kind="trench"]')).toHaveCount(1);
  await expect(page.locator('.hint')).toBeHidden();

  // Preparation. The excavator is hired while paused, so the spend is exactly its hire price.
  await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const hire = page.getByRole('button', { name: 'Hire excavator', exact: true });
  const price = Number(await hire.getAttribute('data-price'));
  const spentBefore = (await read(page)).spent;
  await hire.click();
  await expect.poll(async () => (await read(page)).machines).toBe(1);
  expect((await read(page)).spent).toBe(spentBefore + price);
  // The machine stands in view at spawn, not under a HUD panel.
  const machineSpots = await page.evaluate(() =>
    window.__caldera.machineCells().map((c) => window.__caldera.screenOf(c.x, c.z)),
  );
  const panels = await page.evaluate(() =>
    [...document.querySelectorAll('#ui .top, #ui .left, #ui .orders, #ui .phase-bar, #ui .hint')]
      .map((e) => e.getBoundingClientRect())
      .filter((r) => r.width > 0 && r.height > 0)
      .map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })),
  );
  expect(machineSpots).toHaveLength(1);
  for (const [sx, sy] of machineSpots) {
    expect(sx).toBeGreaterThan(0);
    expect(sx).toBeLessThan(1280);
    expect(sy).toBeGreaterThan(0);
    expect(sy).toBeLessThan(720);
    for (const r of panels) expect(sx > r.left && sx < r.right && sy > r.top && sy < r.bottom).toBe(false);
  }
  // Seed 1 is generated with budget 0 (unlimited), so the readout is exactly UNLIMITED.
  expect(await page.evaluate(() => window.__caldera.budget)).toBe(0);
  await expect(page.locator('#budget')).toHaveText('UNLIMITED');
  await page.getByRole('button', { name: 'Resume', exact: true }).click();

  // Preparation at 4x until the first order completes, or the sim passes tick 1500.
  await page.getByRole('button', { name: '4x', exact: true }).click();
  await expect
    .poll(
      async () => {
        const d = await read(page);
        return d.ordersDone >= 1 || d.tick > 1500;
      },
      { timeout: 480_000, intervals: [2000] },
    )
    .toBe(true);
  const d = await read(page);
  expect(d.phase).toBe('prepare');
  expect(d.speed).toBe(4);
  const progress = await page.locator('#order-list progress').evaluateAll((els) =>
    els.map((e) => (e as HTMLProgressElement).value),
  );
  expect(Math.max(...progress)).toBeGreaterThan(0);
  await page.screenshot({ path: `${SHOT_DIR}/m3-prepare.png` });

  // Eruption, triggered now.
  // With an order still open, Ready first shows the readiness summary; Start anyway triggers it.
  await page.getByRole('button', { name: 'Ready', exact: true }).click();
  if ((await read(page)).phase !== 'eruption') {
    await expect(page.locator('#ready-text')).toContainText('unfinished');
    await page.getByRole('button', { name: 'Start anyway', exact: true }).click();
  }
  await expect.poll(async () => (await read(page)).phase).toBe('eruption');
  await expect(page.getByRole('button', { name: 'Trench', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Charge', exact: true })).toBeEnabled();
  await expect(page.locator('.rail .note')).toHaveText('Emergency orders only');
  await page.screenshot({ path: `${SHOT_DIR}/m3-eruption.png` });

  // Evacuate needs two presses; the second must come within 3 s of the first.
  const evacuate = page.locator('button[data-tool="evacuate"]');
  await evacuate.click();
  await expect(evacuate.locator('.label')).toHaveText('Confirm evacuate');
  await evacuate.click();
  await expect.poll(async () => (await read(page)).evacuated, { timeout: 20_000, intervals: [500] }).toBeGreaterThan(0);

  expect(errors).toEqual([]);
});

test('a full eruption reaches the end screen', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?renderer=webgl2&seed=1&phase=eruption');
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 10, undefined, {
    timeout: 60_000,
  });
  // The game opens on a close view; F fits the whole island, where the volcano is in frame.
  await page.keyboard.press('KeyF');
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.phase === 'over', undefined, {
    timeout: 170_000,
  });

  const saved = await page.evaluate(() => window.__caldera.saved);
  const score = await page.evaluate(() => window.__caldera.score);
  await expect(page.locator('.end')).toBeVisible();
  await expect(page.locator('#end-title')).toHaveText(saved ? 'VILLAGE SAVED' : 'VILLAGE LOST');
  await expect(page.locator('.end table tr')).toHaveCount(5);
  await expect(page.locator('#sc-total')).toHaveText(String(score));
  await expect(page.getByRole('button', { name: 'Retry seed', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next seed', exact: true })).toBeVisible();

  mkdirSync(dirname(`${SHOT_DIR}/m3-end.png`), { recursive: true });
  await page.screenshot({ path: `${SHOT_DIR}/m3-end.png` });
  // The end panel is docked right, so the island is counted in the frame with the panel showing.
  const rock = await rockPixels(page, `${SHOT_DIR}/m3-end.png`);
  expect(rock / (1280 * 720)).toBeGreaterThanOrEqual(ROCK_FRACTION_MIN);
  expect(errors).toEqual([]);
});

test('camera fit keeps the vent and the island extremes clear of the HUD panels', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  for (const { width, height, shot } of [
    { width: 1280, height: 720, shot: 'm3-fit-720.png' },
    { width: 1920, height: 1080, shot: 'm3-fit-1080.png' },
  ]) {
    // The fit runs on load, so the viewport is set before navigating.
    await page.setViewportSize({ width, height });
    await page.goto('/?renderer=webgl2&seed=1');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 10, undefined, {
      timeout: 60_000,
    });
    // The game opens on a close view; this test checks the whole-island fit, which F sets.
    await page.keyboard.press('KeyF');
    mkdirSync(dirname(`${SHOT_DIR}/${shot}`), { recursive: true });
    await page.screenshot({ path: `${SHOT_DIR}/${shot}` });

    const probes = await page.evaluate(() => {
      const c = window.__caldera;
      return [...c.vents, ...c.landExtremes()].map((p) => {
        const [sx, sy] = c.screenOf(p.x, p.z);
        return { x: p.x, z: p.z, sx, sy };
      });
    });
    const panels = await page.evaluate(() =>
      [...document.querySelectorAll('#ui .top, #ui .left, #ui .orders, #ui .phase-bar, #ui .hint')]
        .map((e) => e.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0)
        .map((r) => ({ left: r.left, top: r.top, right: r.right, bottom: r.bottom })),
    );
    expect(probes.length).toBeGreaterThanOrEqual(5);
    for (const p of probes) {
      expect(p.sx, `column ${p.x},${p.z} inside the viewport`).toBeGreaterThan(0);
      expect(p.sx, `column ${p.x},${p.z} inside the viewport`).toBeLessThan(width);
      expect(p.sy, `column ${p.x},${p.z} inside the viewport`).toBeGreaterThan(0);
      expect(p.sy, `column ${p.x},${p.z} inside the viewport`).toBeLessThan(height);
      for (const r of panels) {
        const under = p.sx > r.left && p.sx < r.right && p.sy > r.top && p.sy < r.bottom;
        expect(under, `column ${p.x},${p.z} clear of panel at ${JSON.stringify(r)}`).toBe(false);
      }
    }
  }

  expect(errors).toEqual([]);
});

test('staged evacuation keeps half the crew working until a final call', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('/?level=0&speed=4');
  const evacuate = page.locator('button[data-tool="evacuate"]');
  await evacuate.click();
  const { alive } = await read(page);
  const wave = Math.ceil(alive / 2);
  await expect(page.locator('#send-wave')).toHaveText(`Send ${wave} · Keep ${alive - wave}`);
  await page.locator('#send-wave').click();
  await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
  const safe = () => read(page).then(state => state.evacuated);
  await expect.poll(safe, { timeout: 30_000 }).toBe(wave);
  await evacuate.click();
  await page.locator('#send-all').click();
  await expect.poll(safe, { timeout: 30_000 }).toBe(alive);
});
