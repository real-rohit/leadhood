'use client';

/**
 * Light or dark menu bar, like macOS: the bar is clear glass and its text flips to stay readable
 * on the wallpaper under it. Order of truth:
 *  1. `data-wallpaper-tone="light|dark"` on any element (the shell can set it on its wallpaper);
 *  2. else the colours actually painted under the bar (computed background colour / gradient
 *     stops of the elements below its middle), averaged to one brightness;
 *  3. else the page's colour scheme.
 * Checked on mount, on resize, on colour-scheme change and on every `vq-desktop*` event (an app
 * window or another Space may change what is under the bar).
 */
import { useCallback, useEffect, useState, type RefObject } from 'react';

export type BarTone = 'light' | 'dark';

const NUM = /(?:rgba?|color)\(\s*(?:srgb\s+)?([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?/g;

/** Colours in a computed CSS value as [r, g, b, alpha] (0–255 for rgb(), 0–1 for color(srgb …)). */
function colours(value: string): Array<[number, number, number, number]> {
  const out: Array<[number, number, number, number]> = [];
  for (const m of value.matchAll(NUM)) {
    const isSrgb = m[0].startsWith('color(');
    const k = isSrgb ? 255 : 1;
    const a = m[4] === undefined ? 1 : Number(m[4]);
    out.push([Number(m[1]) * k, Number(m[2]) * k, Number(m[3]) * k, a]);
  }
  return out;
}

const luminance = ([r, g, b]: [number, number, number, number]) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** Brightness (0–1) of what is painted under a point, or null when nothing opaque is found. */
function brightnessAt(x: number, y: number, skip: Element | null): number | null {
  const stack = document.elementsFromPoint(x, y).filter((el) => !skip?.contains(el));
  for (const el of stack) {
    const cs = getComputedStyle(el);
    const fromImage = cs.backgroundImage !== 'none' ? colours(cs.backgroundImage).filter((c) => c[3] > 0.25) : [];
    if (fromImage.length) return fromImage.reduce((s, c) => s + luminance(c), 0) / fromImage.length;
    const bg = colours(cs.backgroundColor)[0];
    if (bg && bg[3] > 0.5) return luminance(bg);
  }
  return null;
}

export function readTone(bar: HTMLElement | null): BarTone {
  if (typeof document === 'undefined') return 'light';
  const hinted = document.querySelector<HTMLElement>('[data-wallpaper-tone]')?.dataset.wallpaperTone;
  if (hinted === 'light' || hinted === 'dark') return hinted;
  if (bar) {
    const r = bar.getBoundingClientRect();
    const y = r.bottom + 6;
    const xs = [0.2, 0.5, 0.8].map((f) => r.left + r.width * f);
    const vals = xs.map((x) => brightnessAt(x, y, bar)).filter((v): v is number => v !== null);
    if (vals.length) return vals.reduce((a, b) => a + b, 0) / vals.length < 0.5 ? 'dark' : 'light';
  }
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function useWallpaperTone(ref: RefObject<HTMLElement | null>, forced?: BarTone): BarTone {
  const [tone, setTone] = useState<BarTone>(forced ?? 'light');
  const check = useCallback(() => {
    if (forced) return setTone(forced);
    // After paint, so a new wallpaper / Space is already drawn.
    requestAnimationFrame(() => setTone(readTone(ref.current)));
  }, [forced, ref]);

  useEffect(() => {
    check();
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const onEvent = (e: Event) => {
      if (e.type.startsWith('vq-desktop')) window.setTimeout(check, 450);
    };
    window.addEventListener('resize', check);
    mq?.addEventListener?.('change', check);
    for (const name of ['vq-desktop', 'vq-desktop:space', 'vq-desktop:employee-open']) window.addEventListener(name, onEvent);
    const late = window.setTimeout(check, 800);
    return () => {
      window.removeEventListener('resize', check);
      mq?.removeEventListener?.('change', check);
      for (const name of ['vq-desktop', 'vq-desktop:space', 'vq-desktop:employee-open']) window.removeEventListener(name, onEvent);
      window.clearTimeout(late);
    };
  }, [check]);

  return tone;
}
