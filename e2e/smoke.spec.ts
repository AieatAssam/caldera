import { test, expect, type Page } from '@playwright/test';
import type { Debug } from './debug';
import { generateLevel } from '../src/game/procgen';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const SHOT = 'e2e/screenshots/m2-webgl2.png';

const readDebug = (page: Page): Promise<Pick<Debug, 'tick' | 'frames' | 'hash' | 'renderer'>> =>
  page.evaluate(() => {
    const c = window.__caldera;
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
      const c = window.__caldera;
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
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(err.message));

  const capture = async (query: string, path: string): Promise<void> => {
    await page.goto(`/?renderer=webgl2&seed=1&phase=eruption&stopAt=${STOP_TICK}${query}`);
    await page.waitForFunction(
      (tick: number) => {
        const c = window.__caldera;
        return c !== undefined && c.frames > 30 && c.tick >= tick;
      },
      STOP_TICK,
      { timeout: 90_000 },
    );
    mkdirSync(dirname(path), { recursive: true });
    await page.screenshot({ path });
  };
  // Framed on the vent, where the lava is: the whole-island view shows too little lava for the glow to measure.
  await page.goto(`/?renderer=webgl2&seed=1&phase=eruption&stopAt=${STOP_TICK}`);
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 30, undefined, { timeout: 90_000 });
  const [vx, vz] = await page.evaluate(() => [window.__caldera.vents[0].x, window.__caldera.vents[0].z]);
  const look = `&zoom=40&look=${vx},${(await page.evaluate(() => window.__caldera.topAt(window.__caldera.vents[0].x, window.__caldera.vents[0].z)))},${vz}`;
  await capture(`&fx=0${look}`, SHOT_OFF);
  await capture(look, SHOT_ON);

  // The glow lights the ground beside the lava, not the lava itself, whose bright channels it leaves alone. So this takes
  // the red added by the effects just outside the lava (2 to 5 pixels away) and compares it with the red they add farther
  // out (25 to 39 pixels), where only the haze reaches.
  const load = (path: string): string => `data:image/png;base64,${readFileSync(path).toString('base64')}`;
  const gain = await page.evaluate(
    async ({ offUrl, onUrl }: { offUrl: string; onUrl: string }) => {
      const decode = async (url: string): Promise<ImageData> => {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no 2d context');
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, img.width, img.height);
      };
      const a = await decode(offUrl);
      const b = await decode(onUrl);
      const w = a.width;
      // The crater, framed at the centre of the view.
      const [x0, y0, x1, y1] = [470, 300, 680, 430];
      const dist = new Map<number, number>();
      let front: number[] = [];
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          const p = x + y * w;
          if (a.data[p * 4] >= 200 && a.data[p * 4 + 1] >= 90 && a.data[p * 4 + 2] < 150) {
            dist.set(p, 0);
            front.push(p);
          }
        }
      const lava = front.length;
      for (let d = 1; d < 40; d++) {
        const next: number[] = [];
        for (const p of front)
          for (const q of [p - 1, p + 1, p - w, p + w])
            if (!dist.has(q)) {
              dist.set(q, d);
              next.push(q);
            }
        front = next;
      }
      const mean = (lo: number, hi: number): number => {
        let sum = 0;
        let n = 0;
        for (const [p, d] of dist)
          if (d >= lo && d <= hi) {
            sum += b.data[p * 4] - a.data[p * 4];
            n++;
          }
        return sum / n;
      };
      return { lava, near: mean(2, 5), far: mean(25, 39) };
    },
    { offUrl: load(SHOT_OFF), onUrl: load(SHOT_ON) },
  );
  console.log('glow', JSON.stringify(gain));
  expect(errors).toEqual([]);
  expect(gain.lava, 'lava in the crater').toBeGreaterThanOrEqual(2000);
  expect(gain.near - gain.far, 'warm light on the ground beside the lava').toBeGreaterThanOrEqual(15);
});

const SHOT_WEBGPU = 'e2e/screenshots/m2-webgpu.png';
const SHOT_WEBGL2_REF = 'e2e/screenshots/m2-webgl2-ref.png';
const SETTLE_TICK = 200;

// Loads a page, waits for the frozen world to settle for 30 more frames, and returns the backend that rendered.
async function capture(page: Page, query: string, path: string): Promise<string> {
  await page.goto(`/?${query}&seed=1&phase=eruption&stopAt=${SETTLE_TICK}`);
  await page.waitForFunction(
    (tick: number) => {
      const c = window.__caldera;
      return c !== undefined && c.tick >= tick;
    },
    SETTLE_TICK,
    { timeout: 90_000 },
  );
  const frames = (await readDebug(page)).frames;
  await page.waitForFunction(
    (target: number) => window.__caldera.frames >= target,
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
      const c = window.__caldera;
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

const HAZE_TICK = 300;
const HAZE_ZOOM = 24; // world units visible vertically: close enough that the vent's lava and the rock above it fill the frame
const SHOT_HAZE = 'e2e/screenshots/m2-haze.png';

// Two frames of the frozen world ~400 ms apart, zoomed on the vent, with fx on or off.
async function hazeFrames(page: Page, fx: boolean, vent: { x: number; y: number; z: number }): Promise<[Buffer, Buffer]> {
  // A pinned viewport: the camera fit and zoom limits depend on the aspect, so the framing must not follow the project default.
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(
    `/?renderer=webgl2&seed=1&phase=eruption&stopAt=${HAZE_TICK}&fx=${fx ? 1 : 0}&zoom=${HAZE_ZOOM}&look=${vent.x},${vent.y},${vent.z}`,
  );
  await page.waitForFunction(
    (tick: number) => {
      const c = window.__caldera;
      return c !== undefined && c.frames > 30 && c.tick >= tick;
    },
    HAZE_TICK,
    { timeout: 90_000 },
  );
  // Two animation frames after the tick, so the last camera update has been drawn before the first capture.
  await page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  const first = await page.screenshot();
  await page.waitForTimeout(400);
  const second = await page.screenshot();
  return [first, second];
}

// Among rock-grey pixels of frame A with a lava-orange pixel in the same column at most 60 px below, counts those whose
// colour moves by more than 8 in some channel between A and B.
const hazeChange = (page: Page, a: Buffer, b: Buffer): Promise<{ candidates: number; changed: number }> =>
  page.evaluate(
    async ({ urlA, urlB }: { urlA: string; urlB: string }) => {
      const load = async (src: string): Promise<{ w: number; h: number; px: Uint8ClampedArray }> => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = img.width;
        canvas.height = img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no 2d context');
        ctx.drawImage(img, 0, 0);
        return { w: img.width, h: img.height, px: ctx.getImageData(0, 0, img.width, img.height).data };
      };
      const A = await load(urlA);
      const B = await load(urlB);
      const { w, h } = A;
      const lava = new Uint8Array(w * h);
      const rock = new Uint8Array(w * h);
      for (let i = 0; i < w * h; i++) {
        const r = A.px[4 * i];
        const g = A.px[4 * i + 1];
        const b = A.px[4 * i + 2];
        if (r > 200 && g >= 60 && g <= 190 && b < 90) lava[i] = 1;
        else if (Math.abs(r - g) < 18 && Math.abs(g - b) < 30 && r > 60 && r < 200) rock[i] = 1;
      }
      let candidates = 0;
      let changed = 0;
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (!rock[i]) continue;
          let lavaBelow = false;
          for (let d = 1; d <= 60 && y + d < h; d++)
            if (lava[(y + d) * w + x]) {
              lavaBelow = true;
              break;
            }
          if (!lavaBelow) continue;
          candidates++;
          for (let k = 0; k < 3; k++)
            if (Math.abs(A.px[4 * i + k] - B.px[4 * i + k]) > 8) {
              changed++;
              break;
            }
        }
      return { candidates, changed };
    },
    { urlA: `data:image/png;base64,${a.toString('base64')}`, urlB: `data:image/png;base64,${b.toString('base64')}` },
  );

test('heat haze distorts the air above lava', async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  const vent = generateLevel(1).vents[0];

  const [onA, onB] = await hazeFrames(page, true, vent);
  mkdirSync(dirname(SHOT_HAZE), { recursive: true });
  writeFileSync(SHOT_HAZE, onA);
  const on = await hazeChange(page, onA, onB);

  const [offA, offB] = await hazeFrames(page, false, vent);
  const off = await hazeChange(page, offA, offB);

  expect(errors).toEqual([]);
  expect(on.candidates, 'rock-grey pixels above lava in frame').toBeGreaterThan(0);
  // Smooth crater rim leaves fewer rock-grey pixels above the lava: measured 87-204 with haze on
  // locally and 41 on the CI runner, always 0 with it off.
  console.log('haze changed on/off', on.changed, off.changed, 'candidates', on.candidates, off.candidates);
  // Drifting crust plates on cooling lava read as rock-grey and move with effects off too (about 30 locally, 50 on CI),
  // so the haze is what the frame changes by on top of that.
  expect(off.changed).toBeLessThan(80);
  expect(on.changed).toBeGreaterThanOrEqual(off.changed + 15);
});
