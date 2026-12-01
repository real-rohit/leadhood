'use client';

/**
 * "Fluid" wallpaper: soft colour fields that drift slowly through the brand palette, with faint
 * waves rolling under them.
 *
 * Built to cost (almost) nothing, so the dock, windows and the agent stay at 60 fps (owner
 * 2026-11-16: the old WebGL fluid simulation made the dock stutter):
 * - every moving part is a composited layer that only changes `transform` / `opacity`, so the
 *   GPU moves ready-made textures; no per-frame JavaScript, no canvas, no repaint;
 * - the colour fields get a new random spot, size and strength every ~14–24 s and glide there
 *   over the same time (a CSS transition), so the picture never repeats;
 * - the waves are two SVG-masked layers looping sideways at different speeds (fluid.css);
 * - paused (an app window over the desktop, Launchpad, Mission Control, tab hidden): no new
 *   targets and the waves stop;
 * - still (OS reduced motion, Animations Less / Off): one fixed picture.
 */
import { useEffect, useRef } from 'react';
import { useMotionLevel } from '@/components/assistant/motion';
import './fluid.css';

export type FluidAppearance = 'dark' | 'light';

/** The colour fields, by token suffix (dark / light), each with its home spot (% of the screen). */
const FIELDS: { dark: string; light: string; x: number; y: number; size: number }[] = [
  { dark: 'fluid-navy', light: 'fluid-light-navy', x: 22, y: 28, size: 78 },
  { dark: 'fluid-sea', light: 'fluid-light-sea', x: 76, y: 24, size: 66 },
  { dark: 'fluid-rose', light: 'fluid-light-gold', x: 66, y: 76, size: 72 },
  { dark: 'fluid-gold', light: 'fluid-light-gold', x: 26, y: 80, size: 58 },
  { dark: 'fluid-jade', light: 'fluid-light-jade', x: 50, y: 50, size: 54 },
];

/** Seconds a field takes to reach its next random spot. */
const DRIFT_MIN = 14;
const DRIFT_SPREAD = 10;
/** How far (vw / vh) a field may wander from its home spot. */
const WANDER = 22;

/**
 * While the wallpaper moves, the glass on top must not re-blur it every frame. `<html
 * data-vq-fluid-live>` switches the desk glass to its tinted material (fluid.css).
 */
function setLive(on: boolean) {
  const root = document.documentElement;
  if (root.hasAttribute('data-vq-fluid-live') !== on) root.toggleAttribute('data-vq-fluid-live', on);
}

const rand = (min: number, max: number) => min + Math.random() * (max - min);

function moveField(el: HTMLElement, seconds: number) {
  el.style.transitionDuration = `${seconds}s`;
  el.style.transform = `translate3d(${rand(-WANDER, WANDER)}vw, ${rand(-WANDER, WANDER)}vh, 0) scale(${rand(0.8, 1.3)})`;
  el.style.opacity = String(rand(0.55, 1));
}

export function FluidWallpaper({
  appearance,
  paused = false,
  className = 'vq-wallpaper',
}: {
  appearance: FluidAppearance;
  /** An app window, Launchpad or Mission Control covers the desktop. */
  paused?: boolean;
  className?: string;
}) {
  const fieldsRef = useRef<HTMLDivElement>(null);
  const still = useMotionLevel() !== 'full';
  const moving = !still && !paused;

  useEffect(() => {
    const root = fieldsRef.current;
    if (!root || !moving) return;
    const els = Array.from(root.children) as HTMLElement[];
    const timers: number[] = [];
    const schedule = (el: HTMLElement, i: number, first: boolean) => {
      const seconds = DRIFT_MIN + Math.random() * DRIFT_SPREAD;
      // start each field at once (staggered a little), then every time it arrives
      timers[i] = window.setTimeout(
        () => {
          if (!document.hidden) moveField(el, seconds);
          schedule(el, i, false);
        },
        first ? i * 400 : seconds * 1000,
      );
    };
    els.forEach((el, i) => schedule(el, i, true));
    setLive(true);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      setLive(false);
    };
  }, [moving]);

  return (
    <div className={`${className} vq-fluid`} data-wallpaper="fluid" data-appearance={appearance} data-moving={moving || undefined} aria-hidden>
      <div ref={fieldsRef} className="vq-fluid__fields">
        {FIELDS.map((f) => (
          <span
            key={f.dark}
            className="vq-fluid__field"
            style={{
              left: `${f.x}%`,
              top: `${f.y}%`,
              width: `${f.size}vmax`,
              height: `${f.size}vmax`,
              ['--field' as string]: `var(--color-desk-${appearance === 'light' ? f.light : f.dark})`,
            }}
          />
        ))}
      </div>
      <span className="vq-fluid__waves" />
      <span className="vq-fluid__waves is-slow" />
    </div>
  );
}

/** The CSS gradient-mesh look (Launchpad veil and preference thumbnail). */
export function FluidMesh({ appearance, className = '' }: { appearance: FluidAppearance; className?: string }) {
  return <div className={`vq-fluid-mesh ${className}`} data-appearance={appearance} aria-hidden />;
}
