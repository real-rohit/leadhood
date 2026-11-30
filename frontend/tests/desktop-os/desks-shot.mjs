// Screenshot of the Factory desk on the demo mock API: node tests/desktop-os/desks-shot.mjs
// (needs `next dev` running; E2E_WEB_URL defaults to http://localhost:3000).
import { chromium } from '@playwright/test';
import { installMocks } from './fixtures.mjs';

const base = process.env.E2E_WEB_URL || 'http://localhost:3000';
const out = process.argv[2] || 'desks-factory.png';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await installMocks(page, { desks: true });
await page.goto(`${base}/dashboard`, { waitUntil: 'domcontentloaded' });
await page.getByTestId('employee-spaces').waitFor({ timeout: 120_000 });
await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
await page.keyboard.press('Control+ArrowRight');
await page.keyboard.press('Control+ArrowRight');
await page.locator('[data-testid="desk-desktop"][data-desk="preset-factory"]').waitFor();
await page.waitForTimeout(2500);
await page.screenshot({ path: out });
await browser.close();
console.log(out);
