#!/usr/bin/env node
// Desktop mode (beta) demo: screenshots and screen recordings against `next dev` with a mocked API.
//
//   cd frontend && npx next dev -p 3000          (another terminal)
//   node tests/desktop-os/record-demo.mjs shots   → docs/desktop-os/media/*.png (1440×900 @2x + iPhone)
//   node tests/desktop-os/record-demo.mjs video 1 → raw .webm per scene (1 dock, 2 launchpad, 3 agent, 4 widgets, 5 employees)
//   node tests/desktop-os/record-demo.mjs video all
// Convert with ffmpeg (see docs/desktop-os/plan.md). Uses the pre-installed Playwright Chromium.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMocks } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.MEDIA_DIR || resolve(HERE, '../../../docs/desktop-os/media');
const RAW = process.env.RAW_DIR || '/tmp/desktop-os-raw';
const BASE = process.env.WEB_URL || 'http://localhost:3000';
const VIEW = { width: 1440, height: 900 };
// The cloud box ships one Chromium; the project may pin another Playwright version.
const PW_CHROME = process.env.PW_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const launch = () => chromium.launch({ executablePath: PW_CHROME });
const wait = (page, ms) => page.waitForTimeout(ms);

let warmed = false;
/** next dev compiles a route on first visit: do that before recording. */
async function warm() {
  if (warmed) return;
  warmed = true;
  for (const path of ['/dashboard', '/dashboard/leads', '/dashboard/tasks', '/dashboard/settings/organization']) {
    await fetch(`${BASE}${path}`).catch(() => undefined);
  }
}

async function ready(page) {
  await warm();
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.waitForSelector('[data-testid="desktop-agent"]', { timeout: 120_000 });
  // The Next.js dev badge is not part of the product.
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.mouse.move(VIEW.width / 2, VIEW.height / 2 - 120);
  await wait(page, 1800);
}

/** Smooth, human-looking pointer glide. */
async function glide(page, x, y, steps = 30) {
  await page.mouse.move(x, y, { steps });
}

async function centerOf(page, selector) {
  const box = await page.locator(selector).first().boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Hover an element until magnification settles (icons move as they grow), then return its centre. */
async function hoverOn(page, selector, steps = 30) {
  let c = await centerOf(page, selector);
  await glide(page, c.x, c.y, steps);
  for (let i = 0; i < 3; i++) {
    await wait(page, 320);
    c = await centerOf(page, selector);
    await glide(page, c.x, c.y, 6);
  }
  return c;
}

const dockBtn = (id) => `[data-dock-app="${id}"] .vq-dock__btn`;

async function slowType(page, text, delay = 70) {
  for (const ch of text) {
    await page.keyboard.type(ch);
    await wait(page, delay);
  }
}

/* ---------------- scenes ---------------- */

async function sceneDock(page, shot) {
  const first = await centerOf(page, dockBtn('agent'));
  const last = await centerOf(page, dockBtn('settings'));
  const y = first.y + 6;
  await glide(page, first.x - 60, y - 140, 20);
  await glide(page, first.x, y, 25);
  // Sweep right, then back.
  for (let x = first.x; x <= last.x; x += 9) {
    await page.mouse.move(x, y);
    await wait(page, 16);
    if (shot && Math.abs(x - (first.x + last.x) / 2) < 5) await shot('02-dock-magnification');
  }
  for (let x = last.x; x >= first.x + 120; x -= 11) {
    await page.mouse.move(x, y);
    await wait(page, 16);
  }
  await wait(page, 300);
  // Reorder: drag Calendar left, between Inbox and Leads.
  const cal = await hoverOn(page, dockBtn('calendar'));
  const leads = await centerOf(page, dockBtn('leads'));
  await page.mouse.down();
  await glide(page, cal.x - 12, cal.y - 4, 6);
  await glide(page, leads.x - 10, cal.y - 6, 40);
  await wait(page, 450);
  await page.mouse.up();
  await wait(page, 700);
  // Remove: drag Products up and out → poof.
  const prod = await hoverOn(page, dockBtn('products'));
  await page.mouse.down();
  await glide(page, prod.x + 4, prod.y - 10, 6);
  await glide(page, prod.x + 20, prod.y - 210, 40);
  await wait(page, 600);
  await page.mouse.up();
  await wait(page, 900);
  // Settings refuses to leave: drag attempt shakes, right-click shows Remove disabled.
  const set = await hoverOn(page, dockBtn('settings'));
  await page.mouse.down();
  await glide(page, set.x + 2, set.y - 60, 15);
  await page.mouse.up();
  await wait(page, 1500);
  const set2 = await hoverOn(page, dockBtn('settings'), 6);
  await page.mouse.click(set2.x, set2.y, { button: 'right' });
  await wait(page, 900);
  if (shot) await shot('03-dock-settings-stays');
  await wait(page, 1300);
  await page.keyboard.press('Escape');
  await wait(page, 400);
  // Put Products back from the Launchpad: right-click → Keep in Dock.
  const lp = await hoverOn(page, dockBtn('launchpad'));
  await page.mouse.click(lp.x, lp.y);
  await wait(page, 900);
  const p2 = await centerOf(page, '.vq-launch[data-app="products"] .vq-icon');
  await glide(page, p2.x, p2.y, 35);
  await page.mouse.click(p2.x, p2.y, { button: 'right' });
  await wait(page, 700);
  const keep = page.getByRole('menuitem', { name: 'Keep in Dock' });
  const kb = await keep.boundingBox();
  if (kb) await glide(page, kb.x + kb.width / 2, kb.y + kb.height / 2, 15);
  await keep.click();
  await wait(page, 600);
  await page.keyboard.press('Escape');
  await wait(page, 900);
  const np = await hoverOn(page, dockBtn('products'));
  await wait(page, 1200);
  await glide(page, np.x, np.y - 200, 20);
  await wait(page, 600);
}

async function sceneLaunchpad(page, shot) {
  const lp = await hoverOn(page, dockBtn('launchpad'), 35);
  await page.mouse.click(lp.x, lp.y);
  await wait(page, 1200);
  if (shot) await shot('04-launchpad');
  await slowType(page, 'lea', 160);
  await wait(page, 900);
  const l = await centerOf(page, '.vq-launch[data-app="leads"] .vq-icon');
  await glide(page, l.x, l.y, 35);
  await wait(page, 300);
  await page.mouse.click(l.x, l.y);
  await page.waitForSelector('[data-testid="app-window"]');
  await wait(page, 2600);
  if (shot) await shot('05-app-open-leads');
  await glide(page, 900, 420, 30);
  await wait(page, 600);
  // Minimise with the genie: the photo is taken while the pointer rests on the traffic lights.
  const min = await centerOf(page, '[data-testid="window-minimize"]');
  await glide(page, min.x + 40, min.y + 30, 30);
  await glide(page, min.x, min.y, 18);
  await page.waitForTimeout(Number(process.env.GENIE_PHOTO_MS || 2200));
  if (shot) {
    // Shift + click = slow motion (the Mac trick): a clean mid-genie frame.
    await page.keyboard.down('Shift');
    await page.mouse.click(min.x, min.y);
    await page.keyboard.up('Shift');
    await wait(page, 1700);
    await shot('05b-genie-minimize');
    await wait(page, 3600);
  } else {
    await page.mouse.click(min.x, min.y);
    await wait(page, 1300);
  }
  // Back from the dock: the genie plays backwards.
  const ld = await hoverOn(page, dockBtn('leads'), 35);
  await wait(page, 300);
  await page.mouse.click(ld.x, ld.y);
  await wait(page, 1800);
  await glide(page, 900, 500, 25);
  await wait(page, 600);
  const close = await centerOf(page, '[data-testid="window-close"]');
  await glide(page, close.x, close.y, 35);
  await wait(page, 400);
  await page.mouse.click(close.x, close.y);
  await wait(page, 1600);
}

async function sceneAgent(page, shot) {
  await glide(page, 520, 640, 20);
  // On the bare desktop the dock's agent focuses the desktop agent (no second popover).
  await hoverOn(page, dockBtn('agent'), 35);
  await wait(page, 500);
  const input = await centerOf(page, '.vq-agent2 [data-testid="agent-input"]');
  await glide(page, input.x, input.y, 25);
  await page.mouse.click(input.x, input.y);
  await wait(page, 300);
  await slowType(page, 'What needs my attention today?', 45);
  await page.keyboard.press('Enter');
  await wait(page, 1500);
  if (shot) await shot('06-dock-agent-chat');
  await slowType(page, 'Find leads from Jaipur', 55);
  await wait(page, 300);
  await page.keyboard.press('Enter');
  // The agent offers "Let agent do it" for screen work; it then takes over.
  await page.waitForSelector('[data-testid="agent-do-it"]', { timeout: 8000 });
  await wait(page, 700);
  const doIt = await centerOf(page, '[data-testid="agent-do-it"]');
  await glide(page, doIt.x, doIt.y, 18);
  await wait(page, 250);
  await page.mouse.click(doIt.x, doIt.y);
  // Hands off: the AI cursor drives the screen (moving the real mouse would pause it).
  await page.waitForSelector('[data-testid="app-window"]', { timeout: 20_000 });
  await page.waitForFunction(() => /Jaipur/.test(document.querySelector('[data-testid="agent-cursor-say"]')?.textContent || '') && document.querySelector('.vq-window input[value^="Jai"]'), null, { timeout: 25_000 }).catch(() => undefined);
  await wait(page, 400);
  if (shot) await shot('07-agent-cursor-narrating');
  await page.waitForFunction(() => /here are your leads/i.test(document.querySelector('[data-testid="agent-cursor-say"]')?.textContent || ''), null, { timeout: 25_000 }).catch(() => undefined);
  await wait(page, 3000);
  const close = await centerOf(page, '[data-testid="window-close"]');
  await glide(page, close.x, close.y, 35);
  await page.mouse.click(close.x, close.y);
  await wait(page, 1500);
}

async function rightClickWidget(page, kind) {
  const c = await centerOf(page, `[data-widget="${kind}"]`);
  await glide(page, c.x, c.y, 30);
  await wait(page, 300);
  await page.mouse.click(c.x, c.y, { button: 'right' });
  await wait(page, 700);
}

async function pickItem(page, role, name) {
  const item = page.getByRole(role, { name, exact: true }).first();
  const b = await item.boundingBox();
  await glide(page, b.x + 30, b.y + b.height / 2, 14);
  await wait(page, 250);
  await item.click();
}

async function sceneWidgets(page, shot) {
  // 1. Right-click a widget: pick a size (Tasks → Medium); the grid reflows on its strict cells.
  await rightClickWidget(page, 'tasks');
  if (shot) await shot('08-widget-size-menu');
  await pickItem(page, 'menuitemradio', 'Medium');
  await wait(page, 1600);
  // 2. Edit mode: widgets jiggle, then Add widget opens the gallery.
  await rightClickWidget(page, 'note');
  await pickItem(page, 'menuitem', 'Edit widgets');
  await wait(page, 1400);
  if (shot) await shot('08a-widgets-edit');
  await pickItem(page, 'button', 'Add widget');
  await wait(page, 1300);
  if (shot) await shot('08b-widget-gallery');
  // 3. Add a widget that is not on the desktop yet (one per type): it lands in the free cell and springs in.
  const fresh = page.locator('[data-gallery-kind][data-placed="false"]').first();
  if (await fresh.count()) await fresh.click();
  const preview = page.locator('[data-testid^="gallery-"][data-testid$="-small"], [data-testid^="gallery-"][data-testid$="-medium"]').first();
  const pb = await preview.boundingBox();
  await glide(page, pb.x + pb.width / 2, pb.y + pb.height / 2, 30);
  await wait(page, 500);
  await preview.click();
  await wait(page, 1800);
  await glide(page, 720, 160, 30);
  await wait(page, 500);
  const done = page.getByRole('button', { name: 'Done', exact: true }).first();
  if (await done.count()) await pickItem(page, 'button', 'Done');
  else await page.keyboard.press('Escape');
  await wait(page, 1200);
  await glide(page, 760, 300, 30);
  await wait(page, 600);
  if (shot) await shot('01-desktop-agent-widgets-edited');
}

async function sceneMenubar(page, shot) {
  const clock = await centerOf(page, '[data-testid="menubar-control-center"]');
  await glide(page, clock.x, clock.y, 35);
  await page.mouse.click(clock.x, clock.y);
  await page.waitForSelector('[data-testid="control-center"]');
  await wait(page, 900);
  if (shot) await shot('13-menubar-control-center');
  await page.keyboard.press('Escape');
  await wait(page, 500);
  const go = await centerOf(page, '[data-testid="menubar-trigger-go"]');
  await glide(page, go.x, go.y, 30);
  await page.mouse.click(go.x, go.y);
  await wait(page, 700);
  if (shot) await shot('13b-menubar-go-menu');
  await page.keyboard.press('Escape');
  await wait(page, 400);
}

async function sceneEmployees(page, shot) {
  const riya = await centerOf(page, '[data-testid="employee-dock-emp-riya"]');
  await glide(page, riya.x + 2, riya.y - 120, 25);
  await glide(page, riya.x, riya.y + 110, 40);
  if (shot) await shot('09-ai-employee-strip');
  await hoverOn(page, '[data-testid="employee-dock-emp-riya"]', 25);
  const r2 = await centerOf(page, '[data-testid="employee-dock-emp-riya"]');
  await page.mouse.click(r2.x, r2.y);
  await wait(page, 2200);
  if (shot) await shot('10-ai-employee-desktop');
  const arjun = await hoverOn(page, '[data-testid="employee-dock-emp-arjun"]', 30);
  await page.mouse.click(arjun.x, arjun.y);
  await wait(page, 2400);
  if (shot) await shot('10b-ai-employee-waiting');
  // Two-finger swipe back to the main desktop (Spaces).
  await glide(page, 760, 420, 30);
  for (let i = 0; i < 2; i++) {
    for (let k = 0; k < 8; k++) {
      await page.mouse.wheel(-60, 0);
      await wait(page, 16);
    }
    await wait(page, 1300);
  }
  await wait(page, 800);
  // Back to work: the main desktop.
  await glide(page, 720, 300, 30);
  await wait(page, 600);
}

const SCENES = { 1: ['dock', sceneDock], 2: ['launchpad', sceneLaunchpad], 3: ['agent', sceneAgent], 4: ['widgets', sceneWidgets], 5: ['employees', sceneEmployees], 6: ['menubar', sceneMenubar] };

/* ---------------- checks ---------------- */

/** Owner rule: at least the 24 px safe gap between the menu bar and the first content (fails the run). */
async function assertGaps(page) {
  const bar = await page.getByTestId('desktop-menubar').boundingBox();
  const barBottom = bar.y + bar.height;
  const top = Math.min(...(await page.locator('[data-widget]').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().top))));
  if (top - barBottom < 24) throw new Error(`desktop: ${top - barBottom}px under the menu bar (needs ≥ 24)`);
  console.log(`gap under the menu bar: desktop ${Math.round(top - barBottom)} px`);
}

/* ---------------- runners ---------------- */

async function shots() {
  mkdirSync(OUT, { recursive: true });
  const browser = await launch();
  const ctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await installMocks(page);
  const shot = (name) => page.screenshot({ path: join(OUT, `${name}.png`) });
  await ready(page);
  await assertGaps(page);
  await shot('01-desktop-agent-widgets');
  const only = process.env.SCENES ? process.env.SCENES.split(',') : Object.keys(SCENES);
  for (const id of only) {
    try {
      await SCENES[id][1](page, shot);
    } catch (err) {
      await page.screenshot({ path: '/tmp/desktop-os-fail.png' });
      throw err;
    }
  }
  await ctx.close();
  // First-run coach marks.
  const cctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
  const cp = await cctx.newPage();
  await installMocks(cp, { coach: true });
  await ready(cp);
  await cp.waitForSelector('[data-testid="coach-mark"]', { timeout: 10_000 });
  await wait(cp, 900);
  await cp.screenshot({ path: join(OUT, '00-coach-mark-1-dock.png') });
  await cp.getByRole('button', { name: 'Next' }).click();
  await wait(cp, 900);
  await cp.screenshot({ path: join(OUT, '00-coach-mark-2-agent.png') });
  await cctx.close();
  // Phone.
  const phone = await browser.newContext({ ...devices['iPhone 15 Pro'] });
  const pp = await phone.newPage();
  await installMocks(pp);
  await ready(pp);
  await pp.screenshot({ path: join(OUT, '11-mobile-tab-bar.png') });
  await pp.locator('.vq-tab[aria-label="Apps"]').click();
  await wait(pp, 900);
  await pp.screenshot({ path: join(OUT, '12-mobile-apps.png') });
  await phone.close();
  // The other stones: Makrana (light appearance) and Black Galaxy.
  for (const [wp, name] of [['makrana', '14-wallpaper-makrana'], ['galaxy', '14b-wallpaper-galaxy'], ['jade', '14c-wallpaper-jade']]) {
    const lctx = await browser.newContext({ viewport: VIEW, deviceScaleFactor: 2 });
    const lp = await lctx.newPage();
    await installMocks(lp);
    await lp.addInitScript((w) => localStorage.setItem('vq.desktop.look.user-owner-1', JSON.stringify({ wallpaper: w, appearance: 'auto', minimize: 'genie' })), wp);
    await ready(lp);
    await lp.screenshot({ path: join(OUT, `${name}.png`) });
    await lctx.close();
  }
  await browser.close();
  console.log(`screenshots in ${OUT}`);
}

async function video(which) {
  const ids = which === 'all' ? Object.keys(SCENES) : [which];
  mkdirSync(RAW, { recursive: true });
  const browser = await launch();
  for (const id of ids) {
    const [name, scene] = SCENES[id];
    const dir = join(RAW, `tmp-${name}`);
    rmSync(dir, { recursive: true, force: true });
    const ctx = await browser.newContext({ viewport: VIEW, recordVideo: { dir, size: VIEW } });
    const page = await ctx.newPage();
    const opened = Date.now();
    await installMocks(page);
    await ready(page);
    const started = Date.now();
    // Seconds of page load at the start of the video, to trim away.
    writeFileSync(join(RAW, `${id}-${name}.trim`), String(((started - opened) / 1000 - 0.6).toFixed(2)));
    await scene(page, null);
    await wait(page, 600);
    await ctx.close();
    const file = readdirSync(dir).find((f) => f.endsWith('.webm'));
    renameSync(join(dir, file), join(RAW, `${id}-${name}.webm`));
    rmSync(dir, { recursive: true, force: true });
    console.log(`${id}-${name}.webm  scene ${(Date.now() - started) / 1000}s`);
  }
  await browser.close();
}

const [mode = 'shots', arg = 'all'] = process.argv.slice(2);
if (mode === 'video') await video(arg);
else await shots();
