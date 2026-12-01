import { test, expect, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { E2E } from '../helpers/e2e-env';

const esmImport = new Function('u', 'return import(u)') as (u: string) => Promise<{ installMocks: (page: unknown) => Promise<void> }>;
const mocks = () => esmImport(pathToFileURL(resolve(__dirname, 'fixtures.mjs')).href);

/**
 * Liquid Glass (docs/desktop-os/design-polish.md §7b): the refraction lens on the dock, the composer
 * and Quick settings (Chromium), the frosted fallback, the frame budget over the live Fluid waves
 * (A/B with a Chrome trace → glass-perf.json).
 *   E2E_WEB_URL=http://localhost:3000 npx playwright test -c playwright.local-chromium.config.ts tests/desktop-os/glass.spec.ts --trace off
 */
test.use({ viewport: { width: 1440, height: 900 } });

const OUT = resolve(__dirname, '../../test-results/desktop-os');
const LOOK = 'vq.desktop.look.user-owner-1';

async function open(page: Page, opts: { appearance?: 'light' | 'dark'; lens?: boolean } = {}) {
  await (await mocks()).installMocks(page);
  await page.addInitScript(
    ([k, v, off]) => {
      localStorage.setItem(k, v);
      if (off) localStorage.setItem('vq.glass.lens', 'off');
    },
    [LOOK, JSON.stringify({ wallpaper: 'fluid', appearance: opts.appearance ?? 'light' }), opts.lens === false ? '1' : ''] as const,
  );
  await page.goto(`${E2E.webBase}/dashboard`);
  await expect(page.getByTestId('desktop-agent')).toBeVisible({ timeout: 120_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.mouse.move(700, 300);
}

const backdrop = (page: Page, sel: string) => page.locator(sel).first().evaluate((el) => getComputedStyle(el).backdropFilter);

test.describe('Liquid Glass', () => {
  test('dock and composer refract through an SVG lens; panels frost over the live waves', async ({ page }) => {
    await open(page);
    await expect(page.locator('.vq-dock')).toHaveAttribute('data-lens', 'on');
    await expect(page.locator('.vq-composer2')).toHaveAttribute('data-lens', 'on');
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-vq-lens'))).toBe(true);
    // one map per surface, drawn to its size
    const filter = await page.locator('#vq-lens-dock').evaluate((f) => ({
      disp: !!f.querySelector('feDisplacementMap'),
      map: (f.querySelector('feImage')?.getAttribute('href') ?? '').startsWith('data:image/png'),
      w: Number(f.getAttribute('width')),
    }));
    const dockW = await page.locator('.vq-dock').evaluate((el) => (el as HTMLElement).offsetWidth);
    expect(filter.disp && filter.map).toBe(true);
    expect(filter.w).toBe(dockW);
    expect(await backdrop(page, '.vq-dock')).toContain('url("#vq-lens-dock")');
    expect(await backdrop(page, '.vq-composer2')).toContain('url("#vq-lens-composer")');
    // Quick settings: frosted (not the lens) while the waves move, and the dock drops its lens meanwhile
    await page.getByTestId('menubar-control-center').click();
    const cc = page.getByTestId('control-center');
    await expect(cc).toHaveAttribute('data-lens', 'on');
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-vq-fluid-live'))).toBe(true);
    expect(await backdrop(page, '[data-testid="control-center"]')).toMatch(/^blur\(/);
    expect(await backdrop(page, '.vq-dock')).toBe('none');
    await page.keyboard.press('Escape');
    await expect(cc).toHaveCount(0);
    await expect.poll(() => backdrop(page, '.vq-dock')).toContain('url(');
  });

  test('switched off (or another engine): blur and vibrancy only, no lens', async ({ page }) => {
    await open(page, { lens: false });
    expect(await page.evaluate(() => document.documentElement.hasAttribute('data-vq-lens'))).toBe(false);
    await expect(page.locator('.vq-dock')).not.toHaveAttribute('data-lens', 'on');
    expect(await page.locator('#vq-lens-dock').count()).toBe(0);
    // on a still wallpaper the dock frosts with the vibrancy recipe
    await page.locator('[data-dock-app="leads"]').first().click();
    await expect(page.getByTestId('app-window')).toBeVisible();
    await expect.poll(() => backdrop(page, '.vq-dock')).toMatch(/blur\(\d+px\) saturate\(1\.8\)/);
  });

  test('the composer keeps dark navy text on its light pill in the dark look', async ({ page }) => {
    await open(page, { appearance: 'dark' });
    const ink = await page.locator('.vq-composer2 .vq-composer2__ph').evaluate((el) => getComputedStyle(el).color);
    const lin = (v: number) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    const [r, g, b] = ink.match(/\d+/g)!.map(Number);
    const l = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    // the pill is at least 86% white: the placeholder (quietest text on it) must hold 4.5:1
    expect((0.86 + 0.05) / (l + 0.05)).toBeGreaterThan(4.5);
  });

  test('perf: lens A/B over the live waves (rAF + Chrome trace) → glass-perf.json', async ({ page, browser }) => {
    test.setTimeout(240_000);
    await open(page);
    await page.waitForTimeout(2500);
    const sample = () =>
      page.evaluate(
        () =>
          new Promise<number>((done) => {
            let n = 0;
            const end = performance.now() + 4000;
            const tick = (t: number) => {
              n++;
              if (t < end) requestAnimationFrame(tick);
              else done(n / 4);
            };
            requestAnimationFrame(tick);
          }),
      );
    const lens = (on: boolean) =>
      page.evaluate((v) => (v ? document.documentElement.setAttribute('data-vq-lens', '') : document.documentElement.removeAttribute('data-vq-lens')), on);
    const result: Record<string, unknown> = {};
    for (const scene of ['desk', 'quickSettings'] as const) {
      if (scene === 'quickSettings') {
        await page.getByTestId('menubar-control-center').click();
        await page.waitForTimeout(1200);
      }
      await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline.frame'] });
      const on: number[] = [];
      const off: number[] = [];
      for (let i = 0; i < 3; i++) {
        await lens(true);
        await page.waitForTimeout(400);
        on.push(await sample());
        await lens(false);
        await page.waitForTimeout(400);
        off.push(await sample());
      }
      await lens(true);
      const trace = JSON.parse((await browser.stopTracing()).toString()) as { traceEvents: Array<{ name: string; ph: string }> };
      const drawn = trace.traceEvents.filter((e) => e.name === 'DrawFrame').length;
      const avg = (a: number[]) => Math.round((a.reduce((s, x) => s + x, 0) / a.length) * 10) / 10;
      result[scene] = { lensOnFps: avg(on), lensOffFps: avg(off), on, off, compositorFramesDrawn: drawn, seconds: 24 };
    }
    result.note = 'headless Chromium on the cloud runner (SwiftShader software GL): absolute fps are CPU-bound; the on/off delta is the lens cost';
    mkdirSync(OUT, { recursive: true });
    writeFileSync(resolve(OUT, 'glass-perf.json'), JSON.stringify(result, null, 2));
    console.log('glass perf', JSON.stringify(result));
    const desk = result.desk as { lensOnFps: number; lensOffFps: number };
    expect(desk.lensOnFps).toBeGreaterThan(desk.lensOffFps - 6);
  });
});
