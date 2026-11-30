import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

/** The shell mocks are plain ESM shared with record-demo.mjs; load them with a real import(). */
const nativeImport = new Function('url', 'return import(url)') as (url: string) => Promise<{ installMocks: (page: Page) => Promise<void> }>;
const loadMocks = () => nativeImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

/**
 * Widget spacing inside the real Desktop shell (menu bar, AI-employee strip, dock), API mocked.
 * Needs `next dev` on E2E_WEB_URL (http://localhost:3000):
 *   PW_CHROMIUM_PATH=/opt/pw-browsers/chromium npx playwright test tests/desktop-os/widgets.shell.spec.ts --trace off
 * One rhythm on every side: at least MIN px between the widgets and the menu bar, the strip and
 * the dock, at a roomy and a short laptop screen.
 */
const MIN = 24;
const OUT = 'test-results/desktop-os';

test.use({
  ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
});

async function rect(page: Page, selector: string) {
  const box = await page.locator(selector).first().boundingBox();
  expect(box, selector).not.toBeNull();
  return box!;
}

// Laptop width the owner uses: the default desktop (daily-work widgets) stays centred and clear
// of the dock and the bottom-left tray.
test('default widgets at 1177 px: centred, clear of the dock and the tray', async ({ page }) => {
  test.setTimeout(300_000);
  const viewport = { width: 1177, height: 800 };
  await page.setViewportSize(viewport);
  const { installMocks } = await loadMocks();
  await installMocks(page);
  await page.goto('/dashboard', { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.waitForSelector('[data-widget="unreadChats"]', { timeout: 240_000 });
  await page.waitForTimeout(1200);
  const widgets = await page.locator('[data-widget]').evaluateAll((els) =>
    els.map((e) => {
      const r = e.getBoundingClientRect();
      return { top: r.top, left: r.left, right: r.right, bottom: r.bottom };
    }),
  );
  const left = Math.min(...widgets.map((w) => w.left));
  const right = Math.max(...widgets.map((w) => w.right));
  const grid = await rect(page, '[data-testid="desktop-widgets"]');
  // Centred inside the widget area (within a couple of px). The area is the box minus its padding:
  // the left padding keeps clear of the AI-employee strip, so it is wider than the right one.
  const pad = await page.locator('[data-testid="desktop-widgets"]').evaluate((el) => {
    const cs = getComputedStyle(el);
    return { left: parseFloat(cs.paddingLeft), right: parseFloat(cs.paddingRight) };
  });
  const areaLeft = grid.x + pad.left;
  const areaRight = grid.x + grid.width - pad.right;
  expect(Math.abs(left - areaLeft - (areaRight - right)), 'grid centred').toBeLessThan(3);
  const overlaps = (a: { top: number; left: number; right: number; bottom: number }, b: { x: number; y: number; width: number; height: number }) =>
    a.left < b.x + b.width && a.right > b.x && a.top < b.y + b.height && a.bottom > b.y;
  const dock = await rect(page, '.vq-dock');
  const tray = await rect(page, '[data-testid="desktop-tray"]');
  for (const w of widgets.filter((w) => w.bottom <= dock.y + dock.height)) {
    expect(overlaps(w, dock), 'widget under the dock').toBe(false);
    expect(overlaps(w, tray), 'widget under the tray').toBe(false);
  }
  await page.screenshot({ path: `${OUT}/shell-1177x800.png` });
});

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
]) {
  test(`safe areas around the widgets at ${viewport.width}×${viewport.height}`, async ({ page }) => {
    test.setTimeout(300_000);
    await page.setViewportSize(viewport);
    const { installMocks } = await loadMocks();
    await installMocks(page);
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded', timeout: 240_000 });
    await page.waitForSelector('[data-widget]', { timeout: 240_000 });
    await page.waitForTimeout(1200);

    const widgets = await page.locator('[data-widget]').evaluateAll((els) =>
      els.map((e) => {
        const r = e.getBoundingClientRect();
        return { top: r.top, left: r.left, right: r.right, bottom: r.bottom };
      }),
    );
    const top = Math.min(...widgets.map((w) => w.top));
    const left = Math.min(...widgets.map((w) => w.left));
    const right = Math.max(...widgets.map((w) => w.right));

    const menubar = await rect(page, '.vq-menubar-slot');
    const strip = await rect(page, '.vq-side-slot > *');
    const dock = await rect(page, '.vq-dock');

    expect(top - (menubar.y + menubar.height), 'gap under the menu bar').toBeGreaterThanOrEqual(MIN);
    expect(left - (strip.x + strip.width), 'gap beside the AI-employee strip').toBeGreaterThanOrEqual(MIN);
    expect(viewport.width - right, 'gap at the right edge').toBeGreaterThanOrEqual(MIN);
    // Widgets that fit above the dock keep the rhythm; the rest scroll (never under the dock at rest).
    const above = widgets.filter((w) => w.bottom <= dock.y);
    expect(above.length).toBeGreaterThan(0);
    const lowest = Math.max(...above.map((w) => w.bottom));
    expect(dock.y - lowest, 'gap above the dock').toBeGreaterThanOrEqual(MIN);

    await page.screenshot({ path: `${OUT}/shell-${viewport.width}x${viewport.height}.png` });

    // Edit mode: the toolbar sits 12px under the menu bar, and the widgets keep >= 16px below it.
    await page.locator('[data-widget="clock"]').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Edit widgets' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.waitForTimeout(900);
    const bar = await rect(page, '[data-testid="widgets-add"]');
    const editTop = Math.min(
      ...(await page.locator('[data-widget]').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().top))),
    );
    expect(bar.y - (menubar.y + menubar.height), 'toolbar under the menu bar').toBeGreaterThanOrEqual(10);
    expect(editTop - (bar.y + bar.height), 'widgets under the toolbar').toBeGreaterThanOrEqual(16);
  });
}
