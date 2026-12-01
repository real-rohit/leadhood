'use client';

import { useEffect, useState } from 'react';

import { desktopMotion, motion as tokens } from '@/theme/tokens.generated';
import { motionMs, useMotionOk } from '@/components/assistant/motion';

/**
 * Widget motion. Durations come from the motion tokens (0 when the OS or the member turns
 * animations off); the springs are physics, not durations, so they stay as numbers here.
 */
/** A widget landing after a drag / drop: bouncy, like a macOS widget settling. */
export const DROP_SPRING = { type: 'spring', ...desktopMotion.spring.bouncy, mass: 1 } as const;
/** Sheet / menu entrance. */
export const SHEET_SPRING = { type: 'spring', ...desktopMotion.spring.snappy } as const;

/** Seconds for motion's `duration`, following the token tier (0 = no animation). */
export function motionSeconds(tier: keyof typeof tokens.duration): number {
  return motionMs(tier) / 1000;
}

/** No animation at all (reduced motion): a zero-length transition. */
const INSTANT = { duration: 0 } as const;

/** Springs collapse to an instant jump when animations are off. */
export function useSpring<T extends object>(spring: T): T | typeof INSTANT {
  return useMotionOk() ? spring : INSTANT;
}

export { useMotionOk };

/**
 * Chart entrances play once per page load per widget kind, not on every refetch / remount
 * ("smooth animated entry only on first load").
 */
const entered = new Set<string>();
export function useFirstEntrance(key: string): boolean {
  const ok = useMotionOk();
  const [first] = useState(() => ok && !entered.has(key));
  useEffect(() => {
    entered.add(key);
  }, [key]);
  return first;
}

/**
 * The bouncy spring token as a CSS `linear()` easing, so react-grid-layout's CSS transform
 * transition (moves, Arrange, size changes) snaps like the motion springs. The duration stays a
 * motion token (`--motion-spatial-slow`, 0 when animations are off).
 */
export function springEasing(spring: { stiffness: number; damping: number; mass?: number } = desktopMotion.spring.bouncy, seconds = tokens.duration.spatialSlow / 1000, steps = 40): string {
  const m = spring.mass ?? 1;
  const w0 = Math.sqrt(spring.stiffness / m);
  const zeta = spring.damping / (2 * Math.sqrt(spring.stiffness * m));
  const pts: string[] = [];
  for (let n = 0; n <= steps; n++) {
    const t = (n / steps) * seconds;
    let x: number;
    if (zeta < 1) {
      const wd = w0 * Math.sqrt(1 - zeta * zeta);
      x = 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
    } else {
      x = 1 - Math.exp(-w0 * t) * (1 + w0 * t);
    }
    pts.push((n === steps ? 1 : x).toFixed(4));
  }
  return `linear(${pts.join(', ')})`;
}
