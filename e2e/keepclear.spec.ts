// The Keep clear tool on a phone: reached through the dock's More, drawn with one finger as a rectangle, listed as
// in force, and lifted again with its Cancel button.
import { test, expect, type Page } from '@playwright/test';
import { flatPair } from './debug';

async function ready(page: Page): Promise<void> {
  await page.waitForFunction(() => window.__caldera !== undefined && window.__caldera.frames > 10, undefined, { timeout: 60_000 });
}

test.describe('phone, touch', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test('Keep clear is reachable from More, draws a zone with one finger, and Cancel lifts it', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/?renderer=webgl2&level=0');
    await ready(page);
    const tool = page.locator('button[data-tool="keep-clear"]');
    if (!(await tool.isVisible())) await page.locator('#more-tools').tap();
    await expect(tool).toBeVisible();
    await tool.tap();
    await expect(tool).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#rail-note')).toContainText('idle villagers must leave');

    const [a, b] = await flatPair(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: a.sx, y: a.sy }] });
    for (let k = 1; k <= 8; k++)
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: a.sx + ((b.sx - a.sx) * k) / 8, y: a.sy + ((b.sy - a.sy) * k) / 8 }],
      });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => page.evaluate(() => window.__caldera.orders)).toBe(1);
    const row = page.locator('#order-list li[data-kind="keep-clear"]');
    await expect(row).toHaveCount(1);
    await expect(row.locator('.count')).toHaveText('in force');
    expect(await page.evaluate(() => window.__caldera.spent)).toBe(0);

    const toggle = page.locator('#orders-toggle');
    if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.tap();
    await expect(row.locator('button.cancel')).toBeVisible();
    // The sheet is re-placed above the dock each frame, so on a slow runner it never reports as stable.
    await row.locator('button.cancel').tap({ force: true });
    await expect.poll(() => page.evaluate(() => window.__caldera.orders)).toBe(0);
  });
});
