#!/usr/bin/env node
// Desktop design polish: screenshots of every main Desktop screen, light and dark, 1440×900 and a
// 390×844 phone, on the Playwright mocks (no backend).
//
//   cd frontend && npx next dev --webpack -p 3103         (another terminal)
//   WEB_URL=http://localhost:3103 PHASE=after node tests/desktop-os/design-shots.mjs
//   → docs/design/screens/<PHASE>/<screen>.png      (ONLY=launchpad,window to pick some)
import { createRequire } from 'node:module';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMocks, USER_ID } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const HERE = dirname(fileURLToPath(import.meta.url));
const PHASE = process.env.PHASE || 'after';
const OUT = resolve(HERE, '../../../docs/design/screens', PHASE);
const BASE = process.env.WEB_URL || 'http://localhost:3000';
const DESK = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const PW_CHROME = process.env.PW_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const want = (name) => !only || only.some((o) => name.includes(o));
const wait = (page, ms) => page.waitForTimeout(ms);

async function open(browser, { viewport, wallpaper, appearance, phone }) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: phone ? 3 : 1,
    ...(phone ? { isMobile: true, hasTouch: true } : {}),
    reducedMotion: 'no-preference',
  });
  const page = await ctx.newPage();
  await installMocks(page, { desktop: true, desks: true });
  await page.addInitScript(
    ([uid, look]) => window.localStorage.setItem(`vq.desktop.look.${uid}`, JSON.stringify(look)),
    [USER_ID, { wallpaper, appearance }],
  );
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.waitForSelector('.vq-desk', { timeout: 180_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.mouse.move(viewport.width / 2, viewport.height / 3);
  await wait(page, 2500);
  return { ctx, page };
}

async function shotsFor(browser, tag, wallpaper, appearance) {
  const { ctx, page } = await open(browser, { viewport: DESK, wallpaper, appearance });
  const shot = async (name) => {
    if (want(name)) await page.screenshot({ path: join(OUT, `${name}-${tag}.png`) });
  };
  const esc = async () => {
    await page.keyboard.press('Escape');
    await wait(page, 600);
  };
  await shot('home');

  // dock, magnified on hover
  const dock = await page.locator('.vq-dock').first().boundingBox();
  if (dock && want('dock')) {
    await page.mouse.move(dock.x + dock.width * 0.4, dock.y + dock.height / 2, { steps: 8 });
    await wait(page, 700);
    await page.screenshot({ path: join(OUT, `dock-${tag}.png`), clip: { x: dock.x - 80, y: dock.y - 90, width: dock.width + 160, height: dock.height + 100 } });
    await page.mouse.move(DESK.width / 2, DESK.height / 3, { steps: 4 });
  }

  await page.locator('[data-dock-app="launchpad"]').first().click();
  await wait(page, 1200);
  await shot('launchpad');
  await esc();

  // an app window (Leads)
  const leads = page.locator('[data-dock-app="leads"]').first();
  if (await leads.count()) {
    await leads.click();
    await page.waitForFunction(() => (document.querySelector('.vq-window__body')?.textContent?.length ?? 0) > 200, null, { timeout: 120_000 }).catch(() => {});
    await page.mouse.move(DESK.width / 2, 200, { steps: 4 });
    await wait(page, 1500);
    await shot('window');
    await page.getByTestId('window-close').first().click();
    await wait(page, 900);
  }

  await page.getByTestId('menubar-control-center').click();
  await wait(page, 800);
  await shot('control-center');
  await esc();

  await page.getByTestId('menubar-clock').click();
  await wait(page, 900);
  await shot('notifications');
  await esc();

  // the desk drawer comes down from the top (its shortcut: Ctrl + ↓)
  if (want('desk-drawer')) {
    await page.mouse.click(DESK.width / 2, DESK.height / 2 + 300);
    await page.keyboard.press('Control+ArrowDown');
    await wait(page, 1000);
    await shot('desk-drawer');
    await esc();
  }
  await ctx.close();
}

async function phoneShots(browser, tag, wallpaper, appearance) {
  const { ctx, page } = await open(browser, { viewport: PHONE, wallpaper, appearance, phone: true });
  if (want('phone-home')) await page.screenshot({ path: join(OUT, `phone-home-${tag}.png`) });
  const apps = page.locator('[data-testid="mobile-tabbar"] .vq-tab').nth(3);
  if ((await apps.count()) && want('phone-launchpad')) {
    await apps.click();
    await wait(page, 1200);
    await page.screenshot({ path: join(OUT, `phone-launchpad-${tag}.png`) });
  }
  await ctx.close();
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: PW_CHROME, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  await shotsFor(browser, 'light', 'fluid', 'light');
  await shotsFor(browser, 'dark', 'dusk', 'dark');
  await phoneShots(browser, 'light', 'fluid', 'light');
  await phoneShots(browser, 'dark', 'dusk', 'dark');
  await browser.close();
  console.log(`screenshots in ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
