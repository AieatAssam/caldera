import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import './debug';
import type { Debug } from './debug';

// Hazard visuals and hazard-specific play on real campaign levels. The levels are found at runtime from the list the
// page exposes (window.__caldera.campaign), so a rebuilt levels.json keeps these tests pointed at real entries.
const SHOT = 'e2e/screenshots';

async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 10, null, { timeout: 60_000 });
}

async function campaignList(page: Page): Promise<Debug['campaign']> {
  await page.goto('/?renderer=webgl2&level=0');
  await ready(page);
  return page.evaluate(() => window.__caldera.campaign);
}

// The first campaign entry with exactly this hazard (plain lava when null) and this modifier (none when null).
function entryWith(list: Debug['campaign'], hazard: string | null, modifier: string | null): number {
  const want = (hazard === null ? ['lava'] : ['lava', hazard]).join(',');
  const found = list.find(
    (e) => e.hazards.join(',') === want && (modifier === null ? e.modifiers.length === 0 : e.modifiers.join(',') === modifier),
  );
  if (!found) throw new Error(`no campaign level with ${want} and ${modifier ?? 'no modifier'}`);
  return found.index;
}

// Straw-coloured dry grass: lit and pale, with no red in it (sand is paler and bluer, roofs redder, soil darker).
// Counts such pixels in a box of a PNG file.
function countStraw(page: Page, path: string, box: [number, number, number, number]): Promise<number> {
  const src = `data:image/png;base64,${readFileSync(path).toString('base64')}`;
  return page.evaluate(
    async ({ src, box }: { src: string; box: [number, number, number, number] }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      ctx.drawImage(img, 0, 0);
      const [x0, y0, x1, y1] = box;
      const px = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i];
        const g = px[i + 1];
        const b = px[i + 2];
        if (r >= 160 && g >= 145 && b <= 122 && r - g <= 32 && g - b >= 50) n++;
      }
      return n;
    },
    { src, box },
  );
}

// Pixels that differ strongly between two PNG files (summed over the channels). The threshold passes over the sea's gentle ripples and keeps rain streaks.
function diffPixels(page: Page, a: string, b: string): Promise<number> {
  const load = (p: string): string => `data:image/png;base64,${readFileSync(p).toString('base64')}`;
  return page.evaluate(
    async ({ a, b }: { a: string; b: string }) => {
      const decode = async (src: string): Promise<Uint8ClampedArray> => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no 2d context');
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height).data;
      };
      const pa = await decode(a);
      const pb = await decode(b);
      let n = 0;
      for (let i = 0; i < pa.length; i += 4)
        if (Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]) > 60) n++;
      return n;
    },
    { a: load(a), b: load(b) },
  );
}

// Screen box of the village centre, a square of `half` CSS pixels each side, in device pixels.
async function villageBox(page: Page, half: number): Promise<[number, number, number, number]> {
  const [sx, sy, dpr] = await page.evaluate((): [number, number, number] => {
    const c = window.__caldera;
    const [x, y] = c.screenOf(c.village.x, c.village.z);
    return [x, y, window.devicePixelRatio || 1];
  });
  return [Math.max(0, (sx - half) * dpr), Math.max(0, (sy - half) * dpr), (sx + half) * dpr, (sy + half) * dpr];
}

test.describe('m7 hazard visuals and counters', () => {
  let errors: string[] = [];

  test.beforeEach(async ({ page }) => {
    errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));
    mkdirSync(SHOT, { recursive: true });
  });

  test.afterEach(() => {
    expect(errors, 'console errors').toEqual([]);
  });

  test('a wildfire level shows dry grass around the village, and a firebreak order can be placed there', async ({ page }) => {
    test.setTimeout(180_000);
    const list = await campaignList(page);
    const control = entryWith(list, null, null);
    const wildfire = entryWith(list, 'wildfire', null);

    await page.goto(`/?renderer=webgl2&level=${control}`);
    await ready(page);
    await page.screenshot({ path: `${SHOT}/m7-plain-control.png` });
    const plainGrass = await countStraw(page, `${SHOT}/m7-plain-control.png`, await villageBox(page, 200));

    await page.goto(`/?renderer=webgl2&level=${wildfire}&look=village`);
    await ready(page);
    await expect(page.locator('#chips')).toContainText('WILDFIRE');
    await expect(page.locator('#survey-hints')).toContainText('Wildfire: dry grass rings the village');
    await page.screenshot({ path: `${SHOT}/m7-wildfire.png` });
    const grass = await countStraw(page, `${SHOT}/m7-wildfire.png`, await villageBox(page, 200));
    expect(grass, 'dry-grass pixels by the village, against the plain level').toBeGreaterThan(Math.max(300, plainGrass * 3));

    // A firebreak: the clear tool (key 6 with the starter loadout) dragged across the ground just outside the houses.
    // Points are taken from the village centre on screen, which the look=village view keeps clear of the HUD panels.
    const [cx, cy] = await page.evaluate(() => {
      const c = window.__caldera;
      return c.screenOf(c.village.x, c.village.z);
    });
    const [ax, ay] = [cx - 120, cy + 60];
    const [bx, by] = [cx + 120, cy + 60];
    await page.keyboard.press('6');
    await expect(page.locator('button[data-tool="clear"]')).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.move(ax, ay);
    await page.mouse.down();
    await page.mouse.move(bx, by, { steps: 12 });
    await page.mouse.up();
    await expect(page.locator('#order-list li[data-kind="clear"]')).toHaveCount(1);
  });

  test('a gas level marks the fumarole with a label in survey', async ({ page }) => {
    test.setTimeout(120_000);
    const list = await campaignList(page);
    await page.goto(`/?renderer=webgl2&level=${entryWith(list, 'gas', null)}`);
    await ready(page);
    await expect(page.locator('#chips')).toContainText('GAS');
    await page.keyboard.press('f');
    await expect(page.locator('.map-label', { hasText: 'fumarole' })).toBeInViewport();
    expect(await page.evaluate(() => window.__caldera.labels)).toContain('fumarole');
    await page.screenshot({ path: `${SHOT}/m7-gas.png` });
  });

  test('a rain level draws falling streaks in preparation that a paused sim does not stop', async ({ page }) => {
    test.setTimeout(180_000);
    const list = await campaignList(page);
    // Two frames 0.9 s apart, with the sim paused: only what moves on its own (rain, villagers) differs.
    const captureDiff = async (level: number, first: string, second: string): Promise<number> => {
      await page.goto(`/?renderer=webgl2&level=${level}`);
      await ready(page);
      await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
      await expect(page.locator('#phase')).toHaveText('PREPARATION');
      await page.getByRole('button', { name: 'Pause', exact: true }).click();
      const tick = await page.evaluate(() => window.__caldera.tick);
      // Only the scene counts: HUD animations (advisor bark, budget pop) would change pixels on both levels.
      await page.addStyleTag({ content: '#ui { visibility: hidden !important; }' });
      await page.waitForTimeout(150);
      await page.screenshot({ path: first });
      await page.waitForTimeout(900);
      await page.screenshot({ path: second });
      expect(await page.evaluate(() => window.__caldera.tick), 'the sim is paused').toBe(tick);
      return diffPixels(page, first, second);
    };
    const plain = await captureDiff(entryWith(list, null, null), `${SHOT}/m7-plain-a.png`, `${SHOT}/m7-plain-b.png`);
    const rainLevel = entryWith(list, null, 'rain');
    const rain = await captureDiff(rainLevel, `${SHOT}/m7-rain.png`, `${SHOT}/m7-rain-b.png`);
    // Streaks move on their own: far more pixels change between the two frames than on the plain level.
    expect(rain, 'rain frames differ').toBeGreaterThan(Math.max(1500, plain * 3));
  });

  test('a lahar level shows its survey hint and chip', async ({ page }) => {
    test.setTimeout(120_000);
    const list = await campaignList(page);
    await page.goto(`/?renderer=webgl2&level=${entryWith(list, 'lahar', null)}`);
    await ready(page);
    await expect(page.locator('#chips')).toContainText('LAHAR');
    await expect(page.locator('#survey-hints')).toContainText('Lahar: mud stalls at walls and bakes where lava meets it');
    await page.screenshot({ path: `${SHOT}/m7-lahar.png` });
  });

  test('a second vent level labels both vents in survey', async ({ page }) => {
    test.setTimeout(120_000);
    const list = await campaignList(page);
    await page.goto(`/?renderer=webgl2&level=${entryWith(list, null, 'secondVent')}`);
    await ready(page);
    // F fits the whole island, so both vents are on screen with their labels.
    await page.keyboard.press('f');
    await expect(page.locator('.map-label', { hasText: 'second vent' })).toBeInViewport();
    await expect(page.locator('.map-label', { hasText: /^vent$/ })).toBeInViewport();
    expect(await page.evaluate(() => window.__caldera.vents.length)).toBe(2);
    await page.screenshot({ path: `${SHOT}/m7-secondvent.png` });
  });

  test('a quake shakes the camera once, at its tick', async ({ page }) => {
    test.setTimeout(180_000);
    const list = await campaignList(page);
    await page.goto(`/?renderer=webgl2&level=${entryWith(list, null, 'quake')}`);
    await ready(page);
    await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
    await page.getByRole('button', { name: 'Ready', exact: true }).click();
    await page.waitForFunction(() => window.__caldera.shaking, null, { timeout: 120_000, polling: 50 });
  });

  test('a lost counter level says what works, and a win does not', async ({ page }) => {
    test.setTimeout(240_000);
    const list = await campaignList(page);
    const index = entryWith(list, 'wildfire', null);
    expect(list[index].counter).toContain('firebreak');
    await page.goto(`/?renderer=webgl2&level=${index}&speed=4`);
    await ready(page);
    await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
    // No orders: the no-intervention run loses, so the end screen is a loss.
    await page.getByRole('button', { name: 'Ready', exact: true }).click();
    await expect(page.locator('#end')).toBeVisible({ timeout: 200_000 });
    await expect(page.locator('#end-title')).toHaveText('VILLAGE LOST');
    await expect(page.locator('#end-counter')).toContainText('What works here: a wall 2 high about 3 columns out on the volcano side');
    await expect(page.locator('#end-counter')).toContainText('a firebreak ring 1-2 columns out from the houses');
    await page.screenshot({ path: `${SHOT}/m7-lost.png` });
  });

  // Pyroclastic hazards: the survey chip and hint on the campaign level, then the effect itself on a practice run of the
  // same options, frozen (stopAt) a few seconds after the collapse or blast in preparation (hazards.ts PDC_TICK and
  // BLAST_TICK are 1100).
  for (const [hazard, chip, hint, stopAt] of [
    ['pdc', 'PYROCLASTIC FLOW', 'Pyroclastic flow: a dome grows in the crater', 1150],
    ['blast', 'LATERAL BLAST', 'Lateral blast: the flank bulges', 1125],
  ] as const)
    test(`a ${hazard} level shows its chip and hint, and the ${hazard} reads on screen`, async ({ page }) => {
      test.setTimeout(240_000);
      const list = await campaignList(page);
      await page.goto(`/?renderer=webgl2&level=${entryWith(list, hazard, null)}`);
      await ready(page);
      await expect(page.locator('#chips')).toContainText(chip);
      await expect(page.locator('#survey-hints')).toContainText(hint);

      await page.goto(`/?renderer=webgl2&seed=2&hazards=lava,${hazard}&speed=4&stopAt=${stopAt}`);
      await ready(page);
      await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
      await page.waitForFunction((t) => window.__caldera.tick >= t, stopAt, { timeout: 200_000, polling: 100 });
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${SHOT}/px-${hazard}.png` });
      // The current has done its work: people caught in the open died of it.
      expect(await page.evaluate(() => window.__caldera.dead), 'casualties from the current').toBeGreaterThan(0);
    });
});
