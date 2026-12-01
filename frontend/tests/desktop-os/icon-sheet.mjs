#!/usr/bin/env node
// Desktop icon family: a contact sheet of every app icon (icons/AppArt.tsx) at 72 and 40 px,
// on the dark and the light desktop, plus a dock close-up from the running app.
//
//   cd frontend && node tests/desktop-os/icon-sheet.mjs sheet   → docs/desktop-os/media/icons/contact-sheet{,-1x}.png
//   npx next dev --webpack -p 3000   (another terminal), then
//   node tests/desktop-os/icon-sheet.mjs dock                    → docs/desktop-os/media/icons/dock-2x.png
// PNGs are palette-quantised with sharp to stay small.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { installMocks } from './fixtures.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const esbuild = require('esbuild');
const sharp = require('sharp');

const HERE = dirname(fileURLToPath(import.meta.url));
const FRONT = resolve(HERE, '../..');
const OUT = process.env.MEDIA_DIR || resolve(FRONT, '../docs/desktop-os/media/icons');
const BASE = process.env.WEB_URL || 'http://localhost:3000';
const PW_CHROME = process.env.PW_CHROMIUM || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const launch = () => chromium.launch({ executablePath: PW_CHROME });

async function quantise(file) {
  const buf = await sharp(file).png({ palette: true, colours: 256, dither: 0.5, effort: 10, compressionLevel: 9 }).toBuffer();
  await sharp(buf).toFile(file);
}

/** Server-render every icon to static SVG markup (the real component, bundled with esbuild). */
async function markup() {
  const tmp = join(FRONT, '.icon-sheet-tmp');
  mkdirSync(tmp, { recursive: true });
  const entry = join(tmp, 'entry.tsx');
  const outfile = join(tmp, 'entry.mjs');
  await import('node:fs').then((fs) =>
    fs.writeFileSync(
      entry,
      `import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AppArt, ART, type ArtLook } from '@/components/desktop/icons';
export const ids = Object.keys(ART).filter((id) => id !== 'custom-dashboard');
let n = 0;
// Each static render is its own root, so useId repeats: make the SVG ids unique on the sheet.
export const render = (id: string, size: number, look?: ArtLook) => {
  const html = renderToStaticMarkup(<AppArt id={id} size={size} look={look} />);
  const uid = /id="(vqa[A-Za-z0-9]*?)clip"/.exec(html)?.[1];
  return uid ? html.split(uid).join(uid + 'n' + ++n + 'x') : html;
};
`,
    ),
  );
  await esbuild.build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    platform: 'node',
    format: 'esm',
    jsx: 'automatic',
    tsconfig: join(FRONT, 'tsconfig.json'),
    external: ['react', 'react-dom'],
    // icon packages ship CJS that require('react'): give the ESM bundle a require
    banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
    logLevel: 'error',
  });
  const mod = await import(pathToFileURL(outfile).href);
  rmSync(tmp, { recursive: true, force: true });
  return mod;
}

async function sheet() {
  const { ids, render } = await markup();
  const tokens = readFileSync(join(FRONT, 'src/theme/tokens.generated.css'), 'utf8');
  // the icon rules of the desk (appearance variables, glyph colour, date type)
  const desk = readFileSync(join(FRONT, 'src/components/desktop/desktop.css'), 'utf8');
  const artCss = desk.slice(desk.indexOf('/* App art'), desk.indexOf('.vq-art__glyph svg'));
  const row = (size) =>
    `<div class="row">${ids.map((id) => `<figure><div class="t" style="width:${size}px;height:${size}px"><i></i>${render(id, size)}</div>${size >= 72 ? `<figcaption>${id}</figcaption>` : ''}</figure>`).join('')}</div>`;
  const body = (cls) => `<section class="${cls}${cls === 'light' ? ' vq-art-light' : ''}">${[72, 40].map(row).join('')}</section>`;
  const html = (sections) => `<!doctype html><html><head><style>${tokens}${artCss}
    body{margin:0;font:11px/1.2 system-ui,sans-serif}
    section{padding:28px 28px 12px}
    section.dark{background:radial-gradient(120% 90% at 30% 0%,var(--color-desk-navy-mid),var(--color-desk-dusk));color:var(--color-desk-ink-on-dark-dim)}
    section.light{background:var(--color-desk-makrana-base);color:var(--color-desk-ink-on-light-dim)}
    .row{display:flex;flex-wrap:wrap;gap:18px 16px;margin-bottom:22px}
    figure{margin:0;display:flex;flex-direction:column;align-items:center;gap:6px;width:max-content}
    figcaption{max-width:84px;text-align:center;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .t{position:relative}
    .t i{position:absolute;inset:9% 7% -5%;border-radius:28%;background:var(--color-desk-shadow-deep);filter:blur(5px);opacity:.62}
    .light .t i{opacity:.4}
    .vq-art{position:relative;display:block}
    .vq-art>svg{display:block;width:100%;height:100%}
  </style></head><body style="width:1600px">${sections.map(body).join('')}</body></html>`;
  mkdirSync(OUT, { recursive: true });
  const browser = await launch();
  // 2x: the dark desktop (the default); 1x: dark and light.
  for (const [scale, name, sections] of [
    [2, 'contact-sheet.png', ['dark']],
    [1, 'contact-sheet-1x.png', ['dark', 'light']],
  ]) {
    const page = await browser.newPage({ viewport: { width: 1600, height: 800 }, deviceScaleFactor: scale });
    await page.setContent(html(sections));
    const file = join(OUT, name);
    await page.screenshot({ path: file, fullPage: true });
    await quantise(file);
    await page.close();
  }
  await browser.close();
  console.log(`${ids.length} icons → ${OUT}`);
}

async function dock() {
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
  await installMocks(page);
  await page.goto(`${BASE}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 240_000 });
  await page.waitForSelector('.vq-dock', { timeout: 180_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.mouse.move(720, 300);
  await page.waitForTimeout(2500);
  const box = await page.locator('.vq-dock').first().boundingBox();
  if (!box) throw new Error('no dock');
  mkdirSync(OUT, { recursive: true });
  const file = join(OUT, 'dock-2x.png');
  await page.screenshot({ path: file, clip: { x: box.x - 24, y: box.y - 28, width: box.width + 48, height: box.height + 44 } });
  await quantise(file);
  await browser.close();
  console.log(`dock → ${file}`);
}

/** The tile looks side by side: the dock set, light and dark, at dock size. */
async function looks() {
  const { render } = await markup();
  const tokens = readFileSync(join(FRONT, 'src/theme/tokens.generated.css'), 'utf8');
  const desk = readFileSync(join(FRONT, 'src/components/desktop/desktop.css'), 'utf8');
  const artCss = desk.slice(desk.indexOf('/* App art'), desk.indexOf('.vq-art__glyph svg'));
  const ids = ['agent', 'dashboard', 'leads', 'inbox', 'tasks', 'followups', 'calendar', 'products', 'custom-dashboards', 'launchpad', 'mission', 'settings'];
  const names = { tinted: 'A · Tinted (now)', jewel: 'B · Jewel', porcelain: 'C · Porcelain', glass: 'D · Glass' };
  const row = (look) => `<div class="look"><h2>${names[look]}</h2><div class="row">${ids.map((id) => `<div class="t"><i></i>${render(id, 64, look)}</div>`).join('')}</div></div>`;
  const section = (cls) => `<section class="${cls}${cls === 'light' ? ' vq-art-light vq-desk' : ''}" data-appearance="${cls}">${['tinted', 'jewel', 'porcelain', 'glass'].map(row).join('')}</section>`;
  const html = `<!doctype html><html><head><style>${tokens}${artCss}
    body{margin:0;font:600 15px/1.2 system-ui,sans-serif;display:flex}
    section{padding:28px 32px;flex:1}
    section.dark{background:radial-gradient(120% 90% at 30% 0%,var(--color-desk-navy-mid),var(--color-desk-dusk));color:var(--color-desk-ink-on-dark)}
    section.light{background:linear-gradient(160deg,var(--color-desk-fluid-light-base),var(--color-desk-makrana-base));color:var(--color-desk-ink-on-light)}
    h2{font-size:15px;margin:0 0 12px}
    .look{margin-bottom:26px}
    .row{display:flex;gap:14px}
    .t{position:relative;width:64px;height:64px}
    .t i{position:absolute;inset:14% 10% -4%;border-radius:28%;background:var(--color-desk-shadow-deep);filter:blur(4px);opacity:.42}
    .light .t i{opacity:.2}
    .vq-art{position:relative;display:block}
    .vq-art>svg{display:block;width:100%;height:100%}
  </style></head><body>${section('light')}${section('dark')}</body></html>`;
  mkdirSync(OUT, { recursive: true });
  const browser = await launch();
  const page = await browser.newPage({ viewport: { width: 2100, height: 600 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  const file = join(OUT, 'icon-looks.png');
  await page.screenshot({ path: file, fullPage: true });
  await browser.close();
  console.log(`looks → ${file}`);
}

const mode = process.argv[2] || 'sheet';
await (mode === 'dock' ? dock() : mode === 'looks' ? looks() : sheet());
