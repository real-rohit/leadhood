'use client';

/**
 * windowFx: the window and app transitions of Desktop mode.
 *
 *   windowFx.open({ el, fromRect })      zoom out of the icon that was clicked
 *   windowFx.close({ el, toRect })       shrink back into the icon (~250 ms)
 *   windowFx.minimize({ el, toRect })    Genie (or Scale) into the Dock icon; el is left hidden
 *   windowFx.restore({ el, fromRect })   the reverse; el is shown on the last frame
 *   windowFx.bounce(iconEl)              Dock launch bounce until `.stop()` / `until` resolves
 *   windowFx.poof(rect)                  a small puff where an icon was removed
 *   windowFx.prepare(el)                 warm the snapshot so the next minimise is instant
 *
 * Every call reads the device profile (profile.ts): reduced motion → a 150 ms fade; Animations
 * = Less or a low-end device → Scale; otherwise the member's choice (Genie by default).
 * All timings and springs come from design/tokens.json → motion.desktop.
 */
import { animate } from 'motion';
import { desktopMotion } from '@/theme/tokens.generated';
import { genieGeometry, type Rect } from './genieMath';
import { createGenieRenderer, effectBounds } from './genieRenderer';
import {
  fxProfile,
  resolvedMinimizeEffect,
  type MinimizeEffect,
} from './profile';
import { prepare, snapshot } from './snapshot';
import { hideWindow, isWindowHidden, showWindow } from './hidden';

const D = desktopMotion.duration;
const S = desktopMotion.spring;
/**
 * Where an opening / restoring window's fade starts. Never 0: the page inside is ready, and a busy
 * main thread can hold the first frames back, which left the window blank (owner 2026-11-18). The
 * zoom carries the motion; the fade only softens it.
 */
const SHOW_FROM = 0.9;
const GLIDE = desktopMotion.curve.glide as unknown as [
  number,
  number,
  number,
  number,
];

export type { Rect } from './genieMath';
export type FxResult = 'genie' | 'scale' | 'fade' | 'cancelled';

export interface FxStats {
  effect: FxResult;
  renderer?: 'webgl' | '2d';
  snapshotMs?: number;
  frames: number;
  durationMs: number;
  /** Longest gap between two frames, ms (16.7 = a perfect 60 fps). */
  worstFrameMs: number;
  avgFrameMs: number;
}

/** The last effect's numbers (read by the perf test and the README). */
export let lastFxStats: FxStats | null = null;

const toRect = (r: DOMRect | Rect): Rect => ({
  x: r.x,
  y: r.y,
  width: r.width,
  height: r.height,
});

/** The element's box at rest (no transform), in viewport px. */
function restRect(el: HTMLElement): Rect {
  const prev = el.style.transform;
  el.style.transform = 'none';
  const r = el.getBoundingClientRect();
  el.style.transform = prev;
  return toRect(r);
}

/** x / y / scale that put the box onto `rect` (an icon), centre to centre. */
function onto(rect: Rect | null | undefined, box: Rect) {
  if (!rect || !box.width) return { scale: 0.92, x: 0, y: 24 };
  const scale = Math.max(
    0.04,
    Math.min(rect.width / box.width, rect.height / box.height),
  );
  return {
    scale,
    x: rect.x + rect.width / 2 - (box.x + box.width / 2),
    y: rect.y + rect.height / 2 - (box.y + box.height / 2),
  };
}

/* ---- one effect at a time per element ---- */
const running = new WeakMap<HTMLElement, () => void>();
function claim(el: HTMLElement): { cancelled: () => boolean } {
  running.get(el)?.();
  let off = false;
  running.set(el, () => {
    off = true;
  });
  return { cancelled: () => off };
}

function clearTransform(el: HTMLElement) {
  el.style.transform = '';
  el.style.opacity = '';
}

/* ---------------- open / close (zoom from / into an icon) ---------------- */

async function open({
  el,
  fromRect,
}: {
  el: HTMLElement;
  fromRect?: Rect | DOMRect | null;
}): Promise<FxResult> {
  claim(el);
  showWindow(el);
  const t0 = performance.now();
  if (fxProfile() === 'off') {
    await animate(el, { opacity: [SHOW_FROM, 1] }, { duration: D.reducedFade / 1000 });
    lastFxStats = {
      effect: 'fade',
      frames: 0,
      durationMs: performance.now() - t0,
      worstFrameMs: 0,
      avgFrameMs: 0,
    };
    return 'fade';
  }
  const from = onto(fromRect ? toRect(fromRect) : null, restRect(el));
  el.style.transformOrigin = 'center center';
  const fade = animate(
    el,
    { opacity: [SHOW_FROM, 1] },
    { duration: D.windowFade / 1000, ease: 'linear' },
  );
  const move = animate(
    el,
    { x: [from.x, 0], y: [from.y, 0], scale: [from.scale, 1] },
    { type: 'spring', ...S.windowOpen },
  );
  await Promise.all([fade, move]);
  lastFxStats = {
    effect: 'scale',
    frames: 0,
    durationMs: performance.now() - t0,
    worstFrameMs: 0,
    avgFrameMs: 0,
  };
  return 'scale';
}

async function scaleInto(
  el: HTMLElement,
  rect: Rect | null | undefined,
  duration: number,
): Promise<void> {
  const to = onto(rect ?? null, restRect(el));
  el.style.transformOrigin = 'center center';
  await Promise.all([
    animate(
      el,
      { x: to.x, y: to.y, scale: to.scale },
      { duration: duration / 1000, ease: GLIDE },
    ),
    animate(
      el,
      { opacity: 0 },
      {
        duration: (duration * 0.6) / 1000,
        delay: (duration * 0.4) / 1000,
        ease: 'linear',
      },
    ),
  ]);
}

async function scaleOutOf(
  el: HTMLElement,
  rect: Rect | null | undefined,
): Promise<void> {
  const from = onto(rect ?? null, restRect(el));
  el.style.transformOrigin = 'center center';
  showWindow(el);
  await Promise.all([
    animate(
      el,
      { opacity: [SHOW_FROM, 1] },
      { duration: D.windowFade / 1000, ease: 'linear' },
    ),
    animate(
      el,
      { x: [from.x, 0], y: [from.y, 0], scale: [from.scale, 1] },
      { type: 'spring', ...S.windowOpen },
    ),
  ]);
}

async function fade(el: HTMLElement, dir: 'in' | 'out'): Promise<void> {
  showWindow(el);
  await animate(
    el,
    { opacity: dir === 'in' ? [SHOW_FROM, 1] : [1, 0] },
    { duration: D.reducedFade / 1000, ease: 'linear' },
  );
}

async function close({
  el,
  toRect: target,
}: {
  el: HTMLElement;
  toRect?: Rect | DOMRect | null;
}): Promise<FxResult> {
  claim(el);
  if (fxProfile() === 'off') {
    await fade(el, 'out');
    return 'fade';
  }
  await scaleInto(el, target ? toRect(target) : null, D.scaleClose);
  return 'scale';
}

/* ---------------- genie ---------------- */

function nextFrame(): Promise<number> {
  return new Promise((res) => requestAnimationFrame(res));
}

/**
 * Run the genie between the window box and `target`. `dir` 'in' = minimise (p 0→1), 'out' =
 * restore (p 1→0). The real element is hidden on the same frame the canvas first paints and,
 * for a restore, shown on the frame the canvas goes away, so there is never a blank frame.
 */
async function runGenie(
  el: HTMLElement,
  snap: HTMLCanvasElement,
  target: Rect,
  dir: 'in' | 'out',
  cancelled: () => boolean,
  snapshotMs: number,
): Promise<FxResult | null> {
  const box = restRect(el);
  const geo = genieGeometry(box, target, window.innerWidth, window.innerHeight);
  const renderer = createGenieRenderer(snap, effectBounds(box, target), geo);
  if (!renderer) return null;
  document.body.appendChild(renderer.canvas);
  const pAt = (t: number) => (dir === 'in' ? t : 1 - t);
  // First frame: the canvas shows exactly what the window shows (p = 0) or the icon (p = 1), so
  // nothing changes on screen. Let one frame go by here: texture upload, shader compile and the
  // snapshot's own clean-up land on this frame, not inside the timed 500 ms.
  renderer.draw(geo, pAt(0));
  await nextFrame();
  renderer.draw(geo, pAt(0));
  hideWindow(el);
  clearTransform(el);

  const duration = D.genie * slowMotion;
  const start = await nextFrame();
  performance.mark('vq-fx:genie:start');
  let last = start;
  let frames = 0;
  let worst = 0;
  let now = start;
  while (!cancelled()) {
    now = await nextFrame();
    frames++;
    worst = Math.max(worst, now - last);
    last = now;
    const t = Math.min(1, (now - start) / duration);
    renderer.draw(geo, pAt(t));
    if (t >= 1) break;
  }
  if (dir === 'out' || cancelled()) showWindow(el);
  renderer.dispose();
  performance.mark('vq-fx:genie:end');
  // Shows up in DevTools → Performance → Timings (and in the perf test's trace).
  try {
    performance.measure(
      `vq-fx:genie:${dir === 'in' ? 'minimize' : 'restore'}`,
      'vq-fx:genie:start',
      'vq-fx:genie:end',
    );
  } catch {
    /* marks cleared by someone else */
  }
  lastFxStats = {
    effect: cancelled() ? 'cancelled' : 'genie',
    renderer: renderer.kind,
    snapshotMs,
    frames,
    durationMs: now - start,
    worstFrameMs: Math.round(worst * 10) / 10,
    avgFrameMs: frames ? Math.round(((now - start) / frames) * 10) / 10 : 0,
  };
  return cancelled() ? 'cancelled' : 'genie';
}

interface MinimizeOpts {
  el: HTMLElement;
  toRect: Rect | DOMRect;
  /** Override the member's setting (demo / tests). */
  effect?: MinimizeEffect;
}

async function minimize({
  el,
  toRect: target,
  effect,
}: MinimizeOpts): Promise<FxResult> {
  const { cancelled } = claim(el);
  const want =
    effect && fxProfile() === 'full' ? effect : resolvedMinimizeEffect();
  const rect = toRect(target);
  if (want === 'fade') {
    await fade(el, 'out');
    hideWindow(el);
    clearTransform(el);
    return 'fade';
  }
  if (want === 'genie') {
    const t0 = performance.now();
    const snap = await snapshot(el);
    if (snap && !cancelled()) {
      const done = await runGenie(
        el,
        snap,
        rect,
        'in',
        cancelled,
        performance.now() - t0,
      );
      if (done) return done;
    }
  }
  if (cancelled()) return 'cancelled';
  await scaleInto(el, rect, D.scaleClose);
  hideWindow(el);
  clearTransform(el);
  return 'scale';
}

async function restore({
  el,
  fromRect,
  effect,
}: {
  el: HTMLElement;
  fromRect: Rect | DOMRect;
  effect?: MinimizeEffect;
}): Promise<FxResult> {
  const { cancelled } = claim(el);
  const want =
    effect && fxProfile() === 'full' ? effect : resolvedMinimizeEffect();
  const rect = toRect(fromRect);
  if (want === 'fade') {
    clearTransform(el);
    await fade(el, 'in');
    return 'fade';
  }
  if (want === 'genie') {
    // Keep it hidden while the snapshot is read: the minimise picture is cached, so this is instant.
    hideWindow(el);
    clearTransform(el);
    const t0 = performance.now();
    const snap = await snapshot(el, { maxAge: Infinity });
    if (snap && !cancelled()) {
      const done = await runGenie(
        el,
        snap,
        rect,
        'out',
        cancelled,
        performance.now() - t0,
      );
      if (done) return done;
    }
  }
  if (cancelled()) return 'cancelled';
  await scaleOutOf(el, rect);
  return 'scale';
}

/* ---------------- Dock launch bounce ---------------- */

export interface BounceHandle {
  /** Finish the current hop, then stop (no jump back). */
  stop(): void;
  /** Resolves once the icon is back at rest. */
  done: Promise<void>;
}

function bounce(
  iconEl: HTMLElement,
  opts: { until?: Promise<unknown> } = {},
): BounceHandle {
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  opts.until?.then(stop, stop);
  if (fxProfile() === 'off') return { stop, done: Promise.resolve() };
  const h = -desktopMotion.dock.bounceHeight;
  const done = (async () => {
    while (!stopped) {
      // Up fast and slowing (ease out), down speeding up (ease in): a hop with gravity.
      await animate(
        iconEl,
        { y: [0, h, 0] },
        {
          duration: D.launchBounce / 1000,
          times: [0, 0.45, 1],
          ease: ['easeOut', 'easeIn'],
        },
      );
    }
    iconEl.style.transform = '';
  })();
  return { stop, done };
}

/* ---------------- poof ---------------- */

const PUFFS = 9;
/** motion's controls are thenable but not a typed PromiseLike: wrap them for Promise.all. */
const done = (c: { then: (resolve: () => void) => unknown }) =>
  new Promise<void>((resolve) => void c.then(resolve));

async function poof(rect: Rect | DOMRect): Promise<void> {
  if (fxProfile() === 'off') return;
  const r = toRect(rect);
  const size = Math.max(32, Math.min(96, Math.max(r.width, r.height)));
  const host = document.createElement('div');
  host.className = 'vq-fx-poof';
  host.setAttribute('aria-hidden', 'true');
  host.dataset.testid = 'fx-poof';
  host.style.left = `${r.x + r.width / 2 - size / 2}px`;
  host.style.top = `${r.y + r.height / 2 - size / 2}px`;
  host.style.width = `${size}px`;
  host.style.height = `${size}px`;
  document.body.appendChild(host);
  const puffs: Promise<unknown>[] = [];
  for (let i = 0; i < PUFFS; i++) {
    const p = document.createElement('span');
    p.className = 'vq-fx-poof__puff';
    host.appendChild(p);
    const a = (i / PUFFS) * Math.PI * 2 + (i % 2 ? 0.3 : 0);
    const dist = size * (0.32 + (i % 3) * 0.08);
    puffs.push(
      done(
        animate(
          p,
          {
            x: [0, Math.cos(a) * dist],
            y: [0, Math.sin(a) * dist - size * 0.12],
            scale: [0.35, 1.25],
            opacity: [0.95, 0],
          },
          { duration: D.poof / 1000, ease: GLIDE },
        ),
      ),
    );
  }
  puffs.push(
    done(
      animate(
        host,
        { scale: [0.7, 1.15] },
        { duration: D.poof / 1000, ease: GLIDE },
      ),
    ),
  );
  await Promise.all(puffs);
  host.remove();
}

/** Shift + click on the yellow light plays the next genie this many times slower (the old Mac trick). */
let slowMotion = 1;
function setSlowMotion(factor: number) {
  slowMotion = Math.max(1, factor);
}

export const windowFx = {
  setSlowMotion,
  open,
  close,
  minimize,
  restore,
  bounce,
  poof,
  prepare,
  /** Hide / show the real window the way the effects do (an attribute React does not touch). */
  hide: hideWindow,
  show: showWindow,
  isHidden: isWindowHidden,
};
export type WindowFx = typeof windowFx;
