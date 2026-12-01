#!/usr/bin/env node
// Liquid Glass close-ups over the live Fluid wallpaper: dock, Quick settings, the agent composer and
// a tray menu, in the default light look and the dark one (1440×900 @2x).
//
//   cd frontend && npx next dev --webpack -p 3000     (another terminal)
//   node tests/desktop-os/glass-shots.mjs             → docs/desktop-os/media/glass/*.png
// Then quantise: pngquant --force --skip-if-larger --ext .png --quality 70-90 docs/desktop-os/media/glass/*.png
import { createRequire } from 'node:module';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMocks } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.MEDIA_DIR || resolve(HERE, '../../../docs/desktop-os/media/glass');
const BASE = process.env.WEB_URL || 'http://localhost:3000';
const VIEW = { width: 1440, height: 900 };
const PW_CHROME = process.env.PW_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const LOOK = 'vq.desktop.look.user-owner-1';
const wait = (page, ms) => page.waitForTimeout(ms);

/** A close-up: the element's box plus a margin of wallpaper, inside the viewport. */
async function clipOf(page, selector, pad = 40) {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`no box for ${selector}`);
  const x = Math.max(0, b.x - pad);
  const y = Math.max(0, b.y - pad);
  return { x, y, width: Math.min(VIEW.width - x, b.width + pad * 2), height: Math.min(VIEW.height - y, b.height + pad * 2) };
}

async function run(browser, appearance) {
  const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await installMocks(page);
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [LOOK, JSON.stringify({ wallpaper: 'fluid', appearance })]);
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.waitForSelector('[data-testid="desktop-agent"]', { timeout: 180_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.mouse.move(VIEW.width / 2, 300);
  await wait(page, 2500);
  const lens = await page.evaluate(() => document.documentElement.hasAttribute('data-vq-lens'));
  const shot = (name, clip) => page.screenshot({ path: join(OUT, `${appearance}-${name}.png`), clip });

  await shot('desk');
  await shot('dock', await clipOf(page, '.vq-dock-wrap .vq-dock', 48));
  await shot('composer', await clipOf(page, '.vq-composer2', 48));

  await page.getByTestId('menubar-control-center').click();
  await wait(page, 900);
  await shot('quick-settings', await clipOf(page, '[data-testid="control-center"]', 40));
  await page.keyboard.press('Escape');
  await wait(page, 600);

  await page.getByTestId('tray-brand').click();
  await wait(page, 500);
  await shot('menu', await clipOf(page, '[role="menu"]', 40));
  await page.keyboard.press('Escape');
  await wait(page, 300);
  await ctx.close();
  return lens;
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: PW_CHROME });
  for (const appearance of ['light', 'dark']) {
    const lens = await run(browser, appearance);
    console.log(`${appearance}: done (lens ${lens ? 'on' : 'off'})`);
  }
  await browser.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
