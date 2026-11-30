// Route crawl: opens app routes on `next dev` with the mock API from tests/desktop-os/fixtures.mjs
// (every /api/** call answered locally, unknown GETs get an empty list) and reports per route and
// width: uncaught page errors, console errors, error screens, and sideways overflow.
//
//   node tests/qa/crawl.mjs --base http://localhost:3110 --routes routes.txt --widths 1440,1024,375 \
//     [--filter dashboard/settings] [--desktop] [--role agent] [--out result.json] [--shots dir]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { installMocks, profile } from '../desktop-os/fixtures.mjs';

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i < 0 ? d : args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : true;
};
const base = arg('base', 'http://localhost:3110');
const widths = String(arg('widths', '1440')).split(',').map(Number);
const filter = arg('filter', '');
const out = arg('out', 'crawl-result.json');
const shots = arg('shots', '');
const desktop = !!arg('desktop', false);
const role = arg('role', 'owner');
const settle = Number(arg('settle', 2500));

const SLUGS = { '[slug]': 'whatsapp-crm', '[subdomain]': 'demo', '[token]': 'tok1', '[id]': 'x1' };
const fill = (r) =>
  r.replace(/\([^)]+\)\//g, '').replace(/\/?\[\[\.\.\.[^\]]+\]\]/g, '').replace(/\[[^\]]+\]/g, (m) => SLUGS[m] ?? 'x1');

let routes = readFileSync(arg('routes', 'routes.txt'), 'utf8').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
if (filter) routes = routes.filter((r) => String(filter).split(',').some((f) => r.startsWith(f)));

if (role !== 'owner') profile.role = role;
if (shots) mkdirSync(shots, { recursive: true });

const NOISE = [/socket\.io/i, /Socket connection error/i, /websocket/i, /Download the React DevTools/i, /net::ERR_FAILED/i, /favicon/i, /\[HMR\]/, /Fast Refresh/];

const frames = (stack) =>
  String(stack || '')
    .split('\n')
    .slice(1)
    .filter((l) => /\/src\//.test(l))
    .slice(0, 4)
    .map((l) => l.replace(/^.*?\/src\//, 'src/').replace(/\)$/, '').trim())
    .join(' | ');

let browser = null;
let cur = null;
/** A fresh browser + page for this width (also after the browser died mid-run). */
async function openPage(width) {
  if (!browser || !browser.isConnected()) browser = await chromium.launch();
  const height = width <= 400 ? 812 : width <= 1024 ? 768 : 900;
  const ctx = await browser.newContext({ viewport: { width, height }, ...(width <= 400 ? { isMobile: true, hasTouch: true } : {}) });
  const page = await ctx.newPage();
  await installMocks(page, { desktop });
  page.on('pageerror', (e) => cur?.pageErrors.push(`${String(e.message || e).slice(0, 300)} @ ${frames(e.stack)}`.slice(0, 900)));
  page.on('console', (m) => {
    if (m.type() !== 'error' || !cur) return;
    const t = m.text();
    if (NOISE.some((re) => re.test(t))) return;
    cur.consoleErrors.push(t.slice(0, 400));
  });
  page.on('response', (r) => {
    if (!cur) return;
    const u = r.url();
    if (r.status() >= 400 && !/socket\.io|favicon|_next\/webpack-hmr/.test(u)) cur.badResponses.push(`${r.status()} ${u.replace(base, '')}`.slice(0, 200));
  });
  return page;
}

const results = [];
for (const width of widths) {
  let page = await openPage(width);
  for (const route of routes) {
    const path = route === '/' ? '/' : `/${fill(route)}`;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (page.isClosed() || !browser.isConnected()) page = await openPage(width);
      cur = { route, path, width, pageErrors: [], consoleErrors: [], badResponses: [], errorScreen: null, overflowPx: 0, ms: 0 };
      const t0 = Date.now();
      try {
        await page.goto(base + path, { waitUntil: 'domcontentloaded', timeout: 180_000 });
        await page.waitForLoadState('networkidle', { timeout: 20_000 }).catch(() => {});
        await page.waitForTimeout(settle);
        const info = await page.evaluate(() => {
          const txt = document.body?.innerText ?? '';
          const err = /Application error|Unhandled Runtime Error|Something went wrong|This page couldn.t load|Internal Server Error/i.exec(txt);
          const ov = [...document.querySelectorAll('nextjs-portal')].map((n) => n.shadowRoot?.querySelector('[data-nextjs-dialog]')).find(Boolean);
          const overlayText = ov ? (ov.textContent || 'overlay').replace(/\s+/g, ' ').slice(0, 400) : null;
          // The dev overlay also pops for the (expected) socket error of the mock run: ignore that one.
          const overlay = overlayText && !/Socket connection error|websocket error/i.test(overlayText) ? overlayText : null;
          const doc = document.documentElement;
          // Elements whose right edge runs past the viewport (first few, for the report).
          const wide = [];
          if (doc.scrollWidth > innerWidth + 1) {
            for (const el of document.querySelectorAll('body *')) {
              const r = el.getBoundingClientRect();
              if (r.right > innerWidth + 1 && r.width > 0 && getComputedStyle(el).position !== 'fixed') {
                wide.push(`${el.tagName.toLowerCase()}.${String(el.className).split(' ').slice(0, 2).join('.')} r=${Math.round(r.right)}`);
                if (wide.length >= 4) break;
              }
            }
          }
          return { err: err ? err[0] : null, overlay, overflow: doc.scrollWidth - innerWidth, wide, url: location.pathname, text: txt.slice(0, 160).replace(/\s+/g, ' ') };
        });
        cur.errorScreen = info.err || (info.overlay ? 'overlay: ' + info.overlay : null);
        cur.overflowPx = info.overflow > 1 ? info.overflow : 0;
        cur.wide = info.wide;
        cur.finalUrl = info.url;
        cur.text = info.text;
        if (shots) await page.screenshot({ path: `${shots}/${width}-${route.replace(/[\/\[\]]/g, '_') || 'root'}.png` }).catch(() => {});
      } catch (e) {
        cur.pageErrors.push(`NAV: ${String(e.message).slice(0, 200)}`);
      }
      cur.ms = Date.now() - t0;
      // The browser (or the dev server) went away: open a new one and try this route once more.
      const died = cur.pageErrors.some((x) => /^NAV: .*(closed|ERR_CONNECTION_REFUSED|ERR_CONNECTION_RESET|ERR_ABORTED|interrupted)/.test(x));
      if (died && attempt === 0) {
        await new Promise((r) => setTimeout(r, 5000));
        continue;
      }
      break;
    }
    const bad = cur.pageErrors.length || cur.consoleErrors.length || cur.errorScreen || cur.overflowPx;
    console.log(`${bad ? 'XX' : 'ok'} ${width} ${path} ${cur.ms}ms${cur.errorScreen ? ' [' + cur.errorScreen + ']' : ''}${cur.overflowPx ? ' overflow=' + cur.overflowPx : ''}${cur.pageErrors.length ? ' pe=' + cur.pageErrors[0].slice(0, 120) : ''}${cur.consoleErrors.length ? ' ce=' + cur.consoleErrors[0].slice(0, 120) : ''}`);
    results.push(cur);
    writeFileSync(out, JSON.stringify(results, null, 1));
  }
  await page.context().close().catch(() => {});
}
await browser?.close();
