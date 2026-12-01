// Screenshot the marketing homepage (http://localhost:3100/) at desktop and mobile widths.
//   node marketing/site-redesign/tools/shoot-home.mjs <outDir>
// Full-page PNGs: desktop.png (1440 wide) and mobile.png (390 wide). The page has one theme.
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, '../../../frontend/package.json'));
const { chromium } = require('playwright');
const out = path.resolve(process.argv[2] || 'shots');
await mkdir(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  for (const [name, vp, dpr] of [['desktop', { width: 1440, height: 900 }, 1], ['mobile', { width: 390, height: 844 }, 2]]) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: dpr, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.log('pageerror:', e.message));
    await page.goto('http://localhost:3100/', { waitUntil: 'networkidle', timeout: 180000 });
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
    await page.waitForTimeout(1500);
    // scroll through to trigger in-view reveals, then back to top
    const h = await page.evaluate(() => document.body.scrollHeight);
    for (let y = 0; y < h; y += vp.height / 2) { await page.evaluate((yy) => window.scrollTo(0, yy), y); await page.waitForTimeout(120); }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(600);
    const file = path.join(out, `${name}.png`);
    await page.screenshot({ path: file, fullPage: true });
    console.log('  ', file);
    await ctx.close();
}
await browser.close();
