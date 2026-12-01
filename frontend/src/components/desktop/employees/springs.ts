'use client';

import type { Transition } from 'motion/react';
import { desktopMotion } from '@/theme/tokens.generated';

/**
 * Physics for the Desktop OS employees module, taken from the shared desktop motion tokens
 * (`design/tokens.json → motion.desktop`) so the side dock magnifies exactly like the bottom dock
 * and Spaces slide like the shell. When motion is off (OS setting or the member's Animations
 * switch, see components/assistant/motion.ts) callers use `INSTANT` instead.
 */
export const DOCK_SPRING = desktopMotion.spring.magnify;
export const SPACE_SPRING: Transition = { type: 'spring', ...desktopMotion.spring.spaces };
export const PRESS_SPRING: Transition = { type: 'spring', ...desktopMotion.spring.press };
export const INSTANT: Transition = { duration: 0 };

/**
 * Side dock icon size in px, resting and fully magnified. The glass slab grows with the biggest
 * icon (+ 8 px each side), so at full magnification (58 + 16 = 74 px, from 10 px off the edge) it
 * ends exactly where the content starts (84 px): it never covers a widget.
 */
export const DOCK_BASE = 42;
export const DOCK_MAX = 58;
/** How far (px) from the pointer the magnification reaches (same as the bottom dock). */
export const DOCK_REACH = desktopMotion.dock.influence;
/** Gap between icons (same as the bottom dock). */
export const DOCK_GAP = desktopMotion.dock.gap;
/** Left edge (px) of desktop content: the magnified slab's right edge (10 + 74) = rest edge 68 + 16. */
export const SIDE_SAFE = 84;

/** Cosine falloff, the same curve as the bottom dock: biggest under the pointer, neighbours ease down. */
export function magnified(distance: number): number {
  if (!Number.isFinite(distance)) return DOCK_BASE;
  const k = Math.max(0, 1 - Math.abs(distance) / DOCK_REACH);
  return DOCK_BASE + (DOCK_MAX - DOCK_BASE) * (0.5 - 0.5 * Math.cos(Math.PI * k));
}

/** iOS / macOS rubber band: pulling past the edge gives less the further you pull. */
export function rubberBand(over: number, dimension: number, constant = 0.55): number {
  const sign = Math.sign(over);
  const x = Math.abs(over);
  return sign * (1 - 1 / ((x * constant) / dimension + 1)) * dimension;
}
