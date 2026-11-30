import { test, expect, type Locator, type Page } from '@playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { E2E } from '../helpers/e2e-env';

// The plain-ESM mocks shared with the demo recorder (a real import(), not the test runner's require).
const esmImport = new Function('u', 'return import(u)') as (u: string) => Promise<{ installMocks: (page: unknown) => Promise<void> }>;
const mocks = () => esmImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

/**
 * One stacking scale (src/theme/layers.ts): menus, selects, popovers and tooltips always open on
 * top of the desktop — over the app window, the dock, the Launchpad and over modals — and the
 * tray's panels rise over the Launchpad. Each check asks the browser which element is really on
 * top (document.elementFromPoint) at several points of the open dropdown.
 * Every `/api/**` call is mocked (fixtures.mjs), so it needs only `next dev` on E2E_WEB_URL:
 *   E2E_WEB_URL=http://localhost:3000 npx playwright test tests/desktop-os/layering.spec.ts --trace off
 */
test.use({
  viewport: { width: 1440, height: 900 },
  ...(process.env.PW_CHROMIUM_PATH ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } } : {}),
});
test.setTimeout(240_000);

/** No Next.js dev-tools badge over the tab bar, and no hot reload halfway through a check. */
const quietDevServer = async (page: Page) => {
  // A shared `next dev` recompiles while other work saves files; its hot reload must not reload
  // this page halfway through a check.
  await page.route(/webpack-hmr|turbopack-hmr/, (r) => r.abort());
  await page.addInitScript(() => {
    const hide = () => {
      const st = document.createElement('style');
      st.textContent = 'nextjs-portal { display: none !important; }';
      document.head.appendChild(st);
    };
    if (document.head) hide();
    else document.addEventListener('DOMContentLoaded', hide);
  });
};

const open = async (page: Page) => {
  await quietDevServer(page);
  await page.goto(`${E2E.webBase}/dashboard`);
  await expect(page.getByTestId('desktop-agent')).toBeVisible({ timeout: 90_000 });
  await page.waitForTimeout(800);
};

/** Open an app window from the dock (the first click can land before hydration). */
const openWindow = async (page: Page, app: string) => {
  await expect(async () => {
    await page.locator(`[data-dock-app='${app}'] .vq-dock__btn`).click();
    await expect(page.getByTestId('app-window')).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 30_000 });
};

/**
 * Every probe point inside the element hits the element itself (or its children). Pointer
 * events are switched on for the check only: tooltips and some dropdowns ignore the mouse.
 */
async function expectOnTop(target: Locator, label: string) {
  await expect(target).toBeVisible();
  // let the open animation settle (a scaling panel's box is not where it ends up)
  await target.page().waitForTimeout(500);
  const misses = await target.evaluate((el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    const pe = el.style.pointerEvents;
    el.style.pointerEvents = 'auto';
    // 14 px in from the edges: clear of rounded corners.
    const xs = [r.left + 14, r.left + r.width / 2, r.right - 14];
    const ys = [r.top + 14, r.top + r.height / 2, r.bottom - 14];
    const out: string[] = [];
    for (const x of xs)
      for (const y of ys) {
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
        const hit = document.elementFromPoint(x, y);
        if (!hit || !el.contains(hit)) out.push(`(${Math.round(x)},${Math.round(y)}) → ${hit ? `${hit.tagName}.${String((hit as HTMLElement).className).slice(0, 60)}` : 'nothing'}`);
      }
    el.style.pointerEvents = pe;
    return out;
  });
  expect(misses, `${label} is covered at: ${misses.join('; ')}`).toEqual([]);
}

const zOf = (l: Locator) => l.evaluate((el) => Number(getComputedStyle(el).zIndex) || 0);
const dropdown = (page: Page) => page.locator('.mantine-Combobox-dropdown:visible, .mantine-Popover-dropdown:visible, .mantine-Menu-dropdown:visible').last();

test.describe('desktop layering', () => {
  test.beforeEach(async ({ page }) => {
    await (await mocks()).installMocks(page);
  });

  test('the scale is on :root and Mantine reads it', async ({ page }) => {
    await open(page);
    const vars = await page.evaluate(() => {
      const s = getComputedStyle(document.documentElement);
      const v = (n: string) => Number(s.getPropertyValue(n));
      return { windows: v('--vq-z-windows'), dock: v('--vq-z-dock'), launchpad: v('--vq-z-launchpad'), modal: v('--vq-z-modal'), floating: v('--vq-z-floating'), toast: v('--vq-z-toast'), coach: v('--vq-z-coach'), mantineModal: v('--mantine-z-index-modal'), mantinePopover: v('--mantine-z-index-popover') };
    });
    expect(vars.windows).toBeLessThan(vars.dock);
    expect(Math.max(vars.windows, vars.dock, vars.launchpad)).toBeLessThan(vars.modal);
    expect(vars.modal).toBeLessThan(vars.floating);
    expect(vars.floating).toBeLessThan(vars.toast);
    expect(vars.toast).toBeLessThan(vars.coach);
    expect(vars.mantineModal).toBe(vars.modal);
    expect(vars.mantinePopover).toBe(vars.floating);
    // the window stays a low stacking context even while focused
    await openWindow(page, 'leads');
    expect(await zOf(page.getByTestId('app-window'))).toBe(vars.windows);
  });

  test('a Select inside a window opens on top of the window and the dock', async ({ page }) => {
    await open(page);
    await openWindow(page, 'leads');
    const win = page.getByTestId('app-window');
    // 'Sort leads' sits at the bottom of the window, right above the dock: its list overlaps both.
    const sort = win.getByRole('textbox', { name: 'Sort Leads' }).or(win.getByLabel('Sort Leads')).first();
    await expect(sort).toBeVisible({ timeout: 120_000 });
    await expect(async () => {
      await sort.click();
      await expect(dropdown(page)).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 20_000 });
    const dd = dropdown(page);
    await expectOnTop(dd, 'Select dropdown in a window');
    expect(await zOf(dd)).toBeGreaterThan(await zOf(win));
    await page.screenshot({ path: test.info().outputPath('select-in-window.png') });
  });

  test('a menu opened on the Launchpad sits over the Launchpad and the window under it', async ({ page }) => {
    await open(page);
    await openWindow(page, 'leads');
    await page.keyboard.press('F4');
    await expect(page.locator('.vq-launch').first()).toBeVisible();
    await page.locator('.vq-launch').first().click({ button: 'right' });
    const menu = page.locator('.mantine-Menu-dropdown:visible').last();
    await expectOnTop(menu, 'Launchpad app menu');
    await page.screenshot({ path: test.info().outputPath('launchpad-menu.png') });
  });

  test('a Select inside a modal (Customize desktop) opens over the modal and the window', async ({ page }) => {
    await open(page);
    await openWindow(page, 'leads');
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vq-desktop:customize', { detail: {} })));
    const modal = page.locator('.mantine-Modal-content:visible');
    await expect(modal).toBeVisible();
    await expectOnTop(modal, 'Customize modal');
    // the first tab with a Select
    const tabs = modal.getByRole('tab');
    let opened = false;
    for (let i = 0; i < (await tabs.count()) && !opened; i++) {
      await tabs.nth(i).click();
      const select = modal.locator('input[aria-haspopup="listbox"]').first();
      if (await select.isVisible().catch(() => false)) {
        await select.click();
        opened = await dropdown(page).isVisible({ timeout: 3000 }).catch(() => false);
      }
    }
    expect(opened, 'a Select in Customize desktop opened').toBe(true);
    await expectOnTop(dropdown(page), 'Select dropdown in a modal');
    expect(await zOf(dropdown(page))).toBeGreaterThan(await zOf(page.locator('.mantine-Modal-inner:visible').last()));
  });

  test('the tray Control Center opens over the Launchpad and the dock', async ({ page }) => {
    await open(page);
    await page.keyboard.press('F4');
    await expect(page.locator('.vq-launch').first()).toBeVisible();
    await page.getByTestId('menubar-control-center').click();
    await expectOnTop(page.getByTestId('control-center'), 'Control Center');
  });

  test('a tooltip inside a modal shows over the modal', async ({ page }) => {
    // Before the scale: Customize desktop sat at 400 and tooltips at 300, so they hid behind it.
    await open(page);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vq-desktop:customize', { detail: { tab: 'look' } })));
    const swatch = page.locator('.vq-cz__swatch').nth(2);
    await expect(async () => {
      await page.mouse.move(5, 5);
      await swatch.hover();
      await expect(page.locator('.mantine-Tooltip-tooltip:visible').last()).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await expectOnTop(page.locator('.mantine-Tooltip-tooltip:visible').last(), 'Tooltip in Customize desktop');
  });

  test('phone: the Launchpad opens over an open app', async ({ page }) => {
    // Before the scale: the phone Launchpad sat at 65, under the full-screen window's 70.
    await page.setViewportSize({ width: 390, height: 844 });
    await quietDevServer(page);
    await page.goto(`${E2E.webBase}/dashboard`);
    const tabs = page.getByTestId('mobile-tabbar').locator('.vq-tab');
    await expect(tabs.first()).toBeVisible({ timeout: 90_000 });
    await expect(async () => {
      await tabs.first().click();
      await expect(page.getByTestId('app-window')).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30_000 });
    await expect(async () => {
      await tabs.nth(3).click();
      await expect(page.locator('.vq-launch').first()).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 20_000 });
    await expectOnTop(page.locator('.vq-launch').first(), 'Launchpad app over the window');
  });
});
