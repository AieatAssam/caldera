import { test, expect, type Page } from '@playwright/test';

// The fields of window.__caldera these specs read; debug.ts types only part of it and is shared.
interface Probe {
  frames: number;
  renderer: string;
  orders: number;
  ordersDone: number;
  village: { x: number; z: number };
  screenOf(x: number, z: number): [number, number];
}
type Win = { __caldera: Probe };

// REVIEW 1.1: a villager that carries a surface charge (dynamite token 255) froze the frame loop. This watches one fetch,
// carry, place and detonate a charge near the village, and checks the frames kept coming and nothing threw.
async function read(page: Page): Promise<{ frames: number; orders: number; ordersDone: number }> {
  return page.evaluate(() => {
    const c = (window as unknown as Win).__caldera;
    return { frames: c.frames, orders: c.orders, ordersDone: c.ordersDone };
  });
}

test('a villager carrying a surface charge does not freeze the game', async ({ page }) => {
  test.setTimeout(180_000); // the fetch-carry-place-fuse cycle can outlast the 30 s default
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico')) errors.push(msg.text());
  });

  await page.goto('/?seed=1&speed=4');
  await page.waitForFunction(() => (window as unknown as Win).__caldera !== undefined && (window as unknown as Win).__caldera.frames > 10, undefined, { timeout: 30_000 });

  // In preparation, so no lava can cover the spot or the carrier before the fuse runs: a surface charge beside the village.
  await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
  const at = await page.evaluate(() => {
    const c = (window as unknown as Win).__caldera;
    return c.screenOf(c.village.x + 6, c.village.z);
  });
  await page.locator('button[data-tool="charge"]').click();
  await page.mouse.click(at[0], at[1]);
  await expect.poll(async () => (await read(page)).orders, { timeout: 10_000 }).toBe(1);

  // Track frames until the charge has gone off. The frame counter must keep moving: a frozen loop stops it.
  const samples: number[] = [];
  const deadline = Date.now() + 150_000;
  let blasted = false;
  while (Date.now() < deadline) {
    // 2 s: CI's software GPU can spend over 500 ms on one eruption frame; a frozen loop never advances at all.
    await page.waitForTimeout(2000);
    const r = await read(page);
    samples.push(r.frames);
    if (r.ordersDone >= 1) {
      blasted = true;
      break;
    }
  }
  expect(blasted, 'the surface charge detonated').toBe(true);
  for (let k = 1; k < samples.length; k++) expect(samples[k], `frames advanced at sample ${k}`).toBeGreaterThan(samples[k - 1]);
  expect(errors).toEqual([]);
});
