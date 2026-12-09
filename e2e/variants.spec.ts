import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import './debug';

const SHOT_DIR = 'e2e/screenshots';
const BASE = '/?renderer=webgl2&seed=1&phase=eruption';

// Mean luminance of the frame, and of its warm pixels (lava, lit windows, brick): a warm pixel is orange-ish and bright.
const lightStats = (page: Page, path: string): Promise<{ mean: number; warm: number; warmMean: number }> =>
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
      let sum = 0;
      let warm = 0;
      let warmSum = 0;
      let n = 0;
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i];
        const g = px[i + 1];
        const b = px[i + 2];
        const lum = 0.3 * r + 0.59 * g + 0.11 * b;
        sum += lum;
        if (r >= 150 && r - b >= 60) {
          warm++;
          warmSum += lum;
        }
        n++;
      }
      return { mean: sum / n, warm, warmMean: warm > 0 ? warmSum / warm : 0 };
    },
    `data:image/png;base64,${readFileSync(path).toString('base64')}`,
  );

test.describe('m7 variants and m8 tutorial', () => {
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

  for (const biome of ['jungle', 'glacier', 'desert', 'farmland'] as const) {
    test(`${biome} loads and shows its chip`, async ({ page }) => {
      await page.goto(`/?renderer=webgl2&seed=1&biome=${biome}`);
      await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 30, undefined, {
        timeout: 60_000,
      });
      await expect(page.locator('#chips')).toContainText(biome.toUpperCase());
      await page.screenshot({ path: `${SHOT_DIR}/m7-${biome}.png` });
    });
  }

  test('night is darker than day, with brighter lava and window pixels', async ({ page }) => {
    test.setTimeout(180_000);
    await page.goto(`${BASE}&stopAt=300`);
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.tick >= 300, undefined, {
      timeout: 120_000,
    });
    await page.screenshot({ path: `${SHOT_DIR}/m7-day.png` });
    await page.goto(`${BASE}&stopAt=300&modifiers=night`);
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.tick >= 300, undefined, {
      timeout: 120_000,
    });
    await page.screenshot({ path: `${SHOT_DIR}/m7-night.png` });
    await expect(page.locator('#chips')).toContainText('NIGHT');
    const day = await lightStats(page, `${SHOT_DIR}/m7-day.png`);
    const night = await lightStats(page, `${SHOT_DIR}/m7-night.png`);
    // Darker overall, while the warm pixels stand out more against the dark scene than they do by day.
    expect(night.mean).toBeLessThan(day.mean);
    expect(night.warm).toBeGreaterThan(100);
    expect(night.warmMean / night.mean).toBeGreaterThan(day.warmMean / day.mean);
    // The night is lit in the renderer, not faked: no CSS filter on the canvas and no DOM glow elements.
    expect(await page.evaluate(() => getComputedStyle(document.getElementById('game') as HTMLElement).filter)).toBe('none');
    expect(await page.locator('.night-glow').count()).toBe(0);
  });

  test('firebreak places a clear order and previews it under the cursor', async ({ page }) => {
    await page.goto('/?renderer=webgl2&seed=1&biome=farmland&hazards=wildfire,lava');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 10, undefined, {
      timeout: 60_000,
    });
    const firebreak = page.locator('button[data-tool="clear"]');
    await page.keyboard.press('6');
    await expect(firebreak).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.move(560, 300);
    await page.mouse.down();
    await page.mouse.move(700, 300, { steps: 12 });
    await expect(page.locator('#cost')).toBeVisible();
    await page.screenshot({ path: `${SHOT_DIR}/m7-firebreak-preview.png` });
    await page.mouse.up();
    await expect(page.locator('#order-list li[data-kind="clear"]')).toHaveCount(1);
    await expect(page.locator('#chips')).toContainText('WILDFIRE');
  });

  test('the Tutorial button opens the tutorial with its first step', async ({ page }) => {
    await page.goto('/');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 10, undefined, {
      timeout: 60_000,
    });
    await page.getByRole('button', { name: 'Tutorial', exact: true }).click();
    await expect(page).toHaveURL(/tutorial=1/);
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 30, undefined, {
      timeout: 60_000,
    });
    await expect(page.locator('.coach-count')).toHaveText('STEP 1 OF 5');
    await expect(page.locator('.coach-text')).toContainText('Look over the island');
    await page.screenshot({ path: `${SHOT_DIR}/m8-tutorial.png` });
  });

  test('the tutorial advances through its steps with the solver help', async ({ page }) => {
    test.setTimeout(240_000);
    await page.goto('/?renderer=webgl2&tutorial=1&autoplan=1&speed=4');
    await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.phase === 'over', undefined, {
      timeout: 220_000,
    });
    await expect(page.locator('.coach-count')).toHaveText('TUTORIAL COMPLETE');
    expect(await page.evaluate(() => window.__caldera.saved)).toBe(true);
  });
});
