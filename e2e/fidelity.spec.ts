import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import './debug';
import { generateLevel } from '../src/game/procgen';
import { Game } from '../src/game/game';
import { Mat } from '../src/sim/materials';
import { sceneOf } from '../src/render/mesh';

// Visual fidelity (REVIEW section 3): screenshots of seed 1 and of seed-1 variants picked by hazard or modifier name (never a fixed index), with
// pixel checks that each effect is on screen. The screenshots are written to e2e/screenshots/f1-*.png for a manual look.
// Steam is not pixel-checked: no default level in seeds 1-40 forms a steam cell within 600 eruption ticks (measured by a
// sim scan), so there is no reliable capture moment. Steam is covered by tests/particles.test.ts instead.
const SHOT = 'e2e/screenshots';
const vent = generateLevel(1).vents[0];

// A water-top cell with land beside it at the same level (the shoreline foam's place), found from the mesher's own
// ground heights so the shot follows the level. Never seen on a level without a coast.
function shoreCell(seed: number): { x: number; y: number; z: number } {
  const g = new Game(generateLevel(seed));
  const w = g.world;
  const s = sceneOf(w, g.buildings);
  const layer = w.w * w.d;
  for (let z = 0; z < w.d; z++)
    for (let x = 0; x < w.w; x++)
      for (let y = 1; y < w.h - 1; y++) {
        const i = x + z * w.w + y * layer;
        if (w.cells[i] !== Mat.WATER || w.cells[i + layer] !== Mat.AIR) continue;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const nx = x + dx;
          const nz = z + dz;
          if (nx < 0 || nz < 0 || nx >= w.w || nz >= w.d) continue;
          const gg = s.ground[nx + nz * w.w];
          if (gg > 0 && gg >= y - 1 && w.cells[nx + nz * w.w + gg * layer] !== Mat.WATER) return { x, y, z };
        }
      }
  throw new Error(`no shoreline on seed ${seed}`);
}

async function ready(page: Page, minFrames = 30): Promise<void> {
  await page.waitForFunction((n: number) => window.__caldera !== undefined && window.__caldera.frames > n, minFrames, { timeout: 120_000 });
}

// Pixel classes counted in a PNG. Each is a rule on r, g, b, written to be stable under the lighting and jitter.
const CLASSES = ['lava', 'lavaCore', 'crust', 'char', 'smoke', 'magenta', 'water', 'glint', 'flame', 'dark'] as const;
type ClassName = (typeof CLASSES)[number];

function countClasses(page: Page, path: string, box: [number, number, number, number] | null): Promise<Record<ClassName, number>> {
  const src = `data:image/png;base64,${readFileSync(path).toString('base64')}`;
  return page.evaluate(
    async ({ src, box, classes }: { src: string; box: [number, number, number, number] | null; classes: readonly string[] }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      ctx.drawImage(img, 0, 0);
      const [x0, y0, x1, y1] = box ?? [0, 0, img.width, img.height];
      const px = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      const rules: Record<string, (r: number, g: number, b: number) => boolean> = {
        lava: (r, g, b) => r > 200 && g >= 60 && g <= 190 && b < 90,
        lavaCore: (r, g, b) => r >= 240 && g >= 190 && b < 200,
        crust: (r, g, b) => r - g > 40 && g < 90 && b < 60 && r < 180,
        char: (r, g, b) => r <= 70 && g <= 62 && b <= 60 && r >= g && r - b >= 6 && r + g + b >= 60,
        smoke: (r, g, b) => Math.abs(r - g) <= 4 && Math.abs(g - b) <= 4 && r + g + b >= 75 && r + g + b <= 210,
        magenta: (r, g, b) => r > 200 && g < 60 && b > 200,
        water: (r, g, b) => b > r + 40 && b > g,
        glint: (r, g, b) => r > 200 && g > 220 && b > 230,
        flame: (r, g, b) => r >= 230 && g >= 120 && g <= 230 && b < 120,
        dark: (r, g, b) => r + g + b < 150 && g >= r && g >= b && g > 30,
      };
      const out: Record<string, number> = {};
      for (const c of classes) out[c] = 0;
      for (let i = 0; i < px.length; i += 4)
        for (const c of classes) if (rules[c](px[i], px[i + 1], px[i + 2])) out[c]++;
      return out as Record<string, number>;
    },
    { src, box, classes: CLASSES },
  ) as Promise<Record<ClassName, number>>;
}

// Pixels inside `box` that differ clearly between two PNGs of the same size and are not fire-coloured in the first.
function changedGreyPixels(page: Page, a: string, b: string, box: [number, number, number, number]): Promise<number> {
  const load = (p: string): string => `data:image/png;base64,${readFileSync(p).toString('base64')}`;
  return page.evaluate(
    async ({ a, b, box }: { a: string; b: string; box: [number, number, number, number] }) => {
      const [x0, y0, x1, y1] = box;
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
        return ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
      };
      const [pa, pb] = [await decode(a), await decode(b)];
      let n = 0;
      for (let i = 0; i < pa.length; i += 4) {
        if (Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]) <= 24) continue;
        if (pa[i] - pa[i + 2] < 40) n++;
      }
      return n;
    },
    { a: load(a), b: load(b), box },
  );
}

// Brightness bands among lava-hued pixels (red-orange-yellow, little blue): their luminance split into 8 bins of 32. A
// cooling flow fills many bins, from white-yellow down to dark red; flat orange fills two or three.
function lavaBands(page: Page, path: string, box: [number, number, number, number]): Promise<number[]> {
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
      const bins = new Array<number>(8).fill(0);
      for (let i = 0; i < px.length; i += 4) {
        const [r, g, b] = [px[i], px[i + 1], px[i + 2]];
        if (r >= 90 && r >= g * 1.15 && b <= g * 0.7 + 10) bins[Math.min(7, Math.floor((0.3 * r + 0.59 * g + 0.11 * b) / 32))]++;
      }
      return bins;
    },
    { src, box },
  );
}

// Shoreline foam: near-white, slightly cool pixels with water within a few pixels, counted in the playing area (the HUD
// text and panels are outside the box).
function countShore(page: Page, path: string): Promise<number> {
  const src = `data:image/png;base64,${readFileSync(path).toString('base64')}`;
  return page.evaluate(async (src: string) => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(img, 0, 0);
    const W = img.width;
    const px = ctx.getImageData(0, 0, W, img.height).data;
    const foam = (i: number): boolean => px[i] >= 200 && px[i + 1] >= 215 && px[i + 2] >= 225 && px[i + 2] - px[i] < 40;
    const water = (i: number): boolean => px[i + 2] > px[i] + 40 && px[i + 2] > px[i + 1];
    let n = 0;
    for (let y = 120; y < 640; y++)
      for (let x = 200; x < 1000; x++) {
        const i = (y * W + x) * 4;
        if (!foam(i)) continue;
        let near = false;
        for (let dy = -4; dy <= 4 && !near; dy++) for (let dx = -4; dx <= 4 && !near; dx++) if (water(((y + dy) * W + x + dx) * 4)) near = true;
        if (near) n++;
      }
    return n;
  }, src);
}

// Mean distance from a box's pixels to the haze colour (the day value in webgl2.ts / webgpu.ts, 0.36 0.41 0.46).
const HAZE = [92, 105, 117];
function hazeDistance(page: Page, path: string): Promise<number> {
  const src = `data:image/png;base64,${readFileSync(path).toString('base64')}`;
  return page.evaluate(
    async ({ src, haze }: { src: string; haze: number[] }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('no 2d context');
      ctx.drawImage(img, 0, 0);
      const d = ctx.getImageData(1150, 438, 120, 50).data;
      let sum = 0;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        sum += Math.hypot(d[i] - haze[0], d[i + 1] - haze[1], d[i + 2] - haze[2]);
        n++;
      }
      return sum / n;
    },
    { src, haze: HAZE },
  );
}

test.describe('visual fidelity', () => {
  let errors: string[] = [];

  test.beforeEach(async ({ page }) => {
    errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    mkdirSync(SHOT, { recursive: true });
  });

  test.afterEach(() => {
    expect(errors, 'console errors').toEqual([]);
  });

  test('survey, eruption, lahar, night and wildfire levels show their effects', async ({ page }) => {
    test.setTimeout(900_000);
    await page.goto('/?renderer=webgl2&seed=1&phase=survey');
    await ready(page);
    const survey = `${SHOT}/f1-survey.png`;
    writeFileSync(survey, await page.screenshot());

    await page.goto(`/?renderer=webgl2&seed=1&phase=eruption&stopAt=300&zoom=24&look=${vent.x},${vent.y},${vent.z}`);
    await ready(page);
    await page.waitForFunction(() => window.__caldera.tick >= 300, undefined, { timeout: 120_000 });
    const eruption = `${SHOT}/f1-eruption.png`;
    writeFileSync(eruption, await page.screenshot());

    await page.goto('/?renderer=webgl2&seed=1&phase=eruption&hazards=lahar,lava&stopAt=400');
    await ready(page);
    await page.waitForFunction(() => window.__caldera.tick >= 400, undefined, { timeout: 120_000 });
    const lahar = `${SHOT}/f1-lahar.png`;
    writeFileSync(lahar, await page.screenshot());

    await page.goto('/?renderer=webgl2&seed=1&phase=eruption&modifiers=night&stopAt=300');
    await ready(page);
    await page.waitForFunction(() => window.__caldera.tick >= 300, undefined, { timeout: 120_000 });
    const night = `${SHOT}/f1-night.png`;
    writeFileSync(night, await page.screenshot());

    await page.goto('/?renderer=webgl2&seed=1&phase=eruption&hazards=wildfire,lava&stopAt=400&look=village');
    await ready(page);
    await page.waitForFunction(() => window.__caldera.tick >= 400, undefined, { timeout: 120_000 });
    const wildfire = `${SHOT}/f1-wildfire.png`;
    writeFileSync(wildfire, await page.screenshot());

    const eruptionCounts = await countClasses(page, eruption, null);
    const surveyCounts = await countClasses(page, survey, null);
    const laharCounts = await countClasses(page, lahar, null);
    const nightCounts = await countClasses(page, night, null);
    const wildfireCounts = await countClasses(page, wildfire, null);
    console.log('F1 eruption', JSON.stringify(eruptionCounts));
    console.log('F1 survey', JSON.stringify(surveyCounts));
    console.log('F1 lahar', JSON.stringify(laharCounts));
    console.log('F1 night', JSON.stringify(nightCounts));
    console.log('F1 wildfire', JSON.stringify(wildfireCounts));
    // Floors are about half of the counts measured on this build (seed 1, 1280x720), so they hold across machines.
    for (const c of [eruptionCounts, surveyCounts, laharCounts, nightCounts, wildfireCounts]) expect(c.magenta, 'no magenta').toBe(0);
    // Lava: a hot core and dark cooling crust both show, with streaks.
    expect(eruptionCounts.lavaCore, 'bright lava core').toBeGreaterThanOrEqual(6000);
    expect(eruptionCounts.crust, 'dark crust on lava').toBeGreaterThanOrEqual(6000);
    expect(eruptionCounts.flame, 'flames over the vent').toBeGreaterThanOrEqual(2000);
    expect(laharCounts.lava, 'lava on the lahar level').toBeGreaterThanOrEqual(4000);
    // Water: translucent blue with sun glints on ripples (night level).
    expect(surveyCounts.water, 'sea on the survey').toBeGreaterThanOrEqual(100000);
    expect(nightCounts.glint, 'glints on the night sea').toBeGreaterThanOrEqual(150);
    // Night: the sky and sea are dark; most of the frame is under the night tint.
    expect(nightCounts.dark, 'night frame is dark').toBeGreaterThanOrEqual(60000);
  });
  test('shoreline foam, haze with effects on, and the same frame with effects off', async ({ page }) => {
    test.setTimeout(900_000);
    const shore = shoreCell(1);
    await page.goto(`/?renderer=webgl2&seed=1&phase=survey&zoom=24&look=${shore.x},${shore.y},${shore.z}`);
    await ready(page);
    const shoreShot = `${SHOT}/f2-shore.png`;
    writeFileSync(shoreShot, await page.screenshot());

    await page.goto('/?renderer=webgl2&seed=1&phase=survey');
    await ready(page);
    const survey = `${SHOT}/f2-survey.png`;
    writeFileSync(survey, await page.screenshot());
    await page.goto('/?renderer=webgl2&seed=1&phase=survey&fx=0');
    await ready(page);
    const plain = `${SHOT}/f2-survey-nofx.png`;
    writeFileSync(plain, await page.screenshot());

    const foam = await countShore(page, shoreShot);
    console.log('F2 shore foam', foam);
    // A broken white band along the coast: thousands of foam pixels beside water in the zoomed shot.
    expect(foam, 'shoreline foam').toBeGreaterThanOrEqual(1500);
    // Haze: the far sea sits closer to the haze colour with effects on than off.
    const on = await hazeDistance(page, survey);
    const off = await hazeDistance(page, plain);
    console.log('F2 haze distance on/off', on.toFixed(1), off.toFixed(1));
    expect(on, 'far pixels closer to the haze colour with fx on').toBeLessThan(off - 10);
  });

});

// Lava cooling, flames, smoke and charring, shot at 1280x800 (the other fidelity tests use the default 1280x720).
// The playing area between the HUD panels, so dark panel pixels are not counted.
const PLAY: [number, number, number, number] = [200, 100, 980, 740];
// The lava flow below the vent in the village view: lava, rock and grass, no houses or trunks.
const FLOW_BOX: [number, number, number, number] = [200, 420, 780, 740];

test.describe('fire and lava looks', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  let errors: string[] = [];

  test.beforeEach(async ({ page }) => {
    errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    mkdirSync(SHOT, { recursive: true });
  });

  test.afterEach(() => {
    expect(errors, 'console errors').toEqual([]);
  });

  async function shot(page: Page, name: string, query: string, tick: number): Promise<string> {
    await page.goto(`/?renderer=webgl2&seed=1&${query}`);
    await ready(page);
    await page.waitForFunction((t: number) => window.__caldera.tick >= t, tick, { timeout: 240_000 });
    const path = `${SHOT}/fx2-${name}.png`;
    writeFileSync(path, await page.screenshot());
    return path;
  }

  test('lava runs white-yellow, orange, red and dark crust with glowing cracks', async ({ page }) => {
    test.setTimeout(300_000);
    // The same view before the eruption and at tick 700, boxed on the flow below the vent and clear of houses and trees.
    const before = await shot(page, 'flow-before', 'phase=eruption&stopAt=5&zoom=16&look=village', 5);
    const flow = await shot(page, 'flow', 'phase=eruption&stopAt=700&zoom=16&look=village', 700);
    const b = await countClasses(page, before, FLOW_BOX);
    const c = await countClasses(page, flow, FLOW_BOX);
    const bandsBefore = await lavaBands(page, before, FLOW_BOX);
    const bands = await lavaBands(page, flow, FLOW_BOX);
    console.log('FX2 flow before', JSON.stringify(b), JSON.stringify(bandsBefore));
    console.log('FX2 flow', JSON.stringify(c), JSON.stringify(bands));
    expect(c.magenta, 'no magenta').toBe(0);
    // Floors are about half of the gains measured on this build (1280x800, seed 1, tick 700 against tick 5): fresh lava
    // is orange with thin white-yellow channels, and the crusting flow adds dark red plates (the lowest band) between
    // glowing cracks. The channels drift, so their area varies between captures (2300 to 5000).
    expect(c.lavaCore - b.lavaCore, 'white-yellow channels in fresh lava').toBeGreaterThanOrEqual(1200);
    expect(c.lava - b.lava, 'orange lava').toBeGreaterThanOrEqual(16000);
    expect(bands[1] - bandsBefore[1], 'dark red crust plates').toBeGreaterThanOrEqual(2500);
    // The bands (8 luminance bins of lava-hued pixels, each at least 2% of them) fill from dark red up to white-yellow;
    // the soil and grass that pass the hue filter before the eruption fill only two.
    const populated = (k: number[]): number => k.filter((n) => n >= k.reduce((a, v) => a + v, 0) * 0.02).length;
    expect(populated(bands), 'distinct lava brightness bands').toBeGreaterThanOrEqual(5);
    expect(populated(bandsBefore), 'bands before the eruption').toBeLessThanOrEqual(3);
  });

  test('smoke rises over a wildfire', async ({ page }) => {
    test.setTimeout(600_000);
    // Colour counts of one frame cannot find smoke, since rubble and scorched ground are the same greys. Instead one
    // moment is drawn with the smoke and flames and then twice without. The page clock is stopped between them, so the two
    // frames without show how much changes anyway.
    await page.clock.install();
    await page.goto('/?renderer=webgl2&seed=1&phase=eruption&hazards=wildfire&zoom=16&look=village&stopAt=250');
    await ready(page);
    await page.waitForFunction(() => window.__caldera.tick >= 250, undefined, { timeout: 480_000 });
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 500);
    const capture = async (name: string, smoke: boolean): Promise<string> => {
      await page.evaluate((on: boolean) => {
        window.__caldera.smoke = on;
      }, smoke);
      const frame = await page.evaluate(() => window.__caldera.frames);
      await page.clock.runFor(20);
      expect(await page.evaluate(() => window.__caldera.frames), 'a new frame').toBeGreaterThan(frame);
      const path = `${SHOT}/fx2-${name}.png`;
      writeFileSync(path, await page.screenshot());
      return path;
    };
    const smoke = await capture('smoke', true);
    const none = await capture('smoke-off', false);
    const again = await capture('smoke-off-2', false);
    const added = await changedGreyPixels(page, smoke, none, PLAY);
    const noise = await changedGreyPixels(page, again, none, PLAY);
    console.log('FX2 smoke', added, 'noise', noise);
    // Measured 4235 with a noise of 1 to 4.
    expect(added - noise, 'grey pixels drawn by smoke').toBeGreaterThanOrEqual(2000);
  });

  test('a wildfire shows flames, and leaves charred ground behind', async ({ page }) => {
    test.setTimeout(600_000);
    const wildfire = 'phase=eruption&hazards=wildfire&zoom=16&look=village';
    const before = await shot(page, 'prefire', `${wildfire}&stopAt=5`, 5);
    const fire = await shot(page, 'fire', `${wildfire}&stopAt=150`, 150);
    const plume = await shot(page, 'plume', `${wildfire}&stopAt=250`, 250);
    const burnt = await shot(page, 'burnt', `${wildfire}&stopAt=400`, 400);
    const b = await countClasses(page, before, PLAY);
    const f = await countClasses(page, fire, PLAY);
    const u = await countClasses(page, burnt, PLAY);
    const p = await countClasses(page, plume, PLAY);
    console.log('FX2 prefire', JSON.stringify(b));
    console.log('FX2 fire', JSON.stringify(f));
    console.log('FX2 plume', JSON.stringify(p));
    console.log('FX2 burnt', JSON.stringify(u));
    // Floors are about half of the gains measured on this build (1280x800, seed 1, wildfire only, against tick 5).
    expect(f.flame - b.flame, 'flames at the height of the fire').toBeGreaterThanOrEqual(40000);
    expect(p.flame - b.flame, 'flames still burning later').toBeGreaterThanOrEqual(10000);
    expect(u.char - b.char, 'charred ground and shells after the fire').toBeGreaterThanOrEqual(100000);
  });
});
