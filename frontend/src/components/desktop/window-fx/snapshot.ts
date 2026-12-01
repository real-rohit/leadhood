'use client';

/**
 * Snapshot of an app window as a canvas (modern-screenshot), in device pixels.
 *
 * - Scrolled content: modern-screenshot clones the DOM, and a clone starts at scrollTop 0. Every
 *   scrolled element inside the window is marked first; in the clone its children are shifted by
 *   the scroll offset (overflow stays clipped), so the picture shows what the member sees.
 * - Speed: only the visible part of the window is cloned, and only a visual subset of CSS
 *   properties (styleProps.ts): ~100 ms instead of ~900 ms for a window of the Leads table on a
 *   4-core box.
 * - Time budget: a big page can take a while to clone. When the snapshot is not ready in
 *   `desktopMotion.duration.snapshotBudget` ms (or it throws), the caller gets null and falls
 *   back to the Scale effect, so the click never feels stuck.
 * - The last snapshot of each window is cached (WeakMap): restore reuses the minimise picture,
 *   and `prepare(el)` (on hover of the yellow light) makes the minimise itself instant.
 */
import { desktopMotion } from '@/theme/tokens.generated';
import { SNAPSHOT_STYLE_PROPS } from './styleProps';
import { hideWindow, isWindowHidden, showWindow } from './hidden';

const cache = new WeakMap<HTMLElement, { canvas: HTMLCanvasElement; w: number; h: number; at: number }>();
const SCROLL_ATTR = 'data-vq-fx-scroll';

export function cachedSnapshot(el: HTMLElement, maxAge = Infinity): HTMLCanvasElement | null {
  const c = cache.get(el);
  if (!c || Date.now() - c.at > maxAge) return null;
  const r = el.getBoundingClientRect();
  // A cache from another size (window zoomed, viewport resized) would stretch: drop it.
  if (Math.abs(r.width - c.w) > 2 || Math.abs(r.height - c.h) > 2) return null;
  return c.canvas;
}

export function dropSnapshot(el: HTMLElement) {
  cache.delete(el);
}

const TRIM_ATTR = 'data-vq-fx-trim';

interface Prepass {
  /** Marked elements (attributes to remove afterwards). */
  marked: Element[];
  /** Nodes left out of the clone: they start past the visible part of the window. */
  dropped: Set<Element>;
}

/**
 * One walk before cloning (attributes must be on the originals before they are cloned):
 * - scrolled elements get their offset (the clone starts at scroll 0);
 * - nodes that start past the visible part of the window (long lists, tables) are dropped:
 *   they cannot change the layout of what is visible, and cloning them is most of the cost;
 * - ancestors of dropped nodes that reach past the window are marked, so their clone is sized
 *   to what is left (their copied height is the full one and would stretch the visible rows).
 */
function prepass(root: HTMLElement): Prepass {
  const r = root.getBoundingClientRect();
  const right = r.right + 24;
  const bottom = r.bottom + 24;
  const marked: Element[] = [];
  const dropped = new Set<Element>();
  const trims = new Map<Element, string>();
  let count = 0;
  const visit = (el: Element) => {
    if (++count > 20000) return; // a giant page: stop looking, the top part is enough
    if (el !== root) {
      const b = el.getBoundingClientRect();
      if ((b.width || b.height) && (b.top >= bottom || b.left >= right)) {
        dropped.add(el);
        for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
          const pb = p.getBoundingClientRect();
          const dims = `${pb.bottom > bottom ? 'h' : ''}${pb.right > right ? 'w' : ''}`;
          if (!dims || trims.get(p) === dims) break;
          trims.set(p, dims);
        }
        return;
      }
    }
    if (el.scrollTop > 0 || el.scrollLeft > 0) {
      el.setAttribute(SCROLL_ATTR, `${el.scrollLeft},${el.scrollTop}`);
      marked.push(el);
    }
    for (const c of Array.from(el.children)) visit(c);
  };
  visit(root);
  for (const [el, dims] of trims) {
    el.setAttribute(TRIM_ATTR, dims);
    marked.push(el);
  }
  return { marked, dropped };
}

/**
 * In the clone: shift scrolled content by its scroll offset (a clone starts at scroll 0), let
 * boxes that lost their off-screen children size to what is left (their copied height was the
 * full one, which would stretch the remaining rows), and hide scrollbars (macOS overlay style;
 * the scrolled clone is shifted, so a scrollbar there would be wrong anyway).
 */
function fixClone(node: Node) {
  if (!(node instanceof HTMLElement || node instanceof SVGElement)) return;
  const el = node as HTMLElement;
  el.style.setProperty('scrollbar-width', 'none', 'important');
  const trim = el.getAttribute(TRIM_ATTR);
  if (trim) {
    el.removeAttribute(TRIM_ATTR);
    if (trim.includes('h')) el.style.setProperty('height', 'auto', 'important');
    if (trim.includes('w')) el.style.setProperty('width', 'auto', 'important');
  }
  const v = el.getAttribute(SCROLL_ATTR);
  if (!v) return;
  el.removeAttribute(SCROLL_ATTR);
  el.style.setProperty('overflow', 'hidden', 'important');
  const [x, y] = v.split(',').map(Number);
  for (const child of Array.from(el.children)) {
    const c = child as HTMLElement;
    const prev = c.style.transform;
    c.style.transform = `translate(${-x}px, ${-y}px)${prev && prev !== 'none' ? ` ${prev}` : ''}`;
  }
}

/** Test hook: replace the capture (e.g. to make it fail and check the Scale fallback). */
let override: ((el: HTMLElement) => Promise<HTMLCanvasElement>) | null = null;
export function setSnapshotOverride(fn: typeof override) {
  override = fn;
}

async function capture(el: HTMLElement, scale: number): Promise<HTMLCanvasElement> {
  if (override) return override(el);
  const { domToCanvas } = await import('modern-screenshot');
  // A hidden window (minimised, or mid-effect) would clone as hidden: every child inherits
  // `visibility: hidden` and the picture is an empty box. Make it visible but transparent (and not
  // clickable) for the few ms of the capture; the clone's root is forced back to opacity 1.
  const wasHidden = isWindowHidden(el);
  const prev = { visibility: el.style.visibility, opacity: el.style.opacity, pointerEvents: el.style.pointerEvents };
  if (wasHidden || getComputedStyle(el).visibility === 'hidden') {
    showWindow(el);
    el.style.visibility = 'visible';
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
  }
  const { marked, dropped } = prepass(el);
  try {
    const r = el.getBoundingClientRect();
    const filter = (node: Node) => !(node instanceof Element) || !dropped.has(node);
    return await domToCanvas(el, {
      filter,
      scale,
      width: Math.round(el.offsetWidth || r.width),
      height: Math.round(el.offsetHeight || r.height),
      // The window itself is captured at rest: no motion transform, fully visible.
      style: { transform: 'none', opacity: '1', visibility: 'visible' },
      onCloneEachNode: fixClone,
      timeout: desktopMotion.duration.snapshotBudget * 4,
      includeStyleProperties: SNAPSHOT_STYLE_PROPS,
      features: { copyScrollbar: false },
    });
  } finally {
    for (const m of marked) {
      m.removeAttribute(SCROLL_ATTR);
      m.removeAttribute(TRIM_ATTR);
    }
    el.style.visibility = prev.visibility;
    el.style.opacity = prev.opacity;
    el.style.pointerEvents = prev.pointerEvents;
    if (wasHidden) hideWindow(el);
  }
}

/**
 * Snapshot `el` within the time budget. Resolves to null on failure or timeout (the late result
 * still fills the cache, so the next minimise of this window can use the genie).
 */
export async function snapshot(
  el: HTMLElement,
  opts: { budget?: number; maxAge?: number } = {},
): Promise<HTMLCanvasElement | null> {
  const cached = cachedSnapshot(el, opts.maxAge ?? 2000);
  if (cached) return cached;
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const job = capture(el, scale).then(
    (canvas) => {
      const r = el.getBoundingClientRect();
      cache.set(el, { canvas, w: r.width, h: r.height, at: Date.now() });
      return canvas;
    },
    () => null,
  );
  const budget = opts.budget ?? desktopMotion.duration.snapshotBudget;
  if (!Number.isFinite(budget)) return job;
  return Promise.race([job, new Promise<null>((res) => window.setTimeout(() => res(null), budget))]);
}

/** Warm the cache ahead of a minimise (hover on the yellow light, idle time). */
export function prepare(el: HTMLElement): void {
  if (cachedSnapshot(el, 2000)) return;
  void snapshot(el, { budget: Infinity });
}
