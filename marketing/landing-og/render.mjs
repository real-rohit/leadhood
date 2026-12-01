// Renders og.html to frontend/public/marketing/leadhood-og.jpg (1200x630), the share preview.
// Run from this folder: node render.mjs   (uses the Playwright Chromium on the machine)
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(path.join(here, 'og.html')).href, { waitUntil: 'networkidle' });
await page.screenshot({ path: path.join(here, '../../frontend/public/marketing/leadhood-og.jpg'), type: 'jpeg', quality: 88 });
await browser.close();
console.log('ok');
