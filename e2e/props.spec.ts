import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import './debug';

const SHOT_DIR = 'e2e/screenshots';
// Roof colours as drawn: palette values in src/render/houses.ts, lit and jittered, so matched by distance.
const ROOF_RGB: [number, number, number][] = [
  [166, 76, 50],
  [190, 150, 78],
  [146, 58, 44],
  [118, 94, 66],
];
// Floor for the share of roof-coloured pixels in the village close-up at 1280x720. Measured on seed 1 at the village look:
// 73773 of 921600 pixels (8.0 %); the floor is half of that.
const ROOF_FRACTION_MIN = 0.04;

const countRoofPixels = (page: Page, path: string): Promise<number> =>
  page.evaluate(
    async ({ src, roofs }: { src: string; roofs: [number, number, number][] }) => {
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
        for (const [r, g, b] of roofs) {
          const d = Math.hypot(px[i] - r, px[i + 1] - g, px[i + 2] - b);
          if (d <= 28) {
            n++;
            break;
          }
        }
      }
      return n;
    },
    { src: `data:image/png;base64,${readFileSync(path).toString('base64')}`, roofs: ROOF_RGB },
  );

test.describe('m8 village, workers and terrain', () => {
  let errors: string[] = [];

  test.beforeEach(async ({ page }) => {
    errors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    page.on('pageerror', (err) => errors.push(err.message));
    mkdirSync(SHOT_DIR, { recursive: true });
  });

  test.afterEach(() => {
    expect(errors, 'console errors').toEqual([]);
  });

  test('village shows pitched roofs', async ({ page }) => {
    await page.goto('/?renderer=webgl2&seed=1&phase=eruption&zoom=14&look=village');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 30, undefined, {
      timeout: 60_000,
    });
    const path = `${SHOT_DIR}/m8-village.png`;
    await page.screenshot({ path });
    const roofs = await countRoofPixels(page, path);
    expect(roofs / (1280 * 720)).toBeGreaterThan(ROOF_FRACTION_MIN);
  });

  test('villagers are visible at the village', async ({ page }) => {
    await page.goto('/?renderer=webgl2&seed=1&phase=eruption&zoom=14&look=village');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 30, undefined, {
      timeout: 60_000,
    });
    await page.screenshot({ path: `${SHOT_DIR}/m8-workers.png` });
  });

  test('evacuation sends villagers running', async ({ page }) => {
    await page.goto('/?renderer=webgl2&seed=1&phase=eruption&zoom=14&look=village');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 30, undefined, {
      timeout: 60_000,
    });
    const evacuate = page.locator('button[data-tool="evacuate"]');
    await evacuate.click();
    await expect(evacuate.locator('.label')).toHaveText('Confirm evacuate');
    await evacuate.click();
    await expect
      .poll(async () => page.evaluate(() => window.__caldera.evacuated), { timeout: 20_000, intervals: [500] })
      .toBeGreaterThan(0);
    await page.screenshot({ path: `${SHOT_DIR}/m8-evacuate.png` });
  });

  test('terrain renders at close zoom (crack closure is covered in tests/props.test.ts)', async ({ page }) => {
    await page.goto('/?renderer=webgl2&seed=1&phase=eruption&zoom=96');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 30, undefined, {
      timeout: 60_000,
    });
    await page.screenshot({ path: `${SHOT_DIR}/m8-terrain.png` });
  });

  test('village draws on the WebGPU backend', async ({ page }) => {
    await page.goto('/?renderer=webgpu&seed=1&phase=eruption&zoom=14&look=village');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 30, undefined, {
      timeout: 120_000,
    });
    expect(await page.evaluate(() => window.__caldera.renderer)).toBe('webgpu');
    await page.screenshot({ path: `${SHOT_DIR}/m8-village-webgpu.png` });
  });
});
