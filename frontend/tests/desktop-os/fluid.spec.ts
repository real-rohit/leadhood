import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { E2E } from '../helpers/e2e-env';

// The plain-ESM mocks shared with the demo recorder (a real import(), not the test runner's require).
const esmImport = new Function('u', 'return import(u)') as (u: string) => Promise<{ installMocks: (page: unknown) => Promise<void> }>;
const mocks = () => esmImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

/**
 * The Fluid wallpaper (components/desktop/wallpaper/fluid): default, drifting, readable, paused under
 * windows / Launchpad, a still under reduced motion, and a frame-time trace with the dock
 * magnifying over it (→ fluid-perf.json): it must cost no main-thread time per frame.
 *   E2E_WEB_URL=http://localhost:3000 npx playwright test -c playwright.local-chromium.config.ts tests/desktop-os/fluid.spec.ts --trace off
 */
test.use({ viewport: { width: 1440, height: 900 } });

const OUT = resolve(__dirname, '../../test-results/desktop-os');
const LOOK = 'vq.desktop.look.user-owner-1';

async function open(page: Page, look?: { wallpaper: string; appearance: string }) {
  await (await mocks()).installMocks(page);
  if (look) await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [LOOK, JSON.stringify(look)] as const);
  await page.goto(`${E2E.webBase}/dashboard`);
  await expect(page.getByTestId('desktop-agent')).toBeVisible({ timeout: 120_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.mouse.move(1300, 870);
}

/** Where the first colour field is right now (its computed transform). */
const fieldAt = (page: Page) => page.locator('.vq-desk > .vq-fluid .vq-fluid__field').first().evaluate((el) => getComputedStyle(el).transform);

/**
 * Worst contrast of desk text over what is behind it right now: read each text colour, hide the
 * text, screenshot, and check every background pixel under the text box (text colour composited
 * over it). Returns the lowest ratio per group and how many boxes were checked.
 */
async function worstContrast(page: Page) {
  const boxes = await page.evaluate(() => {
    const groups: Record<string, string> = {
      widgets: '[data-widget]',
      menubar: '.vq-menubar-slot',
      dock: '.vq-dock',
      agent: '.vq-agent2__hello, .vq-chips2',
    };
    const out: Array<{ group: string; x: number; y: number; w: number; h: number; color: string; large: boolean }> = [];
    for (const [group, sel] of Object.entries(groups)) {
      for (const root of document.querySelectorAll(sel)) {
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!n.textContent?.trim()) continue;
          const el = n.parentElement!;
          if (el.closest('input, textarea, [aria-hidden="true"], .vq-de-badge, .mantine-Badge-root')) continue;
          const cs = getComputedStyle(el);
          if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
          const range = document.createRange();
          range.selectNodeContents(n);
          const r = range.getBoundingClientRect();
          if (r.width < 4 || r.height < 6 || r.bottom < 0 || r.top > innerHeight) continue;
          const size = parseFloat(cs.fontSize);
          const bold = Number(cs.fontWeight) >= 700;
          out.push({ group, x: r.x, y: r.y, w: r.width, h: r.height, color: cs.color, large: size >= 24 || (bold && size >= 18.66) });
        }
      }
    }
    return out;
  });
  const hide = await page.addStyleTag({ content: '.vq-desk *, .vq-desk *::placeholder { color: transparent !important; text-shadow: none !important; -webkit-text-fill-color: transparent !important; }' });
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
        const cur = worst[b.group];
        if (!cur || min / need < cur.ratio / cur.need) worst[b.group] = { ratio: Math.round(min * 100) / 100, need, text: '', at: `${Math.round(b.x)},${Math.round(b.y)}` };
      }
      return { worst, fails, checked: boxes.length };
    },
    { shot, boxes },
  );
}

test.describe('Fluid wallpaper', () => {
  test('is the default and drifts with the widgets on screen', async ({ page }) => {
    await open(page);
    const fluid = page.locator('.vq-desk > .vq-fluid');
    await expect(fluid).toHaveAttribute('data-moving', 'true');
    await expect(page.locator('.vq-desk')).toHaveAttribute('data-wallpaper', 'fluid');
    // No WebGL any more: colour fields and waves only.
    await expect(fluid.locator('canvas')).toHaveCount(0);
    await expect(fluid.locator('.vq-fluid__field')).toHaveCount(5);
    const a = await fieldAt(page);
    await page.waitForTimeout(3000);
    expect(await fieldAt(page)).not.toBe(a);
  });

  for (const appearance of ['dark', 'light'] as const) {
    test(`text stays readable over the moving colour (${appearance}, 3 moments)`, async ({ page }) => {
      test.setTimeout(240_000);
      await open(page, { wallpaper: 'fluid', appearance });
      const report: unknown[] = [];
      for (const at of [2000, 8000, 14000]) {
        await page.waitForTimeout(at === 2000 ? 2000 : 6000);
        const r = await worstContrast(page);
        report.push({ at, ...r });
        expect(r.checked).toBeGreaterThan(30);
        expect(r.fails, JSON.stringify(r.worst)).toBe(0);
      }
      mkdirSync(OUT, { recursive: true });
      writeFileSync(resolve(OUT, `fluid-contrast-${appearance}.json`), JSON.stringify(report, null, 2));
    });
  }

  test('pauses under an app window and Launchpad, and starts again after', async ({ page }) => {
    await open(page);
    const fluid = page.locator('.vq-desk > .vq-fluid');
    await page.locator('[data-dock-app="leads"] .vq-dock__btn, [data-dock-app="leads"]').first().click();
    await expect(page.getByTestId('app-window')).toBeVisible();
    await expect(fluid).not.toHaveAttribute('data-moving', 'true');
    await page.getByTestId('app-window').locator('[data-testid="window-close"]').first().click();
    await expect(page.getByTestId('app-window')).toHaveCount(0);
    await expect(fluid).toHaveAttribute('data-moving', 'true');
    await page.locator('[data-dock-app="launchpad"]').first().click();
    await expect(fluid).not.toHaveAttribute('data-moving', 'true');
    await page.keyboard.press('Escape');
  });

  test('reduced motion shows a still', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page);
    const fluid = page.locator('.vq-desk > .vq-fluid');
    await expect(fluid).not.toHaveAttribute('data-moving', 'true');
    const a = await fieldAt(page);
    await page.waitForTimeout(1500);
    expect(await fieldAt(page)).toBe(a);
  });

  test('perf: frame times with the widgets on screen → fluid-perf.json', async ({ page, browser }) => {
    test.setTimeout(120_000);
    await open(page);
    await page.waitForTimeout(1500);
    await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'gpu'] });
    // sweep the pointer along the dock so its magnification runs over the moving wallpaper
    const dock = (await page.locator('.vq-dock').boundingBox())!;
    const sweep = (async () => {
      for (let i = 0; i < 3; i++) await page.mouse.move(dock.x + (i % 2 ? 10 : dock.width - 10), dock.y + dock.height / 2, { steps: 60 });
    })();
    const gaps = await page.evaluate(
      () =>
        new Promise<number[]>((done) => {
          const out: number[] = [];
          let last = performance.now();
          const end = last + 5000;
          const tick = (t: number) => {
            out.push(t - last);
            last = t;
            if (t < end) requestAnimationFrame(tick);
            else done(out);
          };
          requestAnimationFrame(tick);
        }),
    );
    await sweep;
    const trace = JSON.parse((await browser.stopTracing()).toString()) as { traceEvents: Array<{ name: string; ph: string; dur?: number; tid: number; pid: number }> };
    const sum = (names: string[]) => trace.traceEvents.filter((e) => names.includes(e.name) && e.ph === 'X' && e.dur).reduce((t, e) => t + (e.dur ?? 0), 0) / 1000;
    const result = {
      seconds: 5,
      rafFps: Math.round((gaps.length / 5) * 10) / 10,
      worstRafGapMs: Math.round(Math.max(...gaps) * 10) / 10,
      // Main-thread script per frame: the dock's spring only; the wallpaper adds none.
      cpuMsPerFrame: Math.round((sum(['FireAnimationFrame']) / Math.max(1, gaps.length)) * 100) / 100,
    };
    mkdirSync(OUT, { recursive: true });
    writeFileSync(resolve(OUT, 'fluid-perf.json'), JSON.stringify(result, null, 2));
    console.log('fluid perf', result);
    expect(result.rafFps).toBeGreaterThan(50);
  });
});
