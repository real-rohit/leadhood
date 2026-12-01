import { expect, test } from '@playwright/test';

/**
 * The agent robot story (`/dev/agent-robot`, no API calls): every mood, sizes, the AI employee
 * family and a chat sample, in light and dark; and the mini robot docking in on scroll.
 * Needs `next dev` on E2E_WEB_URL (http://localhost:3000). Images land in test-results/desktop-os/.
 */
const OUT = 'test-results/desktop-os';

test.use({ viewport: { width: 1440, height: 1000 } });

test.describe('agent robot story', () => {
  test('every mood and every employee variant renders in light and dark', async ({ page }) => {
    await page.goto('/dev/agent-robot');
    await expect(page.getByTestId('robot-story')).toBeVisible({ timeout: 120_000 });
    for (const scheme of ['light', 'dark']) {
      for (const mood of ['idle', 'listening', 'thinking', 'working', 'speaking', 'success', 'alert', 'sleep']) {
        await expect(page.getByTestId(`robot-mood-${scheme}-${mood}`).locator(`svg.vq-face[data-mood="${mood}"]`)).toBeVisible();
      }
      await expect(page.getByTestId(`robot-panel-${scheme}`).locator('[data-testid^="robot-employee-"]')).toHaveCount(6);
    }
    // The working robot shows its progress ring; employees differ in antenna by their id.
    await expect(page.getByTestId('robot-mood-light-working').getByTestId('face-progress')).toBeAttached();
    const antennas = await page.getByTestId('robot-panel-light').locator('[data-testid^="robot-employee-"] svg').evaluateAll((els) => els.map((e) => e.getAttribute('data-antenna')));
    expect(new Set(antennas).size).toBeGreaterThan(1);
    await page.waitForTimeout(600);
    await page.getByTestId('robot-panel-light').screenshot({ path: `${OUT}/robot-light.png` });
    await page.getByTestId('robot-panel-dark').screenshot({ path: `${OUT}/robot-dark.png` });
  });

  test('the mini robot docks in when the big one scrolls away', async ({ page }) => {
    await page.goto('/dev/agent-robot');
    await expect(page.getByTestId('agent-face')).toBeInViewport({ timeout: 120_000 });
    await expect(page.getByTestId('agent-mini')).toHaveCount(0);
    await page.mouse.wheel(0, 4000);
    await expect(page.getByTestId('agent-mini')).toBeVisible();
    await page.getByTestId('agent-mini-button').click();
    await expect(page.getByTestId('agent-face')).toBeInViewport();
  });
});
