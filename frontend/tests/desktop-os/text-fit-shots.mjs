#!/usr/bin/env node
// Walks the Desktop at every viewport the owner asked for and lists every cut word (text-fit.mjs),
// with a screenshot of each screen. Every widget kind is checked at every size.
//
//   cd frontend && npx next dev --webpack -p 3103          (another terminal)
//   WEB_URL=http://localhost:3103 PHASE=before node tests/desktop-os/text-fit-shots.mjs
//   → docs/design/screens/text-fit/<PHASE>/<viewport>-<screen>.png + report.json
//   ONLY=1440,phone-390 to pick viewports; SHOTS=0 for the report only.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMocks, ORG_ID, USER_ID } from './fixtures.mjs';
import { VIEWPORTS, WIDGET_SIZES, findCutText, widgetMatrix } from './text-fit.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const HERE = dirname(fileURLToPath(import.meta.url));
const PHASE = process.env.PHASE || 'after';
const OUT = resolve(HERE, '../../../docs/design/screens/text-fit', PHASE);
const BASE = process.env.WEB_URL || 'http://localhost:3000';
const SHOTS = process.env.SHOTS !== '0';
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
const PW_CHROME = process.env.PW_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const wait = (p, ms) => p.waitForTimeout(ms);

export async function openDesk(browser, vp, { widgets } = {}) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: 1,
    ...(vp.phone || vp.touch ? { hasTouch: true } : {}),
    ...(vp.phone ? { isMobile: true } : {}),
  });
  const page = await ctx.newPage();
  await installMocks(page, { desktop: true, desks: true });
  await page.addInitScript(
    ([uid, org, saved]) => {
      if (saved) window.localStorage.setItem(`vq.desktop.widgets.v2:${org}:${uid}`, saved);
    },
    [USER_ID, ORG_ID, widgets ? JSON.stringify(widgets) : null],
  );
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.waitForSelector('.vq-desk', { timeout: 180_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await wait(page, 2500);
  return { ctx, page };
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: PW_CHROME });
  const report = {};
  const note = async (page, vp, screen, scope = '.vq-desk') => {
    const cut = await findCutText(page, scope, { skip: '.vq-window__body' });
    report[`${vp.name} ${screen}`] = cut;
    if (SHOTS) await page.screenshot({ path: join(OUT, `${vp.name}-${screen}.png`), fullPage: false });
    console.log(`${vp.name} ${screen}: ${cut.length} cut`);
  };
  for (const vp of VIEWPORTS) {
    if (only && !only.some((o) => vp.name.includes(o))) continue;
    // the default desktop and its panels
    {
      const { ctx, page } = await openDesk(browser, vp);
      await note(page, vp, 'home');
      const phoneUi = (await page.getByTestId('mobile-tabbar').count()) > 0;
      const opener = phoneUi ? page.locator('[data-testid="mobile-tabbar"] .vq-tab').nth(3) : page.locator('[data-dock-app="launchpad"]').first();
      if (await opener.count()) {
        await opener.click();
        await wait(page, 1200);
        await note(page, vp, 'launchpad');
        await page.keyboard.press('Escape');
        await wait(page, 600);
      }
      for (const [id, screen] of [
        ['menubar-control-center', 'control-center'],
        ['menubar-clock', 'notifications'],
      ]) {
        const btn = page.getByTestId(id);
        if (!(await btn.count()) || !(await btn.first().isVisible())) continue;
        await btn.first().click();
        await wait(page, 900);
        await note(page, vp, screen);
        await page.keyboard.press('Escape');
        await wait(page, 600);
      }
      if (!phoneUi) {
        await page.mouse.click(vp.width / 2, vp.height - 200);
        await page.keyboard.press('Control+ArrowDown');
        await wait(page, 1100);
        await note(page, vp, 'desk-drawer');
        await page.keyboard.press('Escape');
        await wait(page, 600);
      }
      await ctx.close();
    }
    // every widget kind at every size
    for (const size of WIDGET_SIZES) {
      const { ctx, page } = await openDesk(browser, vp, { widgets: widgetMatrix(size) });
      await wait(page, 1500);
      const cut = await findCutText(page, '[data-widget]');
      report[`${vp.name} widgets-${size}`] = cut;
      if (SHOTS) {
        const surface = page.locator('.vq-surface').first();
        // the whole column of widgets, scrolled in the surface
        const h = await surface.evaluate((el) => el.scrollHeight).catch(() => 0);
        if (h) await surface.evaluate((el) => { el.style.overflow = 'visible'; el.style.height = `${el.scrollHeight}px`; });
        await page.screenshot({ path: join(OUT, `${vp.name}-widgets-${size}.png`), fullPage: true });
      }
      console.log(`${vp.name} widgets-${size}: ${cut.length} cut`);
      await ctx.close();
    }
  }
  await browser.close();
  writeFileSync(join(OUT, 'report.json'), JSON.stringify(report, null, 1));
  const total = Object.values(report).reduce((n, l) => n + l.length, 0);
  console.log(`${total} cut texts → ${join(OUT, 'report.json')}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
