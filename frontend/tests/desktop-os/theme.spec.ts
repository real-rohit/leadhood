import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { E2E } from '../helpers/e2e-env';

// The plain-ESM mocks shared with the demo recorder (a real import(), not the test runner's require).
const esmImport = new Function('u', 'return import(u)') as (u: string) => Promise<{ installMocks: (page: unknown) => Promise<void> }>;
const mocks = () => esmImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

/**
 * Wallpaper theme (components/desktop/theme): every surface takes its colours from the wallpaper and
 * stays readable. On Fluid (light, three moments), Fluid dark, Makrana, Galaxy and Jade: tray text,
 * a dock tooltip, widget titles / values, the agent's greeting and chips, and an app window's
 * heading, body text and primary button keep ≥ 4.5:1 (3:1 large) against the pixels behind them.
 *   E2E_WEB_URL=http://localhost:3000 npx playwright test -c playwright.local-chromium.config.ts tests/desktop-os/theme.spec.ts --trace off
 */
test.use({ viewport: { width: 1440, height: 900 } });

const OUT = resolve(__dirname, '../../test-results/desktop-os');
const LOOK = 'vq.desktop.look.user-owner-1';

async function open(page: Page, look: { wallpaper: string; appearance: string }) {
  await (await mocks()).installMocks(page);
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [LOOK, JSON.stringify(look)] as const);
  await page.goto(`${E2E.webBase}/dashboard`);
  await expect(page.getByTestId('desktop-agent')).toBeVisible({ timeout: 120_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.mouse.move(1300, 640);
  // the theme is applied (first sample) and has eased in
  await expect(page.locator('.vq-desk')).toHaveAttribute('data-wtheme', /.+/, { timeout: 15_000 });
  await page.waitForTimeout(1500);
}

const theme = (page: Page) => page.evaluate(() => window.__vqTheme ? { ramp: window.__vqTheme.state.ramp, tones: window.__vqTheme.state.tones, source: window.__vqTheme.source, report: window.__vqTheme.report } : null);

type Groups = Record<string, string>;

/**
 * Worst contrast of text over what is behind it right now (as in fluid.spec.ts): read each text
 * colour, hide the text, screenshot, and check every 3rd background pixel under the text box with
 * the text colour composited over it. `first` keeps only the first element of a group.
 */
async function worstContrast(page: Page, groups: Groups, first: string[] = []) {
  const boxes = await page.evaluate(
    ({ groups, first }) => {
      const out: Array<{ group: string; x: number; y: number; w: number; h: number; color: string; large: boolean; text: string }> = [];
      for (const [group, sel] of Object.entries(groups)) {
        const roots = Array.from(document.querySelectorAll(sel)).filter((el) => (el as HTMLElement).getClientRects().length > 0);
        for (const root of first.includes(group) ? roots.slice(0, 1) : roots) {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            if (!n.textContent?.trim()) continue;
            const el = n.parentElement!;
            if (el.closest('input, textarea, [aria-hidden="true"], .vq-de-badge, .mantine-Badge-root, .vq-dock__badge')) continue;
            const cs = getComputedStyle(el);
            if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            const r = range.getBoundingClientRect();
            if (r.width < 4 || r.height < 6 || r.bottom < 0 || r.top > innerHeight) continue;
            const size = parseFloat(cs.fontSize);
            const bold = Number(cs.fontWeight) >= 700;
            out.push({ group, x: r.x, y: r.y, w: r.width, h: r.height, color: cs.color, large: size >= 24 || (bold && size >= 18.66), text: n.textContent.trim().slice(0, 30) });
          }
        }
      }
      return out;
    },
    { groups, first },
  );
  const hide = await page.addStyleTag({ content: '.vq-desk *, .vq-desk *::placeholder { color: transparent !important; text-shadow: none !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important; }' });
  const shot = (await page.screenshot()).toString('base64');
  await hide.evaluate((el) => (el as unknown as HTMLElement).remove());
  return page.evaluate(
    async ({ shot, boxes }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      const scale = img.width / innerWidth;
      const lin = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      const lum = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const worst: Record<string, { ratio: number; need: number; text: string; at: string }> = {};
      const count: Record<string, number> = {};
      let fails = 0;
      for (const b of boxes) {
        const m = b.color.match(/rgba?\(([^)]+)\)/);
        if (!m) continue;
        const [tr, tg, tb, ta = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number);
        const x = Math.max(0, Math.floor(b.x * scale));
        const y = Math.max(0, Math.floor(b.y * scale));
        const w = Math.max(1, Math.min(c.width - x, Math.ceil(b.w * scale)));
        const h = Math.max(1, Math.min(c.height - y, Math.ceil(b.h * scale)));
        const data = ctx.getImageData(x, y, w, h).data;
        let min = Infinity;
        for (let i = 0; i < data.length; i += 4 * 3) {
          const br = data[i], bg = data[i + 1], bb = data[i + 2];
          const fr = tr * ta + br * (1 - ta), fg = tg * ta + bg * (1 - ta), fb = tb * ta + bb * (1 - ta);
          const l1 = lum(fr, fg, fb), l2 = lum(br, bg, bb);
          const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
          if (ratio < min) min = ratio;
        }
        const need = b.large ? 3 : 4.5;
        if (min < need) fails++;
        count[b.group] = (count[b.group] ?? 0) + 1;
        const cur = worst[b.group];
        if (!cur || min / need < cur.ratio / cur.need) worst[b.group] = { ratio: Math.round(min * 100) / 100, need, text: b.text, at: `${Math.round(b.x)},${Math.round(b.y)}` };
      }
      return { worst, fails, count };
    },
    { shot, boxes },
  );
}

const DESK: Groups = {
  tray: '[data-testid="desktop-tray"]',
  widgetTitles: '[data-widget] h2, [data-widget] h3, [data-widget] [class*="title"]',
  widgets: '[data-widget]',
  agent: '.vq-agent2__hello, .vq-chips2',
};

/** Hover a dock icon until its tooltip shows, then check the tooltip. */
async function dockTooltip(page: Page) {
  const btn = page.locator('[data-dock-app="tasks"] .vq-dock__btn').first();
  const box = (await btn.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
  await expect(page.locator('.vq-dock .vq-tip').first()).toBeVisible();
  await page.waitForTimeout(600);
  const r = await worstContrast(page, { tooltip: '.vq-dock .vq-tip' });
  await page.mouse.move(1300, 640, { steps: 4 });
  return r;
}

/** Open Leads in a window and check its heading, body text and filled primary button. */
async function appWindow(page: Page) {
  await page.locator('[data-dock-app="leads"] .vq-dock__btn').first().click();
  const win = page.getByTestId('app-window');
  await expect(win.getByRole('heading', { name: 'Leads & Sales Pipeline' })).toBeVisible({ timeout: 120_000 });
  await page.mouse.move(1300, 120);
  await page.waitForTimeout(1200);
  const groups: Groups = {
    heading: '[data-testid="app-window"] .org-page h1, [data-testid="app-window"] .org-page h2',
    body: '[data-testid="app-window"] .org-page h1 + p, [data-testid="app-window"] .org-page h2 + p, [data-testid="app-window"] .org-page h1 ~ div p',
    primaryButton: '[data-testid="app-window"] .org-page button.mantine-Button-root:not([data-variant]):not([data-disabled])',
  };
  const r = await worstContrast(page, groups, ['heading', 'body', 'primaryButton']);
  // the primary button really is the wallpaper's ramp
  const filled = await page.evaluate(() => {
    const btn = document.querySelector<HTMLElement>('[data-testid="app-window"] .org-page button.mantine-Button-root:not([data-variant]):not([data-disabled])');
    const probe = document.createElement('span');
    probe.style.color = 'var(--vqt-p-filled)';
    document.querySelector('[data-testid="app-window"]')!.appendChild(probe);
    const want = getComputedStyle(probe).color;
    probe.remove();
    return { bg: btn ? getComputedStyle(btn).backgroundColor : null, want };
  });
  return { ...r, filled };
}

const CASES = [
  { name: 'Fluid light', look: { wallpaper: 'fluid', appearance: 'light' }, moments: 3 },
  { name: 'Fluid dark', look: { wallpaper: 'fluid', appearance: 'dark' }, moments: 1 },
  { name: 'Makrana', look: { wallpaper: 'makrana', appearance: 'light' }, moments: 1, ramp: 'navy' },
  { name: 'Galaxy', look: { wallpaper: 'galaxy', appearance: 'dark' }, moments: 1, ramp: 'gold' },
  { name: 'Jade', look: { wallpaper: 'jade', appearance: 'dark' }, moments: 1, ramp: 'jade' },
] as const;

test.describe('Wallpaper theme', () => {
  for (const c of CASES) {
    test(`${c.name}: every surface follows the wallpaper and stays readable`, async ({ page }) => {
      test.setTimeout(300_000);
      await open(page, c.look);
      const report: unknown[] = [];
      const t0 = await theme(page);
      expect(t0).not.toBeNull();
      if ('ramp' in c) expect(t0!.ramp).toBe(c.ramp);
      if (c.look.wallpaper === 'fluid') expect(t0!.source).toBe('mesh');

      for (let i = 0; i < c.moments; i++) {
        if (i) await page.waitForTimeout(6000);
        const desk = await worstContrast(page, DESK);
        report.push({ moment: i, theme: await theme(page), desk });
        expect(desk.count.tray ?? 0, 'tray text checked').toBeGreaterThan(1);
        expect(desk.count.widgets ?? 0, 'widget text checked').toBeGreaterThan(20);
        expect(desk.count.agent ?? 0, 'agent text checked').toBeGreaterThan(2);
        expect(desk.fails, JSON.stringify(desk.worst)).toBe(0);
      }

      const tip = await dockTooltip(page);
      report.push({ tooltip: tip });
      expect(tip.count.tooltip ?? 0).toBeGreaterThan(0);
      expect(tip.fails, JSON.stringify(tip.worst)).toBe(0);

      const win = await appWindow(page);
      report.push({ window: win });
      expect(win.count.heading ?? 0).toBeGreaterThan(0);
      expect(win.count.body ?? 0).toBeGreaterThan(0);
      expect(win.count.primaryButton ?? 0).toBeGreaterThan(0);
      expect(win.fails, JSON.stringify(win.worst)).toBe(0);
      expect(win.filled.bg).toBe(win.filled.want);

      mkdirSync(OUT, { recursive: true });
      writeFileSync(resolve(OUT, `theme-${c.name.toLowerCase().replace(/\s+/g, '-')}.json`), JSON.stringify(report, null, 2));
    });
  }

  test('the colours ease over the motion token, and not at all under reduced motion', async ({ page }) => {
    await open(page, { wallpaper: 'jade', appearance: 'dark' });
    const dur = () => page.locator('.vq-desk').evaluate((el) => getComputedStyle(el).transitionDuration.split(',')[0].trim());
    expect(await dur()).toBe('0.76s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect.poll(dur).toBe('0s');
  });
});
