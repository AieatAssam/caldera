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

  await page.goto('/?renderer=webgl2&seed=1&phase=eruption');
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
    await page.goto(`/?renderer=webgl2&seed=1&phase=eruption&stopAt=${STOP_TICK}${query}`);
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
        // Warm against cool: fx glow turns orange lava yellow-white, which an orange-only test misses.
        if (r > 120 && r > b + 60) warm++;
      }
      return warm;
    }, dataUrl);
  };

  const off = await warmCount(SHOT_OFF);
  const on = await warmCount(SHOT_ON);
  expect(errors).toEqual([]);
  expect(on).toBeGreaterThanOrEqual(off * 1.3);
});

const SHOT_WEBGPU = 'e2e/screenshots/m2-webgpu.png';
const SHOT_WEBGL2_REF = 'e2e/screenshots/m2-webgl2-ref.png';
const SETTLE_TICK = 200;

// Loads a page, waits for the frozen world to settle for 30 more frames, and returns the backend that rendered.
async function capture(page: Page, query: string, path: string): Promise<string> {
  await page.goto(`/?${query}&seed=1&phase=eruption&stopAt=${SETTLE_TICK}`);
  await page.waitForFunction(
    (tick: number) => {
      const c = (window as unknown as { __caldera?: Debug }).__caldera;
      return c !== undefined && c.tick >= tick;
    },
    SETTLE_TICK,
    { timeout: 90_000 },
  );
  const frames = (await readDebug(page)).frames;
  await page.waitForFunction(
    (target: number) => (window as unknown as { __caldera: Debug }).__caldera.frames >= target,
    frames + 30,
    { timeout: 60_000 },
  );
  mkdirSync(dirname(path), { recursive: true });
  await page.screenshot({ path });
  return (await readDebug(page)).renderer;
}

const pngDataUrl = (path: string): string => `data:image/png;base64,${readFileSync(path).toString('base64')}`;

// Counts distinct colours, lava-orange pixels and water-blue pixels in a PNG.
const frameStats = (page: Page, url: string): Promise<{ colours: number; lava: number; water: number }> =>
  page.evaluate(async (src: string) => {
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
  }, url);

// Mean absolute per-channel difference (0..255) of two PNGs, both downscaled to 64x36.
const meanDiff64x36 = (page: Page, a: string, b: string): Promise<number> =>
  page.evaluate(
    async ({ urlA, urlB }: { urlA: string; urlB: string }) => {
      const small = async (src: string): Promise<Uint8ClampedArray> => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 64;
        canvas.height = 36;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no 2d context');
        ctx.drawImage(img, 0, 0, 64, 36);
        return ctx.getImageData(0, 0, 64, 36).data;
      };
      const pa = await small(urlA);
      const pb = await small(urlB);
      let sum = 0;
      for (let i = 0; i < pa.length; i++) {
        if (i % 4 === 3) continue;
        sum += Math.abs(pa[i] - pb[i]);
      }
      return sum / ((pa.length / 4) * 3);
    },
    { urlA: a, urlB: b },
  );

test('WebGPU backend renders the same scene', async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    // The app serves no favicon; headless Chromium requests it and logs the 404.
    if (msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico')) errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  const renderer = await capture(page, 'renderer=webgpu', SHOT_WEBGPU);
  if (renderer !== 'webgpu') {
    if (process.env.REQUIRE_WEBGPU === '1') expect(renderer).toBe('webgpu');
    testInfo.annotations.push({ type: 'fallback', description: 'WebGPU unavailable; WebGL2 fallback verified' });
  }

  const stats = await frameStats(page, pngDataUrl(SHOT_WEBGPU));
  expect(errors).toEqual([]);
  expect(stats.colours).toBeGreaterThan(200);
  expect(stats.lava).toBeGreaterThanOrEqual(50);
  expect(stats.water).toBeGreaterThanOrEqual(500);

  if (renderer === 'webgpu') {
    expect(await capture(page, 'renderer=webgl2', SHOT_WEBGL2_REF)).toBe('webgl2');
    expect(errors).toEqual([]);
    const diff = await meanDiff64x36(page, pngDataUrl(SHOT_WEBGPU), pngDataUrl(SHOT_WEBGL2_REF));
    expect(diff).toBeLessThan(12);
  }
});

test('falls back to WebGL2 when WebGPU is missing', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'gpu', { value: undefined });
  });
  const errors: string[] = [];
  page.on('console', (msg) => {
    // The app serves no favicon; headless Chromium requests it and logs the 404.
    if (msg.type() === 'error' && !msg.location().url.endsWith('/favicon.ico')) errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  await page.goto('/?seed=1&phase=eruption');
  await page.waitForFunction(
    () => {
      const c = (window as unknown as { __caldera?: Debug }).__caldera;
      return c !== undefined && c.frames > 30 && c.tick > 60;
    },
    undefined,
    { timeout: 60_000 },
  );
  expect((await readDebug(page)).renderer).toBe('webgl2');

  const shot = (await page.screenshot()).toString('base64');
  const stats = await frameStats(page, `data:image/png;base64,${shot}`);
  expect(errors).toEqual([]);
  expect(stats.colours).toBeGreaterThan(200);
  expect(stats.lava).toBeGreaterThanOrEqual(50);
  expect(stats.water).toBeGreaterThanOrEqual(500);
});
