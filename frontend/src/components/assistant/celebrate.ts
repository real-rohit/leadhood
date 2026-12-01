'use client';

/**
 * The celebration ladder (cosmetic plan C3.4). Visual only: it never plays a sound (the soft tap
 * sound belongs to the member's own tap, see sounds.ts).
 *
 *  - 'nod'   a quiet success: the orb turns to its success state for a moment, no confetti.
 *  - 'small' one win (interested call, instruction done): orb success + a short confetti burst.
 *  - 'big'   Power Hour ended with wins: orb success + confetti rain.
 *
 * Confetti is a canvas laid over the page (no library), colors from the theme tokens. It runs
 * only with Animations on Full; on Less the orb still nods; on Off / OS reduced motion nothing
 * moves. The same event id celebrates once a minute (a second card or path for the same win
 * must not repeat it).
 */
import { motionLevel } from './motion';

/** Fired on `window` for every celebration that is shown; the hero orb listens. */
export const CELEBRATE_EVENT = 'vq:celebrate';
/** How long the orb stays in its success state (ms). */
export const SUCCESS_HOLD_MS = 1400;

/** The same event id is not celebrated again within this window (ms). */
export const SAME_EVENT_MS = 60_000;
const seen = new Map<string, number>();

/** True the first time an id is offered within `SAME_EVENT_MS`; no id = always true. */
export function firstCelebration(id: string | null | undefined, now: number = Date.now()): boolean {
  if (!id) return true;
  for (const [k, at] of seen) if (now - at >= SAME_EVENT_MS) seen.delete(k);
  if (seen.has(id)) return false;
  seen.set(id, now);
  return true;
}

const TOKEN_VARS = [
  '--color-action-primary',
  '--color-status-success-fg',
  '--color-hud-gold',
  '--color-hud-violet',
  '--color-hud-cyan',
  '--color-status-warning-fg',
];

type Piece = {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  rot: number;
  vr: number;
  color: string;
  shape: 0 | 1 | 2;
};

let running = 0;

function tokenColors(): string[] {
  const css = getComputedStyle(document.documentElement);
  const out = TOKEN_VARS.map((v) => css.getPropertyValue(v).trim()).filter(Boolean);
  return out.length ? out : ['currentColor'];
}

export function celebrate(opts?: {
  /** Burst origin in viewport fractions (default: a bit above the middle). */
  x?: number;
  y?: number;
  /** Ladder step (default 'small'). */
  size?: 'nod' | 'small' | 'big';
  /** Event id (action id, lead + outcome, …): the same id celebrates once. */
  id?: string | null;
}) {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const level = motionLevel();
  if (level === 'off') return;
  if (!firstCelebration(opts?.id)) return;
  window.dispatchEvent(new CustomEvent(CELEBRATE_EVENT));
  if (level !== 'full' || opts?.size === 'nod') return;
  // One burst at a time is enough; overlapping ones only cost frames.
  if (running > 1) return;

  const canvas = document.createElement('canvas');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  canvas.setAttribute('aria-hidden', 'true');
  Object.assign(canvas.style, {
    position: 'fixed',
    inset: '0',
    width: `${w}px`,
    height: `${h}px`,
    pointerEvents: 'none',
    zIndex: '10000',
  });
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  document.body.appendChild(canvas);
  running += 1;
  ctx.scale(dpr, dpr);

  const colors = tokenColors();
  const big = opts?.size === 'big';
  const count = big ? 180 : 90;
  const ox = (opts?.x ?? 0.5) * w;
  const oy = (opts?.y ?? 0.4) * h;
  const pieces: Piece[] = [];
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = (big ? 7 : 5) + Math.random() * (big ? 9 : 6);
    pieces.push({
      x: big ? Math.random() * w : ox,
      y: big ? -20 - Math.random() * h * 0.3 : oy,
      vx: big ? (Math.random() - 0.5) * 4 : Math.cos(angle) * speed,
      vy: big ? 2 + Math.random() * 4 : Math.sin(angle) * speed - 4,
      size: 5 + Math.random() * 6,
      rot: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      color: colors[i % colors.length],
      shape: (i % 3) as 0 | 1 | 2,
    });
  }

  const duration = big ? 2600 : 1700;
  const start = performance.now();
  let last = start;

  const frame = (now: number) => {
    const dt = Math.min(2, (now - last) / 16.67);
    last = now;
    const age = now - start;
    ctx.clearRect(0, 0, w, h);
    const fade = age > duration - 500 ? Math.max(0, (duration - age) / 500) : 1;
    for (const p of pieces) {
      p.vy += 0.25 * dt;
      p.vx *= 0.985;
      p.vy *= 0.985;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vr * dt;
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === 0) {
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
      } else if (p.shape === 1) {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 3, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.moveTo(0, -p.size / 2);
        ctx.lineTo(p.size / 2, p.size / 2);
        ctx.lineTo(-p.size / 2, p.size / 2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
    if (age < duration) {
      requestAnimationFrame(frame);
    } else {
      canvas.remove();
      running = Math.max(0, running - 1);
    }
  };
  requestAnimationFrame(frame);
}
