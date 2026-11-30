'use client';

/**
 * Wallpaper theme hook (used by DesktopShell): samples the wallpaper behind the desk regions and
 * writes the derived colours as `--vqt-*` variables on `.vq-desk` (theme.css maps them onto the
 * dock, tray, menus, widgets, agent, employee strip, Launchpad, Mission Control and app windows).
 *
 * - Every wallpaper (Fluid included): the colours are computed from its tokens; only the regions
 *   are re-read (resize, widgets moved, Spaces, every 30 s). No per-frame sampling: easing the
 *   theme variables every few seconds repainted all the glass and cost the dock frames.
 * - The variables are registered (`CSS.registerProperty`, initial values read from the tokens at
 *   runtime), so theme.css can ease them over the --motion-desktop-theme token (0 ms under reduced
 *   motion).
 */
import { useEffect, useRef, type RefObject } from 'react';
import type { WallpaperId } from '../look';
import { derive, initialState, registeredVars, tokenKit, type Derived, type Kit, type ThemeState, type Tone } from './derive';
import { fluidMeshGrid, readBoxes, sampleRegions, stoneGrid, type Grid } from './sample';

/** The colours come from tokens, so only the regions are re-read (layout may change). */
const REREAD_MS = 30000;

declare global {
  interface Window {
    /** Last derived theme (tests, demo recorder). */
    __vqTheme?: Derived & { at: number; wallpaper: WallpaperId; source: 'mesh' | 'stone'; hue: number; chroma: number };
  }
}

let kitCache: Kit | null = null;
function kit(): Kit {
  if (kitCache) return kitCache;
  const css = getComputedStyle(document.documentElement);
  kitCache = tokenKit((v, fallback) => css.getPropertyValue(v).trim() || fallback);
  return kitCache;
}

let registered = false;
/** Register every theme variable once as an inheriting, animatable <color>. */
function registerVars(appearance: Tone) {
  if (registered || typeof CSS === 'undefined' || !('registerProperty' in CSS)) return;
  registered = true;
  for (const [name, initialValue] of Object.entries(registeredVars(kit(), appearance))) {
    try {
      CSS.registerProperty({ name, syntax: '<color>', inherits: true, initialValue });
    } catch {
      /* already registered (Fast Refresh) */
    }
  }
}

export function useWallpaperTheme(deskRef: RefObject<HTMLElement | null>, wallpaper: WallpaperId, appearance: Tone) {
  // kept across wallpaper / appearance changes: the colours ease from where they are
  const appliedRef = useRef<Record<string, string>>({});

  useEffect(() => {
    const desk = deskRef.current;
    if (!desk) return;
    registerVars(appearance);
    let state: ThemeState = initialState(appearance);
    const stone = wallpaper === 'fluid' ? null : stoneGrid(wallpaper);

    const grid = (): { grid: Grid; source: 'mesh' | 'stone' } => {
      if (stone) return { grid: stone, source: 'stone' };
      return { grid: fluidMeshGrid(appearance), source: 'mesh' };
    };

    const tick = () => {
      if (document.hidden) return;
      const { grid: g, source } = grid();
      const sample = sampleRegions(g, readBoxes(desk));
      const out = derive(kit(), sample, appearance, state);
      state = out.state;
      const applied = appliedRef.current;
      for (const [k, v] of Object.entries(out.vars)) if (applied[k] !== v) desk.style.setProperty(k, v);
      appliedRef.current = out.vars;
      desk.dataset.wtheme = out.state.ramp;
      desk.dataset.wallpaperTone = out.state.tones.tray;
      for (const r of ['dock', 'tray', 'strip', 'widgets', 'agent'] as const) desk.dataset[`tone${r[0].toUpperCase()}${r.slice(1)}`] = out.state.tones[r];
      window.__vqTheme = { ...out, at: Date.now(), wallpaper, source, hue: Math.round(sample.hue), chroma: Math.round(sample.chroma * 1000) / 1000 };
    };

    // first sample once the wallpaper has painted (the fluid warms up on mount)
    const first = window.setTimeout(tick, 120);
    const second = window.setTimeout(tick, 900);
    const every = window.setInterval(tick, REREAD_MS);
    const soon = () => window.setTimeout(tick, 450);
    window.addEventListener('resize', soon);
    for (const name of ['vq-desktop', 'vq-desktop:space', 'vq-desktop:employee-open']) window.addEventListener(name, soon);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearTimeout(first);
      window.clearTimeout(second);
      window.clearInterval(every);
      window.removeEventListener('resize', soon);
      for (const name of ['vq-desktop', 'vq-desktop:space', 'vq-desktop:employee-open']) window.removeEventListener(name, soon);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [deskRef, wallpaper, appearance]);
}
