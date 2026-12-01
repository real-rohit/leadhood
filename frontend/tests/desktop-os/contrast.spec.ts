import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { E2E } from '../helpers/e2e-env';
import { mocks, noStream } from './customize-helpers';

/**
 * Every word can be read, in light and in dark (owner, 2026-11-17: "light mode me text dikhta hi
 * nahi"). For each look, walks the main Desktop surfaces (home, dock tooltip, Launchpad, menus,
 * Quick settings, Notification Center, desk drawer, widget menu + gallery, app windows, an AI
 * employee's desktop, the coach tour, the phone tab bar) and the classic pages, and fails when any
 * visible text has WCAG contrast under 4.5:1 (3:1 for large text) against the pixels behind it.
 *
 * How: list every visible, unobscured text box with its colour (× the opacity of its ancestors),
 * hide all text, screenshot, and measure the text colour against the background pixels under each
 * box (10th percentile, so a hairline or icon edge under the box does not decide it).
 * Needs `next dev` on E2E_WEB_URL (mocked API):
 *   E2E_WEB_URL=http://localhost:3000 npx playwright test -c playwright.gpu.tmp.config.ts tests/desktop-os/contrast.spec.ts --trace off
 */

type Fail = { where: string; text: string; ratio: number; need: number; color: string; at: string };
const OUT = resolve(__dirname, '../../test-results/desktop-os');
const LOOK = 'vq.desktop.look.user-owner-1';
/** File-name prefix of the text-hidden screenshots (set per test). */
let shotPrefix = '';

/** Text that WCAG does not hold to a ratio, or that is not really on screen. */
const SKIP = [
  'input', 'textarea', 'select', '[aria-hidden="true"]', '[disabled]', '[data-disabled="true"]', '[data-disabled]', '[aria-disabled="true"]',
  'nextjs-portal', '[data-contrast-skip]', '.vq-wallpaper', 'svg', 'canvas', 'video', 'img',
  // logotypes are exempt (WCAG 1.4.3): the VentaIQ wordmark
  '.app-brand-text',
].join(', ');

export async function contrastFails(page: Page, where: string, scope = 'body'): Promise<{ fails: Fail[]; checked: number; why: Record<string, number> }> {
  // the Next.js dev badge ("1 Issue", from the mocked API's refused socket) is not the product
  await page.evaluate(() => document.querySelectorAll('nextjs-portal').forEach((e) => e.remove()));
  // let every finite animation / transition land first: the boxes and the pixels must be one moment
  await page.evaluate(async () => {
    for (let i = 0; i < 4; i++) {
      const running = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getComputedTiming().iterations !== Infinity);
      if (!running.length) break;
      await Promise.race([Promise.all(running.map((a) => a.finished.catch(() => null))), new Promise((r) => setTimeout(r, 4000))]);
    }
    // JS-driven motion (springs) is not in getAnimations(): wait until the text holds still
    const sample = () => {
      const els = Array.from(document.querySelectorAll('h1, h2, h3, p, span, button, a, label')).filter((e) => e.getClientRects().length).slice(0, 400);
      return els.map((e) => { const r = e.getBoundingClientRect(); return `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)}`; }).join(';');
    };
    let last = sample();
    for (let i = 0, still = 0; i < 30 && still < 2; i++) {
      await new Promise((r) => setTimeout(r, 300));
      const now = sample();
      still = now === last ? still + 1 : 0;
      last = now;
    }
  });
  const { out: boxes, why } = await page.evaluate(
    ({ scope, SKIP }) => {
      const probe = document.createElement('style');
      probe.textContent = '* { pointer-events: auto !important; }';
      document.head.appendChild(probe);
      const out: Array<{ x: number; y: number; w: number; h: number; color: string; alpha: number; large: boolean; text: string }> = [];
      const why: Record<string, number> = {};
      const drop = (k: string) => { why[k] = (why[k] ?? 0) + 1; };
      try {
        for (const root of Array.from(document.querySelectorAll(scope))) {
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const text = n.textContent?.trim();
            if (!text || !/[\p{L}\p{N}]/u.test(text)) continue;
            const el = n.parentElement!;
            const skipped = el.closest(SKIP);
            if (skipped) { drop(`skip:${skipped.tagName}.${String(skipped.className).slice(0, 24)}[${[...skipped.attributes].map((a) => a.name).filter((a) => /aria-hidden|disabled|inert/.test(a)).join(",")}]`); continue; }
            const cs = getComputedStyle(el);
            if (cs.visibility === 'hidden' || cs.display === 'none') continue;
            let op = 1;
            for (let a: Element | null = el; a; a = a.parentElement) op *= Number(getComputedStyle(a).opacity);
            if (op < 0.05) { drop("transparent"); continue; }
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const raw of Array.from(range.getClientRects())) {
              if (raw.width < 4 || raw.height < 6) continue;
              // what is really shown: the box cut by the viewport and every clipping ancestor
              let [x1, y1, x2, y2] = [Math.max(0, raw.left), Math.max(0, raw.top), Math.min(innerWidth, raw.right), Math.min(innerHeight, raw.bottom)];
              let clipBy = '';
              for (let a: Element | null = el.parentElement; a; a = a.parentElement) {
                const s = getComputedStyle(a);
                if (s.overflowX === 'visible' && s.overflowY === 'visible' && s.clipPath === 'none') continue;
                const c = a.getBoundingClientRect();
                const before = (x2 - x1) * (y2 - y1);
                [x1, y1, x2, y2] = [Math.max(x1, c.left), Math.max(y1, c.top), Math.min(x2, c.right), Math.min(y2, c.bottom)];
                if ((x2 - x1) * (y2 - y1) < before) clipBy = `${a.tagName}.${String(a.className).slice(0, 30)}`;
              }
              if (x2 - x1 < 4 || (y2 - y1) < raw.height * 0.6) { drop(`clipped:${clipBy}`); continue; }
              const r = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
              const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
              // on top at its centre (not under a window, not scrolled out of its box)
              // Walk down the stack: transparent layers (a full-screen pointer-events:none overlay, the
              // Launchpad veil resting at opacity 0.002) do not hide it; the first one that paints does.
              const seen = (e: Element) => {
                for (let a: Element | null = e; a; a = a.parentElement) {
                  const s = getComputedStyle(a);
                  if (Number(s.opacity) < 0.05 || s.visibility === 'hidden') return false;
                }
                return true;
              };
              const paints = (e: Element) => {
                const s = getComputedStyle(e);
                // rgb()/rgba() or color(srgb … / a) (what color-mix computes to)
                const parts = s.backgroundColor.match(/\(([^)]+)\)/)?.[1].replace(/^srgb\s+/, '').split(/[ ,/]+/).filter(Boolean).map(Number);
                // any visible fill counts: text under a menu's scrim is inactive, not "on screen"
                return (parts && (parts[3] ?? 1) > 0) || s.backgroundImage !== 'none' || s.backdropFilter !== 'none';
              };
              let onTop = false;
              for (const e of document.elementsFromPoint(cx, cy)) {
                if (e === el || el.contains(e) || e.contains(el)) { onTop = true; break; }
                if (seen(e) && paints(e)) break;
              }
              if (!onTop) { drop("covered"); continue; }
              const size = parseFloat(cs.fontSize);
              const bold = Number(cs.fontWeight) >= 700;
              out.push({ x: r.x, y: r.y, w: r.width, h: r.height, color: cs.color, alpha: op, large: size >= 24 || (bold && size >= 18.66), text: text.slice(0, 40) });
            }
          }
        }
      } finally {
        probe.remove();
      }
      return { out, why };
    },
    { scope, SKIP },
  );
  const hide = await page.addStyleTag({ content: 'html *, html *::placeholder, html *::before, html *::after { color: transparent !important; text-shadow: none !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important; text-decoration-color: transparent !important; transition: none !important; }' });
  await page.waitForTimeout(80);
  mkdirSync(resolve(OUT, 'contrast-shots'), { recursive: true });
  const shot = (await page.screenshot({ path: resolve(OUT, 'contrast-shots', `${shotPrefix}${where.replace(/[^\w-]+/g, '_')}.png`) })).toString('base64');
  await hide.evaluate((el) => (el as unknown as HTMLElement).remove());
  const fails = await page.evaluate(
    async ({ shot, boxes, where }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${shot}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      const scale = img.width / innerWidth;
      const lin = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      const lum = (r: number, g: number, b: number) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      const out: Array<{ where: string; text: string; ratio: number; need: number; color: string; at: string }> = [];
      for (const b of boxes) {
        // rgb()/rgba() in 0–255, or color(srgb r g b / a) in 0–1 (color-mix results)
        const m = b.color.match(/^(rgba?|color)\(([^)]+)\)/);
        if (!m) throw new Error(`unparsed text colour ${b.color} for "${b.text}"`);
        const nums = m[2].replace(/^srgb\s+/, '').split(/[ ,/]+/).filter(Boolean).map(Number);
        const k = m[1] === 'color' ? 255 : 1;
        const [tr, tg, tb] = nums.slice(0, 3).map((v) => v * k);
        const ca = nums[3] ?? 1;
        const ta = ca * b.alpha;
        const x = Math.max(0, Math.floor(b.x * scale));
        const y = Math.max(0, Math.floor(b.y * scale));
        const w = Math.max(1, Math.min(c.width - x, Math.ceil(b.w * scale)));
        const h = Math.max(1, Math.min(c.height - y, Math.ceil(b.h * scale)));
        const data = ctx.getImageData(x, y, w, h).data;
        const ratios: number[] = [];
        for (let i = 0; i < data.length; i += 4 * 3) {
          const br = data[i], bg = data[i + 1], bb = data[i + 2];
          const fr = tr * ta + br * (1 - ta), fg = tg * ta + bg * (1 - ta), fb = tb * ta + bb * (1 - ta);
          const l1 = lum(fr, fg, fb), l2 = lum(br, bg, bb);
          ratios.push((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05));
        }
        ratios.sort((p, q) => p - q);
        const ratio = ratios[Math.floor(ratios.length * 0.1)] ?? 21;
        const need = b.large ? 3 : 4.5;
        if (ratio < need) out.push({ where, text: b.text, ratio: Math.round(ratio * 100) / 100, need, color: `${b.color} ×${Math.round(b.alpha * 100) / 100}`, at: `${Math.round(b.x)},${Math.round(b.y)}` });
      }
      return out;
    },
    { shot, boxes, where },
  );
  // one line per text (a wrapped label has a box per line)
  const seen = new Set<string>();
  return { fails: fails.filter((f) => (seen.has(f.text + f.where) ? false : (seen.add(f.text + f.where), true))), checked: boxes.length, why };
}

/** Until the element is fully opaque and holds still (window genie / Spaces slide finished). */
async function settle(page: Page, sel: string) {
  await page
    .waitForFunction(
      async (sel) => {
        const all = document.querySelectorAll(sel);
        const el = all[all.length - 1];
        if (!el) return false;
        let op = 1;
        for (let a: Element | null = el; a; a = a.parentElement) op *= Number(getComputedStyle(a).opacity);
        const a = el.getBoundingClientRect();
        await new Promise((r) => setTimeout(r, 250));
        const b = el.getBoundingClientRect();
        return op > 0.98 && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 && Math.abs(a.width - b.width) < 0.5;
      },
      sel,
      { timeout: 30_000, polling: 300 },
    )
    .catch(() => {});
  await page.waitForTimeout(400);
}

const report = (fails: Fail[]) => fails.map((f) => `${f.where}: "${f.text}" ${f.ratio}:1 < ${f.need}:1 (${f.color} at ${f.at})`).join('\n');

async function openDesk(page: Page, look: { wallpaper: string; appearance: string }, opts: { coach?: boolean } = {}) {
  const m = await mocks();
  m.resetDesks();
  await m.installMocks(page, { desktop: true, desks: true, coach: !!opts.coach, ...(opts.coach ? { prefs: { enabled: true } } : {}) });
  await noStream(page);
  await page.addInitScript(([k, v]) => localStorage.setItem(k, v), [LOOK, JSON.stringify(look)] as const);
  await page.goto(`${E2E.webBase}/dashboard`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.vq-desk', { timeout: 180_000 });
  await expect(page.locator('.vq-desk')).toHaveAttribute('data-appearance', look.appearance === 'auto' ? /.+/ : look.appearance);
  await expect(page.locator('.vq-desk')).toHaveAttribute('data-wtheme', /.+/, { timeout: 30_000 });
  await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  await page.mouse.move(5, 400);
  await page.waitForTimeout(2500);
}

const LOOKS = [
  { name: 'fluid-light', look: { wallpaper: 'fluid', appearance: 'light' } },
  { name: 'makrana-light', look: { wallpaper: 'makrana', appearance: 'light' } },
  { name: 'galaxy-light', look: { wallpaper: 'galaxy', appearance: 'light' } },
  { name: 'fluid-dark', look: { wallpaper: 'fluid', appearance: 'dark' } },
  { name: 'galaxy-dark', look: { wallpaper: 'galaxy', appearance: 'dark' } },
  { name: 'sandstone-dark', look: { wallpaper: 'sandstone', appearance: 'dark' } },
] as const;

const save = (name: string, data: unknown) => {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(resolve(OUT, `contrast-${name}.json`), JSON.stringify(data, null, 2));
};

test.describe.configure({ timeout: 420_000 });

for (const L of LOOKS) {
  test.describe(`contrast ${L.name}`, () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('desktop surfaces: every word reads', async ({ page }) => {
      shotPrefix = `${L.name}-`;
      await openDesk(page, L.look);
      const fails: Fail[] = [];
      const counts: Record<string, number> = {};
      const whys: Record<string, Record<string, number>> = {};
      const check = async (where: string, scope = 'body') => {
        const r = await contrastFails(page, where, scope);
        counts[where] = r.checked;
        whys[where] = r.why;
        fails.push(...r.fails);
      };
      const esc = async () => {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(600);
      };

      await check('home');

      // dock tooltip
      const dockBtn = page.locator('[data-dock-app="tasks"] .vq-dock__btn').first();
      if (await dockBtn.count()) {
        const b = (await dockBtn.boundingBox())!;
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 6 });
        await page.waitForTimeout(900);
        await check('dock-tooltip', '.vq-dock .vq-tip');
        await page.mouse.move(5, 400);
      }

      // menubar: the brand menu, Quick settings, Notification Center
      for (const [id, where] of [
        ['menubar-trigger-brand', 'brand-menu'],
        ['menubar-trigger-go', 'go-menu'],
        ['menubar-control-center', 'control-center'],
        ['menubar-clock', 'notifications'],
      ] as const) {
        const btn = page.getByTestId(id).first();
        if (!(await btn.count()) || !(await btn.isVisible())) continue;
        await btn.click();
        await page.waitForTimeout(900);
        await check(where);
        await esc();
      }

      // Launchpad
      await page.locator('[data-dock-app="launchpad"]').first().click();
      await page.waitForTimeout(1300);
      await check('launchpad');
      await esc();

      // dock popovers: the agent (Veda) and the dashboards stack
      for (const [app, where] of [
        ['agent', 'agent-popover'],
        ['dashboards-stack', 'dashboards-stack'],
      ] as const) {
        const btn = page.locator(`[data-dock-app="${app}"] .vq-dock__btn, [data-dock-app="${app}"] button`).first();
        if (!(await btn.count()) || !(await btn.isVisible())) continue;
        await btn.click();
        await page.waitForTimeout(1200);
        await check(where);
        await esc();
        await page.mouse.click(5, 400);
        await page.waitForTimeout(500);
      }

      // widget context menu, then the gallery
      const widget = page.locator('[data-widget]').first();
      if (await widget.count()) {
        await widget.click({ button: 'right' });
        await page.waitForTimeout(700);
        await check('widget-menu');
        const edit = page.getByRole('menuitem', { name: 'Edit widgets' });
        if (await edit.count()) {
          await edit.click();
          await page.waitForTimeout(700);
          await check('widgets-edit');
          const add = page.getByTestId('widgets-add');
          if (await add.count()) {
            await add.click();
            await page.waitForTimeout(1000);
            await check('widget-gallery');
            await esc();
          }
          await esc();
          const done = page.getByRole('button', { name: 'Done' });
          if (await done.count()) await done.first().click().catch(() => {});
          await page.waitForTimeout(500);
        } else await esc();
      }

      // desk drawer
      await page.mouse.click(1440 / 2, 900 - 200);
      await page.keyboard.press('Control+ArrowDown');
      await page.waitForTimeout(1300);
      if (await page.getByTestId('desk-drawer').isVisible().catch(() => false)) await check('desk-drawer');
      await esc();
      // close it with its own button (it pushes the desktop down while open; Ctrl+↑ opens Mission Control)
      const close = page.getByTestId('desk-drawer-close');
      if (await close.isVisible().catch(() => false)) await close.click({ timeout: 3000 }).catch(() => {});
      await expect(page.getByTestId('desk-drawer')).toHaveCount(0, { timeout: 10_000 });
      if (await page.getByTestId('mission-control').isVisible().catch(() => false)) await esc();

      // an AI employee's desktop
      const emp = page.getByTestId('employee-dock-emp-arjun');
      if (await emp.count()) {
        await emp.click();
        await expect(page.getByTestId('employee-desktop-emp-arjun')).toBeVisible();
        await page.mouse.move(5, 400);
        await settle(page, '[data-testid="employee-desktop-emp-arjun"] .vq-de-hero__name');
        await check('employee-desktop');
        await page.keyboard.press('Control+ArrowLeft');
        await page.waitForTimeout(1000);
      }

      // app windows
      for (const [app, heading] of [
        ['leads', 'Leads & Sales Pipeline'],
        ['tasks', null],
      ] as const) {
        const btn = page.locator(`[data-dock-app="${app}"] .vq-dock__btn`).first();
        if (!(await btn.count())) continue;
        await btn.click();
        const win = page.getByTestId('app-window').last();
        await expect(win).toBeVisible({ timeout: 120_000 });
        if (heading) await expect(win.getByRole('heading', { name: heading })).toBeVisible({ timeout: 120_000 });
        await page.mouse.move(5, 400);
        await settle(page, '[data-testid="app-window"] .vq-window__name');
        await check(`window-${app}`);
      }

      // Mission Control over the open windows
      await page.keyboard.press('Control+ArrowUp');
      if (await page.getByTestId('mission-control').waitFor({ state: 'visible', timeout: 4000 }).then(() => true, () => false)) {
        await page.waitForTimeout(1500);
        await check('mission-control');
        await esc();
      }

      save(`${L.name}-desktop`, { counts, whys, fails });
      expect(counts.home ?? 0, 'home text checked').toBeGreaterThan(20);
      expect(fails, report(fails)).toEqual([]);
    });

    test('coach tour reads', async ({ page }) => {
      shotPrefix = `${L.name}-coach-`;
      await openDesk(page, L.look, { coach: true });
      const tour = page.getByTestId('coach-mark');
      await expect(tour).toBeVisible({ timeout: 30_000 });
      const fails: Fail[] = [];
      for (let i = 0; i < 3; i++) {
        await page.waitForTimeout(900);
        fails.push(...(await contrastFails(page, `coach-${i}`, '[data-testid="coach-mark"]')).fails);
        const next = page.getByTestId('coach-next');
        if (!(await next.count())) break;
        await next.click();
      }
      expect(fails, report(fails)).toEqual([]);
    });

    test('phone: home and tabs read', async ({ browser }) => {
      shotPrefix = `${L.name}-phone-`;
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const page = await ctx.newPage();
      await openDesk(page, L.look);
      const fails: Fail[] = [];
      fails.push(...(await contrastFails(page, 'phone-home')).fails);
      const tabs = page.locator('[data-testid="mobile-tabbar"] .vq-tab');
      const n = await tabs.count();
      for (let i = 1; i < n; i++) {
        await tabs.nth(i).click();
        await page.waitForTimeout(1300);
        fails.push(...(await contrastFails(page, `phone-tab-${i}`)).fails);
      }
      await ctx.close();
      expect(fails, report(fails)).toEqual([]);
    });
  });
}

test.describe('contrast classic pages', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const path of ['/dashboard', '/dashboard/leads', '/dashboard/settings/organization/ai-employees']) {
    test(`${path} reads`, async ({ page }) => {
      const m = await mocks();
      await m.installMocks(page, { desktop: false });
      await noStream(page);
      await page.goto(`${E2E.webBase}${path}`, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('main, [class*="AppShell"]', { timeout: 180_000 });
      await page.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
      await page.waitForTimeout(4000);
      const r = await contrastFails(page, path);
      save(`classic${path.replace(/\//g, '-')}`, r);
      expect(r.checked).toBeGreaterThan(5);
      expect(r.fails, report(r.fails)).toEqual([]);
    });
  }
});
