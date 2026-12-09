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

// REVIEW 2.1: frame pacing on real hardware. Samples requestAnimationFrame intervals in the page for 5 s during a
// seed-1 eruption and during a 4x preparation with an order placed. Runs on the real-GPU WebGPU project only.
const WINDOW_MS = 5000;
const P95_LIMIT_MS = 20;

function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((s.length * p) / 100))];
}

async function sampleIntervals(page: Page): Promise<number[]> {
  return page.evaluate(
    (windowMs) =>
      new Promise<number[]>((resolve) => {
        const out: number[] = [];
        let last = performance.now();
        const start = last;
        const tick = (now: number): void => {
          out.push(now - last);
          last = now;
          if (now - start < windowMs) requestAnimationFrame(tick);
          else resolve(out.slice(1));
        };
        requestAnimationFrame(tick);
      }),
    WINDOW_MS,
  );
}

function report(name: string, intervals: number[]): void {
  console.log(
    `[perf] ${name}: ${intervals.length} frames, p50 ${percentile(intervals, 50).toFixed(1)} ms, ` +
      `p95 ${percentile(intervals, 95).toFixed(1)} ms, p99 ${percentile(intervals, 99).toFixed(1)} ms`,
  );
}

test.describe('WebGPU backend frame pacing', () => {
  test.beforeEach(async ({}, testInfo) => {
    if (testInfo.project.name !== 'webgpu-gpu') testInfo.skip(true, 'real-GPU WebGPU project only (npx playwright test --project=webgpu-gpu)');
  });

  test('WebGPU backend keeps p95 frame interval under 20 ms in eruption and 4x preparation', async ({ page }, testInfo) => {
    await page.goto('/?seed=1&phase=eruption');
    await page.waitForFunction(() => (window as unknown as Win).__caldera !== undefined && (window as unknown as Win).__caldera.frames > 10, undefined, { timeout: 30_000 });
    const renderer = await page.evaluate(() => (window as unknown as Win).__caldera.renderer);
    if (renderer !== 'webgpu') {
      if (process.env.REQUIRE_WEBGPU === '1') expect(renderer).toBe('webgpu');
      testInfo.annotations.push({ type: 'skip', description: `WebGPU unavailable (renderer ${renderer}); pacing not measured` });
      test.skip(true, 'WebGPU unavailable on this machine');
    }
    const eruption = await sampleIntervals(page);
    report('eruption', eruption);
    expect(percentile(eruption, 95)).toBeLessThanOrEqual(P95_LIMIT_MS);

    await page.goto('/?seed=1');
    await page.waitForFunction(() => (window as unknown as Win).__caldera !== undefined && (window as unknown as Win).__caldera.frames > 10, undefined, { timeout: 30_000 });
    await page.getByRole('button', { name: 'Begin preparation', exact: true }).click();
    await page.getByRole('button', { name: '4x', exact: true }).click();
    const at = await page.evaluate(() => {
      const c = (window as unknown as Win).__caldera;
      return [c.screenOf(c.village.x - 5, c.village.z), c.screenOf(c.village.x + 5, c.village.z)];
    });
    await page.locator('button[data-tool="road"]').click();
    await page.mouse.move(at[0][0], at[0][1]);
    await page.mouse.down();
    await page.mouse.move(at[1][0], at[1][1], { steps: 12 });
    await page.mouse.up();
    await expect.poll(async () => page.evaluate(() => (window as unknown as Win).__caldera.orders), { timeout: 10_000 }).toBeGreaterThanOrEqual(1);
    const prepare = await sampleIntervals(page);
    report('4x preparation with orders', prepare);
    expect(percentile(prepare, 95)).toBeLessThanOrEqual(P95_LIMIT_MS);
  });
});
