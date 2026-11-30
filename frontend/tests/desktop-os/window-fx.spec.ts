import { mkdirSync, readdirSync, statSync, writeFileSync, existsSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { cpus } from 'node:os';
import { spawnSync } from 'node:child_process';
import { test, expect, type Page, type BrowserContext, chromium } from '@playwright/test';
import { build } from 'esbuild';
import { mantineColors } from '../../src/theme/tokens.generated';

/**
 * window-fx bench: bundles src/components/desktop/window-fx/demo (a mock desktop with three
 * windows and a dock) with esbuild and drives every effect through `window.__fx`.
 * No next dev, no backend. Writes to docs/desktop-os/media/fx/:
 *   genie-frames.png (frame-by-frame strip), mission-control.png, perf.json and
 *   genie-mission-control.mp4 (H.264, needs ffmpeg).
 *
 *   cd frontend && npx playwright test tests/desktop-os/window-fx.spec.ts --trace off
 */
const SRC = resolve(__dirname, '../../src');
const MEDIA = resolve(__dirname, '../../../docs/desktop-os/media/fx');
const ORIGIN = 'http://fx.bench';
let JS = '';
let CSS = '';

test.describe.configure({ mode: 'serial' });
// Cloud sessions ship one pre-installed Chromium; elsewhere Playwright's own is used.
const EXEC = process.env.PW_CHROMIUM_PATH || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
test.use({ launchOptions: { executablePath: EXEC } });

test.beforeAll(async () => {
  mkdirSync(MEDIA, { recursive: true });
  const out = await build({
    entryPoints: [resolve(SRC, 'components/desktop/window-fx/demo/entry.tsx')],
    bundle: true,
    write: false,
    outdir: 'out',
    format: 'iife',
    jsx: 'automatic',
    minify: true,
    // The profile reads the member's Desktop prefs (prefs/sync → api client reads process.env).
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    loader: { '.css': 'css' },
    plugins: [
      {
        name: 'alias',
        setup(b) {
          b.onResolve({ filter: /^@\/i18n\/app$/ }, () => ({ path: resolve(SRC, 'components/desktop/window-fx/demo/i18n-stub.ts') }));
          b.onResolve({ filter: /^@\// }, (a) => b.resolve('./' + a.path.slice(2), { resolveDir: SRC, kind: a.kind }));
        },
      },
    ],
    logLevel: 'error',
  });
  JS = out.outputFiles.find((f) => f.path.endsWith('.js'))!.text;
  CSS = out.outputFiles.find((f) => f.path.endsWith('.css'))?.text ?? '';
});

// The wallpaper's base colour (token) paints before the bundle runs: no white first frame.
const BASE = mantineColors.primary[9];
const HTML = () =>
  `<!doctype html><html style="background:${BASE}"><head><meta charset="utf-8"><style>${CSS}</style></head><body style="margin:0;background:${BASE}"><div id="root"></div><script src="/bench.js"></script></body></html>`;

/** Mean channel difference (0–255) between two PNG screenshots of the same size, measured in the page. */
async function meanDiff(page: Page, a: Buffer, b: Buffer): Promise<number> {
  return page.evaluate(async ([x, y]) => {
    const load = (b64: string) =>
      new Promise<HTMLImageElement>((res) => {
        const i = new Image();
        i.onload = () => res(i);
        i.src = `data:image/png;base64,${b64}`;
      });
    const px = (im: HTMLImageElement) => {
      const c = document.createElement('canvas');
      c.width = im.width;
      c.height = im.height;
      const g = c.getContext('2d')!;
      g.drawImage(im, 0, 0);
      return g.getImageData(0, 0, im.width, im.height).data;
    };
    const [da, db] = (await Promise.all([load(x), load(y)])).map(px);
    let sum = 0;
    for (let i = 0; i < da.length; i += 4) sum += (Math.abs(da[i] - db[i]) + Math.abs(da[i + 1] - db[i + 1]) + Math.abs(da[i + 2] - db[i + 2])) / 3;
    return sum / (da.length / 4);
  }, [a.toString('base64'), b.toString('base64')]);
}

async function openBench(page: Page, opts: { cores?: number; profile?: 'full' | 'lite' | 'off' | null } = {}) {
  if (process.env.FX_DEBUG) {
    page.on('console', (m) => console.log('CONSOLE', m.type(), m.text()));
    page.on('pageerror', (e) => console.log('PAGEERR', e.message));
  }
  await page.route(`${ORIGIN}/**`, (route) => {
    const u = route.request().url();
    if (u.endsWith('/bench.js')) return route.fulfill({ contentType: 'text/javascript', body: JS });
    return route.fulfill({ contentType: 'text/html', body: HTML() });
  });
  // This CI box has 4 cores, which the profile treats as low-end: report a desktop by default.
  const cores = opts.cores ?? 8;
  await page.addInitScript((c) => Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => c }), cores);
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => !!(window as unknown as { __fx?: unknown }).__fx);
  if (opts.profile !== undefined) await page.evaluate((p) => fx().forceFxProfile(p), opts.profile);
}

declare global {
  var fx: () => any;
}
const FX_GLOBAL = () => {
  (window as any).fx = () => (window as any).__fx;
};

const vis = (page: Page, id: string) => page.locator(`[data-testid="win-${id}"]`).evaluate((el) => getComputedStyle(el).visibility);

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(FX_GLOBAL);
});

test('genie minimise and restore: WebGL mesh, real window hidden then shown, no flicker', async ({ page }) => {
  await openBench(page);
  // Watch every frame: the window and the canvas must never both be missing (= a blank frame).
  await page.evaluate(() => {
    (window as any).__blank = 0;
    (window as any).__both = 0;
    const tick = () => {
      const w = document.querySelector('[data-testid="win-leads"]') as HTMLElement;
      const c = document.querySelector('.vq-fx-canvas');
      // Once the restore canvas is up, the window must never be missing from the screen
      // (hidden with no canvas) until the restore has finished.
      if ((window as any).__watch && c) (window as any).__started = true;
      if ((window as any).__watch && (window as any).__started && !c && getComputedStyle(w).visibility === 'hidden') (window as any).__blank++;
      // …and never on screen together with its ghost (the ghost is the only layer until the swap).
      if ((window as any).__watch && c && getComputedStyle(w).visibility !== 'hidden') (window as any).__both++;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.evaluate(() => {
    (window as any).__sawCanvas = false;
    new MutationObserver(() => {
      if (document.querySelector('.vq-fx-canvas')) (window as any).__sawCanvas = true;
    }).observe(document.body, { childList: true });
  });
  const res = await page.evaluate(() => fx().minimize('leads', 'genie'));
  expect(res).toBe('genie');
  expect(await page.evaluate(() => (window as any).__sawCanvas)).toBe(true);
  const s = await page.evaluate(() => fx().stats());
  expect(s.renderer).toBe('webgl');
  expect(s.durationMs).toBeGreaterThan(450);
  expect(await vis(page, 'leads')).toBe('hidden');
  await expect(page.locator('.vq-fx-canvas')).toHaveCount(0);

  await page.evaluate(() => ((window as any).__watch = true));
  const back = await page.evaluate(() => fx().restore('leads', 'genie'));
  await page.evaluate(() => ((window as any).__watch = false));
  expect(back).toBe('genie');
  expect(await vis(page, 'leads')).toBe('visible');
  expect(await page.evaluate(() => (window as any).__started)).toBe(true);
  expect(await page.evaluate(() => (window as any).__blank)).toBe(0);
  expect(await page.evaluate(() => (window as any).__both)).toBe(0);
});

test('genie frame by frame (WebGL + 2D fallback) → genie-frames.png', async ({ page }) => {
  await openBench(page);
  const ps = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 0.97];
  const shots: Buffer[] = [];
  for (const p of ps) {
    expect(await page.evaluate((v) => fx().genieStill('tasks', v), p)).toBe('webgl');
    shots.push(await page.screenshot());
  }
  // Tail: on the last frame nothing of the ghost is left over the icon.
  const icon = await page.getByTestId('icon-tasks').boundingBox();
  const iconClip = { x: icon!.x - 12, y: icon!.y - 40, width: icon!.width + 24, height: icon!.height + 52 };
  await page.evaluate(() => fx().clearStill('tasks'));
  const bare = await page.screenshot({ clip: iconClip });
  await page.evaluate(() => fx().genieStill('tasks', 1));
  expect(await meanDiff(page, bare, await page.screenshot({ clip: iconClip }))).toBeLessThan(1);
  await page.evaluate(() => fx().clearStill('tasks'));

  // 2D canvas fallback: same picture at rest (content, not an empty shape), same curve mid-way.
  const win = await page.getByTestId('win-tasks').boundingBox();
  const winClip = { x: win!.x, y: win!.y, width: win!.width, height: win!.height };
  await page.evaluate(() => fx().genieStill('tasks', 0));
  const gl0 = await page.screenshot({ clip: winClip });
  await page.evaluate(() => fx().genieStill('tasks', 0, '2d'));
  const c2d0 = await page.screenshot({ clip: winClip });
  const d2d = await meanDiff(page, gl0, c2d0);
  console.log('window-fx 2D vs WebGL at rest: mean channel diff', d2d.toFixed(2));
  expect(d2d).toBeLessThan(3);
  expect(await page.evaluate(() => fx().genieStill('tasks', 0.45, '2d'))).toBe('2d');
  await page.screenshot({ path: resolve(MEDIA, 'genie-2d-fallback.png') });
  await page.evaluate(() => fx().clearStill('tasks'));
  // Contact sheet: eight frames (4 × 2), made in the page.
  const sheet = await page.evaluate(async (pngs) => {
    const imgs = await Promise.all(
      pngs.map(
        (b64) =>
          new Promise<HTMLImageElement>((res) => {
            const i = new Image();
            i.onload = () => res(i);
            i.src = `data:image/png;base64,${b64}`;
          }),
      ),
    );
    const w = 480;
    const h = Math.round((imgs[0].height / imgs[0].width) * w);
    const c = document.createElement('canvas');
    c.width = w * 4;
    c.height = h * 2;
    const g = c.getContext('2d')!;
    imgs.forEach((im, k) => g.drawImage(im, (k % 4) * w, Math.floor(k / 4) * h, w, h));
    return c.toDataURL('image/png').split(',')[1];
  }, shots.map((b) => b.toString('base64')));
  writeFileSync(resolve(MEDIA, 'genie-frames.png'), Buffer.from(sheet, 'base64'));
});

test('snapshot = what the member sees (scrolled table, rounded window) — pixel diff', async ({ page }) => {
  await openBench(page);
  const clip = { x: 60, y: 70, width: 560, height: 380 };
  // Only the Leads window in that area (the others overlap it).
  await page.evaluate(() => ['tasks', 'inbox'].forEach((id) => ((document.querySelector(`[data-testid="win-${id}"]`) as HTMLElement).style.visibility = 'hidden')));
  const real = await page.screenshot({ clip, path: resolve(__dirname, '../../test-results/window-fx-real.png') });
  await page.evaluate(() => fx().genieStill('leads', 0));
  const snap = await page.screenshot({ clip, path: resolve(MEDIA, 'genie-scrolled-p0.png') });
  await page.evaluate(() => fx().clearStill('leads'));
  const diff = await meanDiff(page, real, snap);
  // Mean channel difference (0–255): text anti-aliasing differs a little, layout must not.
  console.log('window-fx snapshot vs real: mean channel diff', diff.toFixed(2));
  expect(diff).toBeLessThan(4);

  // A window that is already hidden (minimised, no cached picture) must still snapshot with its
  // content, not as an empty box.
  await page.evaluate(() => {
    fx().dropSnapshot('leads');
    fx().windowFx.hide(document.querySelector('[data-testid="win-leads"]'));
  });
  await page.evaluate(() => fx().genieStill('leads', 0));
  const fromHidden = await page.screenshot({ clip });
  await page.evaluate(() => fx().clearStill('leads'));
  const dh = await meanDiff(page, real, fromHidden);
  console.log('window-fx snapshot of a hidden window vs real: mean channel diff', dh.toFixed(2));
  expect(dh).toBeLessThan(4);
});

test('scale effect, open-from-icon zoom, close', async ({ page }) => {
  await openBench(page);
  expect(await page.evaluate(() => fx().minimize('inbox', 'scale'))).toBe('scale');
  expect(await vis(page, 'inbox')).toBe('hidden');
  expect(await page.evaluate(() => fx().restore('inbox', 'scale'))).toBe('scale');
  expect(await vis(page, 'inbox')).toBe('visible');
  await page.evaluate(() => fx().closeWin('inbox'));
  await expect(page.getByTestId('win-inbox')).toHaveCount(0);
});

test('dock launch bounce repeats until ready, then the window zooms open', async ({ page }) => {
  await openBench(page);
  const icon = page.getByTestId('icon-reports');
  const done = page.evaluate(() => fx().launch('reports'));
  // Sample the icon's lift for ~0.8 s: it must leave the dock line and come back, more than once.
  const ys = await page.evaluate(async () => {
    const el = document.querySelector('[data-testid="icon-reports"]') as HTMLElement;
    const out: number[] = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 850) {
      out.push(new DOMMatrix(getComputedStyle(el).transform).m42);
      await new Promise((r) => requestAnimationFrame(r));
    }
    return out;
  });
  expect(Math.min(...ys)).toBeLessThan(-10);
  const hops = ys.filter((y, i) => i > 0 && ys[i - 1] < -12 && y >= -12).length;
  expect(hops).toBeGreaterThanOrEqual(1);
  await done;
  await expect(page.getByTestId('win-reports')).toBeVisible();
  expect(await icon.evaluate((el) => el.style.transform)).toBe('');
});

test('poof on remove', async ({ page }) => {
  await openBench(page);
  const p = page.evaluate(() => fx().poofIcon('reports'));
  await expect(page.getByTestId('fx-poof')).toHaveCount(1);
  await p;
  await expect(page.getByTestId('fx-poof')).toHaveCount(0);
});

test('Mission Control: F3 / Ctrl+↑, grid of live windows, pick, Esc', async ({ page }) => {
  await openBench(page);
  await page.keyboard.press('F3');
  await expect(page.getByTestId('mission-control')).toBeVisible();
  await page.waitForTimeout(700);
  const boxes = await page.evaluate(() =>
    ['leads', 'tasks', 'inbox'].map((id) => {
      const r = document.querySelector(`[data-testid="win-${id}"]`)!.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height };
    }),
  );
  // Shrunk and not overlapping.
  for (const b of boxes) expect(b.w).toBeLessThan(560);
  for (let i = 0; i < boxes.length; i++)
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
      expect(overlap).toBe(false);
    }
  await expect(page.locator('.vq-fx-mc__label')).toHaveCount(3);
  // Packed: thumbnails side by side in a row sit exactly one 48 px gap apart.
  const sorted = [...boxes].sort((a, b) => a.y - b.y || a.x - b.x);
  for (let i = 1; i < sorted.length; i++)
    if (Math.abs(sorted[i].y + sorted[i].h - (sorted[i - 1].y + sorted[i - 1].h)) < 2) expect(Math.abs(sorted[i].x - (sorted[i - 1].x + sorted[i - 1].w) - 48)).toBeLessThan(2);
  // Desktop overlays (the settings card) step aside; the hovered window carries the ring.
  await expect(page.locator('.fxd-panel')).toHaveCSS('opacity', '0');
  await page.getByTestId('mc-pick-tasks').hover();
  await expect(page.getByTestId('win-tasks')).toHaveAttribute('data-vq-fx-mc-active', '');
  await page.waitForTimeout(200);
  await page.screenshot({ path: resolve(MEDIA, 'mission-control.png') });
  await page.getByTestId('mc-pick-tasks').click();
  // Exit: ring and labels leave at once, not after the windows have flown home.
  await expect(page.locator('[data-vq-fx-mc-active]')).toHaveCount(0, { timeout: 100 });
  await expect(page.getByTestId('mission-control')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.hasAttribute('data-vq-mission-control'))).toBe(false);
  await expect(page.locator('.fxd-panel')).toHaveCSS('opacity', '1');
  await page.keyboard.press('Control+ArrowUp');
  await expect(page.getByTestId('mission-control')).toBeVisible();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('mission-control')).toHaveCount(0);
  const t = await page.getByTestId('win-leads').evaluate((el) => el.style.transform);
  expect(t === '' || t === 'none').toBe(true);
});

test('reduced motion → 150 ms fade; low-end device → Scale; snapshot failure → Scale', async ({ page, browser }) => {
  // Snapshot failure first (desktop profile).
  await openBench(page);
  await page.evaluate(() => {
    fx().breakSnapshots(true);
    fx().dropSnapshot('tasks');
  });
  expect(await page.evaluate(() => fx().minimize('tasks', 'genie'))).toBe('scale');
  await page.evaluate(() => fx().breakSnapshots(false));

  // Low-end: fewer than 4 cores (desktopMotion.genie.lowEndCores).
  const low = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await low.addInitScript(FX_GLOBAL);
  await openBench(low, { cores: 2 });
  expect(await low.evaluate(() => fx().minimize('leads'))).toBe('scale');
  await low.close();

  // OS reduced motion.
  const rm = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  await rm.addInitScript(FX_GLOBAL);
  await openBench(rm);
  const t0 = Date.now();
  expect(await rm.evaluate(() => fx().minimize('leads'))).toBe('fade');
  expect(Date.now() - t0).toBeLessThan(1000);
  await rm.close();
});

test('perf: genie holds 60 fps (rAF frame gaps + Chrome trace) → perf.json', async ({ page, browser }) => {
  await openBench(page);
  const runs: any[] = [];
  // Warm-up (first WebGL compile), then 5 measured minimise + restore pairs.
  await page.evaluate(() => fx().minimize('leads', 'genie'));
  await page.evaluate(() => fx().restore('leads', 'genie'));
  await browser.startTracing(page, { path: resolve(__dirname, '../../test-results/window-fx-trace.json'), categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline.frame', 'blink.user_timing', 'benchmark', 'cc'] });
  for (let i = 0; i < 5; i++) {
    await page.evaluate(() => fx().dropSnapshot('leads'));
    await page.evaluate(() => fx().minimize('leads', 'genie'));
    runs.push({ kind: 'minimize', ...(await page.evaluate(() => fx().stats())) });
    await page.evaluate(() => fx().restore('leads', 'genie'));
    runs.push({ kind: 'restore', ...(await page.evaluate(() => fx().stats())) });
  }
  const trace = JSON.parse((await browser.stopTracing()).toString('utf8'));
  const events: any[] = trace.traceEvents ?? trace;
  // Frames the compositor reported, counted only inside the genie runs (user-timing marks).
  const starts = events.filter((e) => e.name === 'vq-fx:genie:start').map((e) => e.ts).sort((a, b) => a - b);
  const ends = events.filter((e) => e.name === 'vq-fx:genie:end').map((e) => e.ts).sort((a, b) => a - b);
  const inGenie = (ts: number) => starts.some((s0, i) => ts >= s0 && ts <= (ends[i] ?? s0));
  const frames = events.filter((e) => e.name === 'PipelineReporter' && (e.ph === 'b' || e.ph === 'X') && inGenie(e.ts));
  const rep = (e: any) => e.args?.frame_reporter ?? e.args?.chrome_frame_reporter ?? {};
  // One frame can have several reporters (a FORKED one when the compositor starts it early); a
  // frame counts as dropped only when none of its reporters presented it.
  const bySeq = new Map<number, Set<string>>();
  for (const e of frames) {
    const r = rep(e);
    if (!bySeq.has(r.frame_sequence)) bySeq.set(r.frame_sequence, new Set());
    bySeq.get(r.frame_sequence)!.add(r.state);
  }
  const seqs = [...bySeq.values()];
  const drawn = seqs.filter((v) => [...v].some((x) => x.startsWith('STATE_PRESENTED'))).length;
  const dropped = seqs.filter((v) => ![...v].some((x) => x.startsWith('STATE_PRESENTED')) && v.has('STATE_DROPPED')).length;
  const genie = runs.filter((r) => r.effect === 'genie');
  const fps = genie.map((r) => (r.frames * 1000) / r.durationMs);
  const summary = {
    measuredAt: new Date().toISOString(),
    machine: { cores: cpus().length, note: 'headless Chromium, software GL (SwiftShader) in the cloud box' },
    runs: genie.length,
    avgFps: Math.round((fps.reduce((a, b) => a + b, 0) / fps.length) * 10) / 10,
    minFps: Math.round(Math.min(...fps) * 10) / 10,
    worstFrameMs: Math.max(...genie.map((r) => r.worstFrameMs)),
    avgFrameMs: Math.round((genie.reduce((a, r) => a + r.avgFrameMs, 0) / genie.length) * 10) / 10,
    snapshotMsMinimize: genie.filter((r) => r.kind === 'minimize').map((r) => Math.round(r.snapshotMs)),
    traceGenieRuns: starts.length,
    tracePresentedFrames: drawn,
    traceDroppedFrames: dropped,
    details: runs,
  };
  writeFileSync(resolve(MEDIA, 'perf.json'), `${JSON.stringify(summary, null, 2)}\n`);
  console.log('window-fx perf', JSON.stringify({ ...summary, details: undefined }));
  expect(genie.length).toBe(10);
  expect(summary.avgFps).toBeGreaterThan(50);
  expect(dropped).toBe(0);
});

test('video: genie + Mission Control → genie-mission-control.mp4', async () => {
  const dir = resolve(__dirname, '../../test-results/window-fx-video');
  rmSync(dir, { recursive: true, force: true });
  const b = await chromium.launch({ executablePath: EXEC });
  const ctx: BrowserContext = await b.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir, size: { width: 1440, height: 900 } } });
  const page = await ctx.newPage();
  await page.addInitScript(FX_GLOBAL);
  await openBench(page);
  await page.waitForTimeout(600);
  await page.evaluate(() => fx().minimize('leads', 'genie'));
  await page.waitForTimeout(350);
  await page.evaluate(() => fx().minimize('tasks', 'genie'));
  await page.waitForTimeout(500);
  await page.evaluate(() => fx().restore('leads', 'genie'));
  await page.waitForTimeout(350);
  await page.evaluate(() => fx().restore('tasks', 'genie'));
  await page.waitForTimeout(600);
  await page.keyboard.press('F3');
  await page.waitForTimeout(1300);
  await page.getByTestId('mc-pick-inbox').hover();
  await page.waitForTimeout(500);
  await page.getByTestId('mc-pick-inbox').click();
  await page.waitForTimeout(900);
  await page.evaluate(() => fx().launch('reports'));
  await page.waitForTimeout(900);
  await ctx.close();
  await b.close();
  const webm = readdirSync(dir).find((f) => f.endsWith('.webm'));
  expect(webm).toBeTruthy();
  const out = resolve(MEDIA, 'genie-mission-control.mp4');
  const ff = spawnSync('ffmpeg', ['-y', '-ss', '0.4', '-i', resolve(dir, webm!), '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '23', '-movflags', '+faststart', '-an', `${out}.tmp.mp4`], { stdio: 'ignore' });
  test.skip(ff.status !== 0 || !existsSync(`${out}.tmp.mp4`), 'ffmpeg not available: kept the .webm only');
  renameSync(`${out}.tmp.mp4`, out);
  expect(statSync(out).size).toBeLessThan(10 * 1024 * 1024);
});
