import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

const SHOT_DIR = 'e2e/screenshots';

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

  const flow = page.getByRole('button', { name: 'Flow', exact: true });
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
  await page.getByRole('button', { name: 'Increase parameter', exact: true }).click();
  await expect(page.locator('#param-val')).toHaveText('2');
  await page.mouse.move(berm[0].sx, berm[0].sy);
  await page.mouse.down();
  await page.mouse.move(berm[1].sx, berm[1].sy, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await read(page)).orders).toBe(1);
  await expect(page.locator('#order-list li[data-kind="berm"]')).toHaveCount(1);

  // Trench elsewhere.
  await page.keyboard.press('2');
  await page.mouse.move(trench[0].sx, trench[0].sy);
  await page.mouse.down();
  await page.mouse.move(trench[1].sx, trench[1].sy, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await read(page)).orders).toBe(2);
  await expect(page.locator('#order-list li[data-kind="trench"]')).toHaveCount(1);
  await expect(page.locator('.hint')).toBeHidden();

  // Preparation at 4x until the first order completes, or the sim passes tick 1500.
  await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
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
  await page.getByRole('button', { name: 'Trigger eruption now', exact: true }).click();
  await expect.poll(async () => (await read(page)).phase).toBe('eruption');
  await expect(page.getByRole('button', { name: 'Trench', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Charge', exact: true })).toBeEnabled();
  await expect(page.locator('.rail .note')).toHaveText('Emergency orders only');

  // Evacuate needs two presses; the second must come within 3 s of the first.
  const evacuate = page.locator('button[data-tool="evacuate"]');
  await evacuate.click();
  await expect(evacuate.locator('.label')).toHaveText('Confirm evacuate');
  await evacuate.click();
  await expect.poll(async () => (await read(page)).evacuated, { timeout: 20_000, intervals: [500] }).toBeGreaterThan(0);
  await page.screenshot({ path: `${SHOT_DIR}/m3-eruption.png` });

  expect(errors).toEqual([]);
});
