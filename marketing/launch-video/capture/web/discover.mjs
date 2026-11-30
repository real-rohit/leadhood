// Discovery pass: open a real VentaIQ page against the local dev server and log every API call.
import { createRequire } from 'node:module';
const require = createRequire(new URL('../../../../frontend/package.json', import.meta.url));
const { chromium } = require('playwright');

const BASE = process.env.WEB_BASE || 'http://localhost:3100';
const path = process.argv[2] || '/dashboard/inbox';
const out = process.argv[3] || '/tmp/discover.png';

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1, colorScheme: 'light' });
await ctx.addInitScript(() => {
  localStorage.setItem('accessToken', 'demo');
  localStorage.setItem('refreshToken', 'demo');
  localStorage.setItem('organizationId', 'org-demo');
});
const seen = new Map();
await ctx.route('http://localhost:4000/**', async (route) => {
  const r = route.request();
  const u = new URL(r.url());
  const key = `${r.method()} ${u.pathname}`;
  seen.set(key, (seen.get(key) || 0) + 1);
  if (u.pathname.startsWith('/socket.io')) return route.abort();
  if (u.pathname === '/api/auth/me') return route.fulfill({ json: { id: 'u1', email: 'demo@ventaiq.in', name: 'Ankit', role: 'admin', organizationId: 'org-demo', organizationName: 'Demo' } });
  return route.fulfill({ json: r.method() === 'GET' ? [] : {} });
});
const page = await ctx.newPage();
page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 180000 });
await page.waitForTimeout(12000);
await page.screenshot({ path: out });
console.log([...seen.entries()].map(([k, v]) => `${v}x ${k}`).join('\n'));
await browser.close();
