import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect, type Page } from '@playwright/test';
import { E2E } from '../helpers/e2e-env';

/**
 * Desktop OS menu bar on its fixture page (/dev/desktop-os-menubar). Every `/api/**` call is
 * served from tests/desktop-os/fixtures/menubar, so it needs only `next dev`, no backend.
 * Screenshots go to docs/desktop-os/media/menubar/.
 */
const FIX = resolve(__dirname, 'fixtures/menubar');
const MEDIA = resolve(__dirname, '../../../docs/desktop-os/media/menubar');
const fixture = (name: string) => readFileSync(resolve(FIX, `${name}.json`), 'utf8');
const URL = `${E2E.webBase}/dev/desktop-os-menubar`;

const ROUTES: Array<[RegExp, string]> = [
  [/\/api\/auth\/me(\?|$)/, 'auth-me'],
  [/\/api\/auth\/organizations(\?|$)/, 'organizations'],
  [/\/api\/ai\/credits(\?|$)/, 'ai-credits'],
  [/\/api\/assistant\/status(\?|$)/, 'assistant-status'],
  [/\/api\/assistant\/today-line(\?|$)/, 'today-line'],
  [/\/api\/organizations\/[^/]+\/whatsapp-instances(\?|$)/, 'whatsapp-instances'],
  [/\/api\/notifications(\?|$)/, 'notifications'],
  [/\/api\/analytics\/summary(\?|$)/, 'analytics-summary'],
  [/\/api\/app-language(\?|$)/, 'app-language'],
];

/** The first click can land before hydration: retry until the panel is open. */
async function openPanel(page: Page, button: string, panel: string) {
  await expect(async () => {
    if (!(await page.getByTestId(panel).isVisible())) await page.getByTestId(button).click();
    await expect(page.getByTestId(panel)).toBeVisible({ timeout: 1000 });
  }).toPass();
}

async function mockApi(page: Page) {
  await page.route('**/api/**', async (route) => {
    const url = route.request().url();
    const hit = ROUTES.find(([re]) => re.test(url));
    await route.fulfill({ status: 200, contentType: 'application/json', body: hit ? fixture(hit[1]) : '{}' });
  });
  // No live socket in the fixture.
  await page.route('**/socket.io/**', (route) => route.abort());
  await page.addInitScript(() => {
    localStorage.setItem('accessToken', 'fixture-token');
    localStorage.setItem('refreshToken', 'fixture-token');
    localStorage.setItem('organizationId', 'org-demo');
    localStorage.removeItem('vq.desktop.menubar.prefs');
  });
}

test.describe('Desktop OS menu bar', () => {
  // Screenshots are for people: sharp at 2x.
  test.use({ deviceScaleFactor: 2 });

  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockApi(page);
    await page.goto(`${URL}?working=1`);
    await expect(page.getByTestId('desktop-menubar')).toBeVisible();
  });

  test('bar is 28 px with the status items', async ({ page }) => {
    const box = await page.getByTestId('desktop-menubar').boundingBox();
    expect(Math.round(box!.height)).toBe(28);
    await expect(page.getByRole('menubar')).toBeVisible();
    await expect(page.getByTestId('menubar-app-name')).toHaveText('Desktop');
    await expect(page.getByTestId('menubar-whatsapp')).toContainText('2/3');
    await expect(page.getByTestId('menubar-credits')).toBeVisible();
    await expect(page.getByTestId('menubar-agent').locator('[data-state="working"]')).toBeVisible();
    // Status items keep one rhythm: every target is 22 px tall and at least 28 px wide.
    for (const id of ['menubar-agent', 'menubar-credits', 'menubar-whatsapp', 'menubar-language', 'menubar-search', 'menubar-control-center']) {
      const b = await page.getByTestId(id).boundingBox();
      expect(Math.round(b!.height)).toBe(22);
      expect(b!.width).toBeGreaterThanOrEqual(28);
    }
    await page.screenshot({ path: resolve(MEDIA, 'menubar-closed.png'), clip: { x: 0, y: 0, width: 1440, height: 260 } });
  });

  test('menus open on click, switch on hover, and follow the keyboard', async ({ page }) => {
    await page.getByTestId('menubar-trigger-brand').click();
    await expect(page.getByTestId('menubar-menu-brand')).toBeVisible();
    // Hover-switch while a menu is open.
    await page.getByTestId('menubar-trigger-go').hover();
    await expect(page.getByTestId('menubar-menu-go')).toBeVisible();
    await expect(page.getByTestId('menubar-menu-brand')).toHaveCount(0);
    // Arrows move inside and across menus; Esc closes.
    await page.keyboard.press('ArrowDown');
    await expect(page.getByTestId('menubar-item-agent')).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('menubar-menu-help')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('menubar-menu-help')).toHaveCount(0);
    await expect(page.getByTestId('menubar-trigger-help')).toBeFocused();
    // Enter on an item runs it.
    await page.getByTestId('menubar-trigger-brand').focus();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('menubar-item-about')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog', { name: 'About VentaIQ' })).toBeVisible();
  });

  test('Go menu opens an app through the desktop bus', async ({ page }) => {
    await page.evaluate(() => {
      (window as unknown as { __events: unknown[] }).__events = [];
      window.addEventListener('vq-desktop', (e) => (window as unknown as { __events: unknown[] }).__events.push((e as CustomEvent).detail));
    });
    await page.getByTestId('menubar-trigger-go').click();
    await page.getByTestId('menubar-item-app-leads').click();
    const events = await page.evaluate(() => (window as unknown as { __events: unknown[] }).__events);
    expect(events).toContainEqual({ type: 'openApp', id: 'leads' });
  });

  test('clock opens the Notification Center', async ({ page }) => {
    await openPanel(page, 'menubar-clock', 'notification-center');
    const nc = page.getByTestId('notification-center');
    await expect(page.getByTestId('cc-card-leads')).toContainText('128');
    await expect(nc).toContainText('Call Sharma Builders first');
    await expect(nc).toContainText('New lead from Instagram');
    // Let the spring settle before the picture.
    await expect(async () => {
      const b = await nc.boundingBox();
      expect(Math.round(b!.x + b!.width)).toBe(1440 - 18);
    }).toPass();
    await page.screenshot({ path: resolve(MEDIA, 'notification-center-open.png') });
    expect(Math.round((await nc.boundingBox())!.y)).toBe(28 + 8);
    await page.keyboard.press('Escape');
    await expect(nc).toHaveCount(0);
  });

  test('Control Center: module grid toggles', async ({ page }) => {
    await openPanel(page, 'menubar-control-center', 'control-center');
    const cc = page.getByTestId('control-center');
    await expect(async () => {
      const b = await cc.boundingBox();
      expect(Math.round(b!.x + b!.width)).toBe(1440 - 18);
    }).toPass();
    await page.waitForTimeout(400);
    await page.screenshot({ path: resolve(MEDIA, 'control-center-open.png') });
    // 8 px under the bar; one 64 px tile per toggle on a 2-column grid with 12 px gaps.
    expect(Math.round((await cc.boundingBox())!.y)).toBe(28 + 8);
    const tiles = await Promise.all(['cc-ai', 'cc-sounds', 'cc-dnd', 'cc-motion'].map(async (id) => (await page.getByTestId(id).boundingBox())!));
    for (const b of tiles) expect(Math.round(b.height)).toBe(64);
    expect(Math.round(tiles[0].y)).toBe(Math.round(tiles[1].y));
    expect(Math.round(tiles[2].y - (tiles[0].y + tiles[0].height))).toBe(12);
    expect(Math.round((await page.getByRole('slider', { name: 'Text size' }).boundingBox())!.height)).toBe(28);
    await page.getByTestId('cc-dnd').click();
    await expect(page.getByTestId('cc-dnd')).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByTestId('cc-motion')).toHaveAttribute('data-value', 'full');
    await page.getByTestId('cc-motion').click();
    await expect(page.getByTestId('cc-motion')).toHaveAttribute('data-value', 'less');
    await page.keyboard.press('Escape');
    await expect(cc).toHaveCount(0);
  });

  test('text size slider grows the page text and stops at the ends', async ({ page }) => {
    await openPanel(page, 'menubar-control-center', 'control-center');
    const slider = page.getByRole('slider', { name: 'Text size' });
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => page.evaluate(() => document.documentElement.style.fontSize)).toBe('110%');
    await expect(slider).toHaveAttribute('aria-valuenow', '110');
    await page.keyboard.press('End');
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuenow', '140');
    await page.keyboard.press('Home');
    await expect(slider).toHaveAttribute('aria-valuenow', '90');
  });

  test('menu closes with a fade and picks run', async ({ page }) => {
    await page.getByTestId('menubar-trigger-brand').click();
    await page.getByTestId('menubar-item-about').click();
    await expect(page.getByTestId('menubar-menu-brand')).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'About VentaIQ' })).toBeVisible();
  });

  test('text follows the wallpaper under the bar', async ({ page }) => {
    const bar = page.getByTestId('desktop-menubar');
    await expect(bar).toHaveAttribute('data-tone', 'light');
    await page.evaluate(() => {
      const wp = document.createElement('div');
      wp.dataset.wallpaperTone = 'dark';
      document.body.appendChild(wp);
      window.dispatchEvent(new Event('resize'));
    });
    await expect(bar).toHaveAttribute('data-tone', 'dark');
  });

  test('phone width is a slim status bar: time, app name, bell, Control Center', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('desktop-menubar')).toHaveAttribute('data-mobile');
    const box = await page.getByTestId('desktop-menubar').boundingBox();
    expect(Math.round(box!.height)).toBe(24);
    await expect(page.getByTestId('menubar-control-center')).toBeVisible();
    await expect(page.getByRole('menubar')).toHaveCount(0);
    await expect(page.getByTestId('menubar-clock')).toBeVisible();
    await expect(page.getByTestId('menubar-whatsapp')).toHaveCount(0);
  });
});
