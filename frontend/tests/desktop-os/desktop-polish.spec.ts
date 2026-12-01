import { test, expect } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { E2E } from '../helpers/e2e-env';

// The plain-ESM mocks shared with the demo recorder (a real import(), not the test runner's require).
const esmImport = new Function('u', 'return import(u)') as (u: string) => Promise<{ installMocks: (page: unknown) => Promise<void> }>;
const mocks = () => esmImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

/**
 * Desktop mode polish pass (docs/desktop-os/design-polish.md): the strict widget grid, Launchpad rows,
 * minimise into the dock and back, the look preferences and reduced motion. Every `/api/**` call is
 * mocked (fixtures.mjs), so it needs only `next dev` (or `next start`) on E2E_WEB_URL.
 *   E2E_WEB_URL=http://localhost:3000 npx playwright test tests/desktop-os/desktop-polish.spec.ts --trace off
 */
test.use({
  viewport: { width: 1440, height: 900 },
  ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
});

const open = async (page: import('@playwright/test').Page) => {
  await page.goto(`${E2E.webBase}/dashboard`);
  await expect(page.getByTestId('desktop-agent')).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(800);
};

test.describe('desktop polish', () => {
  test.beforeEach(async ({ page }) => {
    await (await mocks()).installMocks(page);
  });

  test('widgets sit on whole pixels and stay clear of the dock', async ({ page }) => {
    await open(page);
    const boxes = await page.locator('[data-widget]').evaluateAll((els) =>
      els.map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      }),
    );
    expect(boxes.length).toBeGreaterThanOrEqual(6);
    for (const b of boxes) expect(Number.isInteger(b.x) && Number.isInteger(b.y)).toBe(true);
    const dockTop = (await page.locator('.vq-dock').boundingBox())!.y;
    expect(Math.max(...boxes.map((b) => b.y + b.h))).toBeLessThanOrEqual(dockTop - 16);
  });

  test('spacing: at least the 24 px safe gap under the menu bar on the desktop, employee desktop and Launchpad', async ({ page }) => {
    await open(page);
    // No top bar on the desktop any more (its items live in the bottom-left tray): the gap is from the screen top.
    const barBottom = async () => 0;
    const bar = await barBottom();
    const firstWidget = Math.min(...(await page.locator('[data-widget]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top))));
    expect(firstWidget - bar).toBeGreaterThanOrEqual(24);
    // an AI employee's desktop
    await page.locator('[data-testid^="employee-dock-"]').first().click();
    await page.waitForTimeout(1200);
    const empTop = await page.locator('.vq-de-desk__inner').first().evaluate((el) => {
      const kids = Array.from(el.querySelectorAll('*')) as HTMLElement[];
      const r = el.getBoundingClientRect();
      return Math.min(...kids.map((k) => k.getBoundingClientRect()).filter((b) => b.width && b.height && b.left >= 0 && b.right <= innerWidth).map((b) => b.top), r.top);
    });
    expect(empTop - bar).toBeGreaterThanOrEqual(24);
    await page.keyboard.press('Control+ArrowLeft');
    await page.waitForTimeout(800);
    // Launchpad: the search field
    await page.keyboard.press('F4');
    await expect(page.locator('.vq-launchpad__search')).toBeVisible();
    const lp = (await page.locator('.vq-launchpad__search').boundingBox())!.y;
    expect(lp - bar).toBeGreaterThanOrEqual(24);
  });

  test('Launchpad: every label gets the same two-line box, no stray badges', async ({ page }) => {
    await open(page);
    await page.keyboard.press('F4');
    await expect(page.locator('.vq-launch').first()).toBeVisible();
    const heights = await page.locator('.vq-launch__label').evaluateAll((els) => els.map((el) => (el as HTMLElement).offsetHeight));
    expect(new Set(heights).size).toBe(1);
    await expect(page.locator('.vq-launch__pin')).toHaveCount(0);
  });

  test('minimise goes into the dock and the dock icon brings the window back', async ({ page }) => {
    await open(page);
    await page.locator('[data-dock-app="leads"] .vq-dock__btn').click();
    const win = page.getByTestId('app-window');
    await expect(win).toBeVisible();
    await page.waitForTimeout(1500);
    await page.getByTestId('window-minimize').click();
    await expect(win).toHaveAttribute('data-minimized', 'true', { timeout: 10_000 });
    await expect(win).toHaveAttribute('data-minimize-effect', /genie|scale/);
    // still running: its dot stays in the dock
    await expect(page.locator('[data-dock-app="leads"] .vq-dock__dot')).toBeVisible();
    await page.locator('[data-dock-app="leads"] .vq-dock__btn').click();
    await expect(win).not.toHaveAttribute('data-minimized', 'true');
    await expect(win).not.toHaveAttribute('data-hidden', 'true', { timeout: 10_000 });
  });

  test('the Scale effect and the wallpaper / appearance preferences apply', async ({ page }) => {
    await page.addInitScript(() =>
      {
        localStorage.setItem('vq.desktop.look.user-owner-1', JSON.stringify({ wallpaper: 'makrana', appearance: 'auto' }));
        localStorage.setItem('vq.desktop.fx.minimize', 'scale');
      },
    );
    await open(page);
    const desk = page.locator('.vq-desk');
    await expect(desk).toHaveAttribute('data-wallpaper', 'makrana');
    await expect(desk).toHaveAttribute('data-appearance', 'light');
    await page.locator('[data-dock-app="leads"] .vq-dock__btn').click();
    await page.waitForTimeout(1200);
    await page.getByTestId('window-minimize').click();
    await expect(page.getByTestId('app-window')).toHaveAttribute('data-minimize-effect', 'scale', { timeout: 10_000 });
  });

  test('reduced motion: minimise is a fade', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    await page.locator('[data-dock-app="leads"] .vq-dock__btn').click();
    await page.waitForTimeout(1200);
    await page.getByTestId('window-minimize').click();
    await expect(page.getByTestId('app-window')).toHaveAttribute('data-minimize-effect', 'fade', { timeout: 10_000 });
  });
});
