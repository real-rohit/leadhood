// Screenshot one part of the homepage (dev server on http://localhost:3100).
//   node marketing/site-redesign/tools/shoot-section.mjs '<css selector>' <out.png> [--width 1440] [--theme id] [--locale ar] [--full]
// Scrolls the element into view first so in-view animations have fired.
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, '../../../frontend/package.json'));
const { chromium } = require('playwright');
const [sel, out, ...rest] = process.argv.slice(2);
const opt = (k, d) => { const i = rest.indexOf(`--${k}`); return i >= 0 ? rest[i + 1] : d; };
const width = Number(opt('width', '1440'));
const theme = opt('theme', null);
const locale = opt('locale', null);
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: Number(opt('dpr', width < 600 ? '2' : '1')), reducedMotion: rest.includes('--motion') ? 'no-preference' : 'reduce' });
await ctx.addInitScript(([t, l]) => { try { if (t) localStorage.setItem('ventaiq.landing-theme', t); if (l) localStorage.setItem('ventaiq.landing-locale', l); } catch {} }, [theme, locale]);
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('pageerror:', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('console.error:', m.text().slice(0, 200)));
await page.goto('http://localhost:3100/', { waitUntil: 'networkidle', timeout: 180000 });
await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
await page.waitForTimeout(800);
if (rest.includes('--full') || sel === 'page') {
  const h = await page.evaluate(() => document.body.scrollHeight);
  for (let y = 0; y < h; y += 450) { await page.evaluate((yy) => window.scrollTo(0, yy), y); await page.waitForTimeout(80); }
  await page.evaluate(() => window.scrollTo(0, 0)); await page.waitForTimeout(500);
  await page.screenshot({ path: out, fullPage: true });
} else {
  const el = page.locator(sel).first();
  await el.scrollIntoViewIfNeeded();
  await page.waitForTimeout(900);
  await el.screenshot({ path: out });
}
console.log('wrote', out);
await browser.close();
