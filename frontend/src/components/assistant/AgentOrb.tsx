'use client';

import { useRef } from 'react';
import { useLoopSlot, useOnScreen, type LoopPriority } from './motion';

/**
 * The orb's state machine (cosmetic plan C2.1):
 *  idle → listening (mic on) → thinking (a turn in flight) → speaking (reading the reply aloud);
 *  success (a win, held briefly), alert (an urgent nudge arrived, held briefly), offline.
 */
export type OrbState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'success' | 'alert' | 'offline';

/** Orbs under this size (header, pane, composer, page titles) are still frames by contract. */
export const ORB_HERO_MIN = 88;

/** Which state wins when several are true at once. Pure. */
export function resolveOrbState(s: {
  listening?: boolean;
  busy?: boolean;
  speaking?: boolean;
  success?: boolean;
  offline?: boolean;
  alert?: boolean;
}): OrbState {
  if (s.listening) return 'listening';
  if (s.busy) return 'thinking';
  if (s.speaking) return 'speaking';
  if (s.success) return 'success';
  if (s.offline) return 'offline';
  if (s.alert) return 'alert';
  return 'idle';
}

/** Loop-budget priority of a state; null = that state never loops (one-shot or still). */
export function orbLoopPriority(state: OrbState): LoopPriority | null {
  if (state === 'listening' || state === 'thinking' || state === 'speaking') return 'orb';
  if (state === 'idle') return 'idle';
  return null;
}

/**
 * The AI Agent's orb. Only a hero-size orb moves, only while it is on screen in a visible tab,
 * and only while it holds one of the screen's loop slots (`useLoopSlot`, at most two); otherwise each state is a still frame. Never makes a sound.
 */
export function AgentOrb({
  state,
  size = 112,
  label,
  onClick,
}: {
  state: OrbState;
  size?: number;
  label: string;
  onClick?: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const hero = size >= ORB_HERO_MIN;
  const onScreen = useOnScreen(ref);
  const priority = orbLoopPriority(state);
  const loop = useLoopSlot(priority ?? 'idle', hero && onScreen && priority !== null);
  return (
    <button
      ref={ref}
      type="button"
      className="vq-orb"
      data-state={state}
      data-loop={loop ? 'true' : undefined}
      data-static={hero ? undefined : 'true'}
      aria-label={label}
      title={label}
      onClick={onClick}
      style={{ ['--orb-size' as string]: `${size}px` }}
    >
      <span className="vq-orb__glow" />
      <span className="vq-orb__ring" />
      <span className="vq-orb__ring" />
      <span className="vq-orb__ring" />
      <span className="vq-orb__core" />
      <span className="vq-orb__bars" aria-hidden>
        <span />
        <span />
        <span />
        <span />
        <span />
      </span>
    </button>
  );
}
