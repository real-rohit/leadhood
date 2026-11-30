#!/usr/bin/env node
// Wallpaper theme media (components/desktop/theme) against `next dev` with the mocked API.
//
//   cd frontend && npx next dev --webpack -p 3000      (another terminal)
//   node tests/desktop-os/record-theme.mjs sheet   → docs/desktop-os/media/theme/*.jpg + contact-sheet.jpg
//   node tests/desktop-os/record-theme.mjs clip    → docs/desktop-os/media/theme/theme-follows-wallpaper.mp4
// The clip: the Fluid waves moving while the glass, scrim and inks follow (time-lapse), then the
// wallpaper switched in Preferences with every surface easing to the new colours. Needs ffmpeg.
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installMocks } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = process.env.MEDIA_DIR || resolve(HERE, '../../../docs/desktop-os/media/theme');
const RAW = process.env.RAW_DIR || '/tmp/desktop-os-theme-raw';
const BASE = process.env.WEB_URL || 'http://localhost:3000';
const VIEW = { width: 1440, height: 900 };
const PW_CHROME = process.env.PW_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const LOOK = 'vq.desktop.look.user-owner-1';
const wait = (page, ms) => page.waitForTimeout(ms);

async function ready(page, look) {
  await installMocks(page);
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [LOOK, JSON.stringify(look)]);
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.waitForSelector('[data-testid="desktop-agent"]', { timeout: 240_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.waitForSelector('.vq-desk[data-wtheme]', { timeout: 30_000 });
  await page.mouse.move(1300, 640);
  await wait(page, 2500);
}

async function openLeads(page) {
  await page.locator('[data-dock-app="leads"] .vq-dock__btn').first().click();
  await page.getByRole('heading', { name: 'Leads & Sales Pipeline' }).waitFor({ timeout: 240_000 });
  await page.mouse.move(1300, 120);
  await wait(page, 1500);
}

const SHEET = [
  { id: 'fluid-light', label: 'Fluid · light (default)', look: { wallpaper: 'fluid', appearance: 'light' } },
  { id: 'makrana', label: 'Makrana', look: { wallpaper: 'makrana', appearance: 'light' } },
  { id: 'jade', label: 'Jade', look: { wallpaper: 'jade', appearance: 'dark' } },
  { id: 'galaxy', label: 'Galaxy', look: { wallpaper: 'galaxy', appearance: 'dark' } },
];

async function sheet() {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: PW_CHROME });
  const shots = [];
  for (const s of SHEET) {
    const page = await browser.newPage({ viewport: VIEW });
    await ready(page, s.look);
    const ramp = await page.evaluate(() => window.__vqTheme?.state.ramp);
    const desk = join(OUT, `${s.id}-desktop.jpg`);
    await page.screenshot({ path: desk, type: 'jpeg', quality: 86 });
    await openLeads(page);
    const app = join(OUT, `${s.id}-app.jpg`);
    await page.screenshot({ path: app, type: 'jpeg', quality: 86 });
    shots.push({ ...s, ramp, desk, app });
    await page.close();
    console.log('shot', s.id, ramp);
  }
  // the contact sheet: one row per wallpaper (desktop | the same desktop with an app open)
  const page = await browser.newPage({ viewport: { width: 1480, height: 400 } });
  const img = (p) => `data:image/jpeg;base64,${readFileSync(p).toString('base64')}`;
  const rows = shots
    .map((s) => `<div class="row"><div class="label">${s.label}<small>accent: ${s.ramp}</small></div><img src="${img(s.desk)}"><img src="${img(s.app)}"></div>`)
    .join('');
  await page.setContent(
    `<style>body{margin:0;padding:20px;background:#16203F;font:600 18px Inter,system-ui,sans-serif;color:#F7F4EC}
     .row{display:grid;grid-template-columns:150px 1fr 1fr;gap:14px;align-items:center;margin-bottom:14px}
     img{width:100%;border-radius:10px;display:block}.label small{display:block;font-weight:400;font-size:14px;opacity:.8;margin-top:4px}</style>${rows}`,
  );
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(OUT, 'contact-sheet.jpg'), type: 'jpeg', quality: 84, fullPage: true });
  await browser.close();
}

async function openPrefs(page) {
  await page.getByTestId('tray-brand').click();
  await wait(page, 400);
  await page.getByRole('menuitem', { name: 'My preferences' }).click();
  await page.getByTestId('desktop-look-prefs').waitFor({ timeout: 120_000 });
}

async function clip() {
  mkdirSync(OUT, { recursive: true });
  rmSync(RAW, { recursive: true, force: true });
  mkdirSync(RAW, { recursive: true });
  // compile the routes first so the recording has no waits
  const warmB = await chromium.launch({ executablePath: PW_CHROME });
  const warmP = await warmB.newPage({ viewport: VIEW });
  await ready(warmP, { wallpaper: 'fluid', appearance: 'dark' });
  await openPrefs(warmP);
  for (const id of ['jade', 'sandstone', 'galaxy']) await warmP.getByTestId(`wallpaper-${id}`).click();
  await warmB.close();

  const browser = await chromium.launch({ executablePath: PW_CHROME });
  const ctx = await browser.newContext({ viewport: VIEW, recordVideo: { dir: RAW, size: VIEW } });
  const page = await ctx.newPage();
  const t0 = Date.now();
  await ready(page, { wallpaper: 'fluid', appearance: 'dark' });
  const liveFrom = (Date.now() - t0) / 1000;
  // 1. the waves move; the greeting's scrim and the glass follow (cursor stirs the empty desktop)
  const path = [
    [1250, 760], [1120, 820], [980, 790], [860, 720], [700, 760], [560, 800], [430, 760], [300, 790],
  ];
  const ramps = [];
  for (let lap = 0; lap < 3; lap++) {
    for (const [x, y] of lap % 2 ? [...path].reverse() : path) await page.mouse.move(x, y, { steps: 12 });
    await wait(page, 4200);
    ramps.push(await page.evaluate(() => window.__vqTheme?.state.ramp));
  }
  console.log('accent during the waves:', ramps.join(' → '));
  const switchFrom = (Date.now() - t0) / 1000;
  // 2. Preferences → wallpaper: every surface eases to the new wallpaper's colours
  await openPrefs(page);
  await wait(page, 500);
  for (const id of ['jade', 'sandstone', 'galaxy', 'fluid']) {
    await page.getByTestId(`wallpaper-${id}`).click();
    await wait(page, 1500);
  }
  await page.keyboard.press('Escape');
  await wait(page, 1200);
  const end = (Date.now() - t0) / 1000;
  await ctx.close();
  await browser.close();
  const raw = readdirSync(RAW).filter((f) => f.endsWith('.webm')).map((f) => join(RAW, f))[0];
  const out = join(OUT, 'theme-follows-wallpaper.mp4');
  // ≈ 9 s of waves (time-lapse) + ≈ 9 s of wallpaper switches (sped up only if it ran long)
  const f1 = Math.max(1, (switchFrom - liveFrom) / 9);
  const f2 = Math.max(1, (end - switchFrom) / 9);
  const filter = [
    `[0:v]trim=start=${liveFrom.toFixed(2)}:end=${switchFrom.toFixed(2)},setpts=(PTS-STARTPTS)/${f1.toFixed(3)}[a]`,
    `[0:v]trim=start=${switchFrom.toFixed(2)}:end=${end.toFixed(2)},setpts=(PTS-STARTPTS)/${f2.toFixed(3)}[b]`,
    `[a][b]concat=n=2:v=1:a=0,fps=30,scale=1280:-2:flags=lanczos,format=yuv420p[v]`,
  ].join(';');
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', raw, '-filter_complex', filter, '-map', '[v]', '-c:v', 'libx264', '-preset', 'slow', '-crf', '26', '-movflags', '+faststart', out]);
  const dur = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]).toString().trim();
  console.log('clip', out, `${(statSync(out).size / 1e6).toFixed(2)} MB`, `${Number(dur).toFixed(1)} s`);
}

const what = process.argv[2] || 'sheet';
if (what === 'sheet') await sheet();
else if (what === 'clip') await clip();
else console.log('usage: record-theme.mjs sheet|clip');
