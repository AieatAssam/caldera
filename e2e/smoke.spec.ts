import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

const SHOT = 'e2e/screenshots/m2-webgl2.png';

interface Debug {
  tick: number;
  frames: number;
  hash: string;
  renderer: string;
}

const readDebug = (page: Page): Promise<Debug> =>
  page.evaluate(() => {
    const c = (window as unknown as { __caldera: Debug }).__caldera;
    return { tick: c.tick, frames: c.frames, hash: c.hash, renderer: c.renderer };
  });

test('island renders with WebGL2 and is not blank', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?renderer=webgl2&seed=1');
  await page.waitForFunction(
    () => {
      const c = (window as unknown as { __caldera?: Debug }).__caldera;
      return c !== undefined && c.frames > 30 && c.tick > 60;
    },
    undefined,
    { timeout: 60_000 },
  );

  const first = await readDebug(page);
  expect(first.renderer).toBe('webgl2');
  await page.waitForTimeout(1000);
  const second = await readDebug(page);
  expect(second.hash).not.toBe(first.hash);

  mkdirSync(dirname(SHOT), { recursive: true });
  await page.screenshot({ path: SHOT });

  const dataUrl = `data:image/png;base64,${readFileSync(SHOT).toString('base64')}`;
  const stats = await page.evaluate(async (url: string) => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(img, 0, 0);
    const px = ctx.getImageData(0, 0, img.width, img.height).data;
    const colours = new Set<number>();
    let lava = 0;
    let water = 0;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i];
      const g = px[i + 1];
      const b = px[i + 2];
      colours.add((r << 16) | (g << 8) | b);
      if (r > 200 && g >= 60 && g <= 190 && b < 90) lava++;
      if (b > r + 30 && b > g) water++;
    }
    return { colours: colours.size, lava, water };
  }, dataUrl);

  expect(errors).toEqual([]);
  expect(stats.colours).toBeGreaterThan(200);
  expect(stats.lava).toBeGreaterThanOrEqual(50);
  expect(stats.water).toBeGreaterThanOrEqual(500);
});

const STOP_TICK = 200;
const SHOT_OFF = 'e2e/screenshots/m2-fx-off.png';
const SHOT_ON = 'e2e/screenshots/m2-fx-on.png';

test('fx on adds warm glow over the same frame with fx off', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  const capture = async (query: string, path: string): Promise<void> => {
    await page.goto(`/?renderer=webgl2&seed=1&stopAt=${STOP_TICK}${query}`);
    await page.waitForFunction(
      (tick: number) => {
        const c = (window as unknown as { __caldera?: Debug }).__caldera;
        return c !== undefined && c.frames > 30 && c.tick >= tick;
      },
      STOP_TICK,
      { timeout: 90_000 },
    );
    mkdirSync(dirname(path), { recursive: true });
    await page.screenshot({ path });
  };
  await capture('&fx=0', SHOT_OFF);
  await capture('', SHOT_ON);

  const warmCount = (path: string): Promise<number> => {
    const dataUrl = `data:image/png;base64,${readFileSync(path).toString('base64')}`;
    return page.evaluate(async (url: string) => {
      const img = new Image();
      img.src = url;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, img.width, img.height).data;
      let warm = 0;
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i];
        const g = px[i + 1];
        const b = px[i + 2];
        if (r > 120 && r > g + 30 && g > b) warm++;
      }
      return warm;
    }, dataUrl);
  };

  const off = await warmCount(SHOT_OFF);
  const on = await warmCount(SHOT_ON);
  expect(errors).toEqual([]);
  expect(on).toBeGreaterThanOrEqual(off * 1.3);
});
