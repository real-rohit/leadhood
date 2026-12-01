#!/usr/bin/env node
// Desktop OS chrome polish: after-screenshots of the menu bar, Control Center, Notification Center,
// the AI employee side dock, an employee desktop and Spaces (1440×900 @2x + iPhone 15 Pro).
//
//   cd frontend && npx next dev --webpack -p 3000     (another terminal)
//   node tests/desktop-os/chrome-polish-shots.mjs     → docs/desktop-os/media/chrome-polish/after-*.png
import { createRequire } from 'node:module';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMocks } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../../../docs/desktop-os/media/chrome-polish');
const BASE = process.env.WEB_URL || 'http://localhost:3000';
const VIEW = { width: 1440, height: 900 };
const PW_CHROME = process.env.PW_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const wait = (page, ms) => page.waitForTimeout(ms);

async function ready(page) {
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.waitForSelector('[data-testid="desktop-agent"]', { timeout: 180_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.mouse.move(VIEW.width / 2, VIEW.height / 2 - 120);
  await wait(page, 2000);
}

async function centerOf(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const want = (name) => !only || only.some((o) => name.includes(o));

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: PW_CHROME });
  const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await installMocks(page);
  const shot = async (name) => {
    if (want(name)) await page.screenshot({ path: join(OUT, `${name}.png`) });
  };
  await ready(page);
  await shot('after-menubar');

  // A menu with its submenu (Help ▸ Do this with your AI).
  await page.getByTestId('menubar-trigger-help').click();
  await wait(page, 200);
  const sub = page.getByTestId('menubar-item-help-ai');
  if (await sub.count()) {
    await sub.hover();
    await wait(page, 250);
  }
  await shot('after-menu-open');
  await page.keyboard.press('Escape');
  await wait(page, 400);

  await page.getByTestId('menubar-control-center').click();
  await wait(page, 700);
  await shot('after-control-center');
  await page.keyboard.press('Escape');
  await wait(page, 500);

  await page.getByTestId('menubar-clock').click();
  await wait(page, 900);
  await shot('after-notification-center');
  await page.keyboard.press('Escape');
  await wait(page, 600);

  // Side dock: hover Riya (magnified + dock label).
  const riya = await centerOf(page, '[data-testid="employee-dock-emp-riya"]');
  await page.mouse.move(riya.x + 30, riya.y - 60, { steps: 4 });
  await page.mouse.move(riya.x, riya.y, { steps: 12 });
  await wait(page, 700);
  await shot('after-employee-strip');

  await page.mouse.click(riya.x, riya.y);
  await page.waitForSelector('[data-testid="spaces-hud"]');
  await wait(page, 450);
  await shot('after-spaces-indicator');
  await page.mouse.move(VIEW.width / 2, VIEW.height / 2, { steps: 6 });
  await wait(page, 2200);
  await shot('after-employee-desktop');

  const arjun = await centerOf(page, '[data-testid="employee-dock-emp-arjun"]');
  await page.mouse.click(arjun.x, arjun.y);
  await page.mouse.move(VIEW.width / 2, VIEW.height - 260, { steps: 6 });
  await wait(page, 2400);
  await shot('after-employee-waiting');
  await ctx.close();

  if (want('after-mobile')) {
    const phone = await browser.newContext({ ...devices['iPhone 15 Pro'] });
    const pp = await phone.newPage();
    await installMocks(pp);
    await ready(pp);
    await pp.screenshot({ path: join(OUT, 'after-mobile.png') });
    await phone.close();
  }
  await browser.close();
  console.log(`screenshots in ${OUT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
