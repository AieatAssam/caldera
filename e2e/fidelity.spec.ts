import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import './debug';
import { generateLevel } from '../src/game/procgen';

// Visual fidelity (REVIEW section 3): screenshots of seed 1 and of seed-1 variants picked by hazard or modifier name (never a fixed index), with
// pixel checks that each effect is on screen. The screenshots are written to e2e/screenshots/f1-*.png for a manual look.
const SHOT = 'e2e/screenshots';
const vent = generateLevel(1).vents[0];

async function ready(page: Page, minFrames = 30): Promise<void> {
  await page.waitForFunction((n: number) => window.__caldera !== undefined && window.__caldera.frames > n, minFrames, { timeout: 120_000 });
}

// Pixel classes counted in a PNG. Each is a rule on r, g, b, written to be stable under the lighting and jitter.
const CLASSES = ['lava', 'lavaCore', 'crust', 'magenta', 'water', 'glint', 'flame', 'dark'] as const;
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
    // Lava: a hot core and dark cooling crust both show, with streaks; flames show on the burning level.
    expect(eruptionCounts.lavaCore, 'bright lava core').toBeGreaterThanOrEqual(6000);
    expect(eruptionCounts.crust, 'dark crust on lava').toBeGreaterThanOrEqual(6000);
    expect(eruptionCounts.flame, 'flames over the vent').toBeGreaterThanOrEqual(2000);
    // Flame area depends on how far the fire has spread at capture time (4985 on CI, more locally); this checks flames are drawn.
    expect(wildfireCounts.flame, 'flames on the wildfire level').toBeGreaterThanOrEqual(3000);
    expect(laharCounts.lava, 'lava on the lahar level').toBeGreaterThanOrEqual(4000);
    // Water: translucent blue with sun glints on ripples (lahar and night levels), on survey and night alike.
    expect(surveyCounts.water, 'sea on the survey').toBeGreaterThanOrEqual(100000);
    expect(laharCounts.glint, 'sun glints on floodwater').toBeGreaterThanOrEqual(500);
    expect(nightCounts.glint, 'glints on the night sea').toBeGreaterThanOrEqual(500);
    // Night: the sky and sea are dark; most of the frame is under the night tint.
    expect(nightCounts.dark, 'night frame is dark').toBeGreaterThanOrEqual(60000);
  });
});
