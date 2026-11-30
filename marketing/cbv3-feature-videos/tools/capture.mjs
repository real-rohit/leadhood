// Capture real local app screens at 1920x1080 (device scale 2 for crisp zooms).
// Usage: node capture.mjs <shots.json> <outDir>
// shots.json: [{ "name": "x", "path": "/dashboard/...", "wait": 2500, "scrollY": 0,
//               "clicks": ["text=Tab name"], "who": "owner", "fullPage": false }]
// Tokens come from scripts/dev/.local-tokens.json (local DB only); never printed.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const { chromium } = require(path.join(ROOT, 'frontend/node_modules/playwright'));
const CHROME = `${process.env.HOME}/.cache/puppeteer/chrome/mac_arm-153.0.8010.36/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`;
const tokens = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/dev/.local-tokens.json'), 'utf8'));
const [shotsFile, outDir] = process.argv.slice(2);
const shots = JSON.parse(fs.readFileSync(shotsFile, 'utf8'));
fs.mkdirSync(outDir, { recursive: true });
const pick = (who) => tokens.accounts.find((a) => a.key === who).token;
const browser = await chromium.launch({ executablePath: CHROME, headless: true });
for (const s of shots) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: s.scale ?? 2,
    colorScheme: 'light', locale: 'en-IN' });
  const tok = pick(s.who || 'owner');
  const orgId = process.env.CAPTURE_ORG || 'd3e00000-0000-4000-8000-00000000d3e0';
  await ctx.addInitScript(([t, o]) => {
    localStorage.setItem('accessToken', t); localStorage.setItem('refreshToken', t);
    if (o) { localStorage.setItem('organizationId', o); localStorage.setItem('currentOrganizationId', o); }
    localStorage.setItem('language', 'english'); localStorage.setItem('appLanguage', 'english');
  }, [tok, orgId]);
  const page = await ctx.newPage();
  try {
    await page.goto('http://localhost:3000' + s.path, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForTimeout(s.wait ?? 4000);
    await page.addStyleTag({ content: 'nextjs-portal, [data-nextjs-toast], #__next-build-watcher { display: none !important; }' });
    for (const d of await page.locator('text=Get an alert when something urgent').all()) {
      await d.locator('xpath=ancestor::*[.//button][1]').locator('button').last().click().catch(() => {});
    }
    for (const c of s.clicks || []) { await page.locator(c).first().click({ timeout: 15000 }); await page.waitForTimeout(s.clickWait ?? 2000); }
    if (s.eval) await page.evaluate(s.eval);
    if (s.scrollY) { await page.mouse.move(1100, 600); await page.mouse.wheel(0, s.scrollY); await page.waitForTimeout(1200); }
    await page.screenshot({ path: path.join(outDir, s.name + '.png'), fullPage: !!s.fullPage });
    console.log('ok', s.name, page.url().replace(/\?.*/, ''));
  } catch (e) { console.log('FAIL', s.name, String(e).slice(0, 200)); }
  await ctx.close();
}
await browser.close();
