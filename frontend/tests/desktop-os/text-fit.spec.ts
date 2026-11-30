import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../helpers/e2e-env';

/**
 * No word on the Desktop is ever cut (owner, 2026-11-17): no "…", no clipped line, no text outside
 * its card, window or panel. Walks every viewport the owner named (4K and 2560×1440, then 1920×1080 down to a 360 px
 * phone): the default desktop, Launchpad, Quick settings, Notification Center, the desk drawer,
 * and every widget kind at every size. Needs `next dev` on E2E_WEB_URL (mocked API).
 * Screenshots of the same walk: tests/desktop-os/text-fit-shots.mjs.
 */
type Cut = { where: string; text: string; how: string };
type Vp = { name: string; width: number; height: number; phone?: boolean; touch?: boolean };
type Helpers = {
  installMocks: (page: Page, opts?: { desktop?: boolean; desks?: boolean }) => Promise<void>;
  ORG_ID: string;
  USER_ID: string;
  findCutText: (page: Page, scope?: string, opts?: { skip?: string }) => Promise<Cut[]>;
  widgetMatrix: (size: string) => unknown;
};
// plain ESM helpers shared with the screenshot scripts (fixtures.mjs, text-fit.mjs)
const nativeImport = new Function('u', 'return import(u)') as (u: string) => Promise<Record<string, unknown>>;
const helpers = async (): Promise<Helpers> => {
  const [f, t] = await Promise.all([nativeImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href), nativeImport(pathToFileURL(resolve(__dirname, 'text-fit.mjs')).href)]);
  return { ...f, ...t } as unknown as Helpers;
};

/** Same list as text-fit.mjs VIEWPORTS (needed when the tests are declared). */
const VIEWPORTS: Vp[] = [
  { name: '3840x2160', width: 3840, height: 2160 },
  { name: '2560x1440', width: 2560, height: 1440 },
  { name: '1920x1080', width: 1920, height: 1080 },
  { name: '1440x900', width: 1440, height: 900 },
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1024x768', width: 1024, height: 768 },
  { name: 'tablet-768x1024', width: 768, height: 1024, touch: true },
  { name: 'phone-390x844', width: 390, height: 844, phone: true },
  { name: 'phone-360x740', width: 360, height: 740, phone: true },
];
const WIDGET_SIZES = ['small', 'medium', 'large', 'xlarge'];

test.describe.configure({ timeout: 300_000 });

async function open(page: Page, widgets?: unknown) {
  const { installMocks, ORG_ID, USER_ID } = await helpers();
  await installMocks(page, { desktop: true, desks: true });
  await page.addInitScript(
    ([uid, org, saved]) => {
      if (saved) window.localStorage.setItem(`vq.desktop.widgets.v2:${org}:${uid}`, saved);
    },
    [USER_ID, ORG_ID, widgets ? JSON.stringify(widgets) : null] as const,
  );
  await page.goto(`${E2E.webBase}/dashboard`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.vq-desk', { timeout: 180_000 });
  await page.waitForTimeout(2000);
}

const report = (cuts: Cut[]) => cuts.map((c) => `${c.where}: "${c.text}" (${c.how})`).join('\n');

for (const vp of VIEWPORTS) {
  test.describe(`text fit at ${vp.name}`, () => {
    test.use({
      viewport: { width: vp.width, height: vp.height },
      ...(vp.phone || vp.touch ? { hasTouch: true } : {}),
      ...(vp.phone ? { isMobile: true } : {}),
    });

    test('desktop, Launchpad and panels show every word whole', async ({ page }) => {
      const { findCutText } = await helpers();
      await open(page);
      const cuts: Cut[] = [];
      const check = async (screen: string) => {
        for (const c of await findCutText(page, '.vq-desk', { skip: '.vq-window__body' })) cuts.push({ ...c, where: `${screen} ${c.where}` });
      };
      await check('home');
      const phoneUi = (await page.getByTestId('mobile-tabbar').count()) > 0;
      await (phoneUi ? page.locator('[data-testid="mobile-tabbar"] .vq-tab').nth(3) : page.locator('[data-dock-app="launchpad"]').first()).click();
      await page.waitForTimeout(1000);
      await check('launchpad');
      await page.keyboard.press('Escape');
      await page.waitForTimeout(500);
      for (const [id, screen] of [
        ['menubar-control-center', 'control-center'],
        ['menubar-clock', 'notifications'],
      ] as const) {
        const btn = page.getByTestId(id).first();
        if (!(await btn.count()) || !(await btn.isVisible())) continue;
        await btn.click();
        await page.waitForTimeout(800);
        await check(screen);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      }
      if (!phoneUi) {
        await page.mouse.click(vp.width / 2, vp.height - 200);
        await page.keyboard.press('Control+ArrowDown');
        await page.waitForTimeout(1000);
        await check('desk-drawer');
      }
      expect(cuts, report(cuts)).toEqual([]);
    });

    test('every widget kind at every size shows every word whole', async ({ page }) => {
      const { findCutText, widgetMatrix } = await helpers();
      const cuts: Cut[] = [];
      for (const size of WIDGET_SIZES) {
        await open(page, widgetMatrix(size));
        await expect(page.locator('[data-widget]').first()).toBeVisible();
        await page.waitForTimeout(1200);
        for (const c of await findCutText(page, '[data-widget]')) cuts.push({ ...c, where: `${size} ${c.where}` });
      }
      expect(cuts, report(cuts)).toEqual([]);
    });
  });
}
