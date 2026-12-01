'use client';

/**
 * Motion for the AI Agent screens (cosmetic plan C1–C3, spec §4.4–4.7).
 *
 * Styles read the `--motion-*` CSS variables, which are already 0ms under the OS "reduce motion"
 * setting and the member's Animations switch (`html[data-vq-motion]`). This file is for the few
 * places where JS decides: confetti, the word pacer, view transitions, Mantine `duration` props,
 * the loop budget (at most 2 looping animations on screen) and the per-screen entrance cap.
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { motion } from '@/theme/tokens.generated';

export type MotionLevel = 'full' | 'less' | 'off';

const QUERY = '(prefers-reduced-motion: reduce)';
const ATTR = 'data-vq-motion';

/** The member's Animations setting → `<html data-vq-motion>` (the CSS variables follow it). */
export function applyMotionSetting(level: MotionLevel | null | undefined) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (level === 'less' || level === 'off') root.setAttribute(ATTR, level);
  else root.removeAttribute(ATTR);
}

/** Current level: the OS setting wins, then the member's switch. */
export function motionLevel(): MotionLevel {
  if (typeof window === 'undefined' || typeof document === 'undefined') return 'full';
  try {
    if (window.matchMedia(QUERY).matches) return 'off';
  } catch {
    /* old browser: fall through */
  }
  const attr = document.documentElement.getAttribute(ATTR);
  return attr === 'off' || attr === 'less' ? attr : 'full';
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  let mq: MediaQueryList | null = null;
  try {
    mq = window.matchMedia(QUERY);
    mq.addEventListener('change', onChange);
  } catch {
    mq = null;
  }
  const obs = new MutationObserver(onChange);
  obs.observe(document.documentElement, { attributes: true, attributeFilter: [ATTR] });
  return () => {
    mq?.removeEventListener('change', onChange);
    obs.disconnect();
  };
}

export function useMotionLevel(): MotionLevel {
  return useSyncExternalStore(subscribe, motionLevel, () => 'full' as MotionLevel);
}

/** True when big motion is welcome (confetti, pacer, view transitions, loops). */
export function useMotionOk(): boolean {
  return useMotionLevel() === 'full';
}

type Tier = keyof typeof motion.duration;

/** A token duration in ms for JS-timed props (Mantine `duration`), 0 when that tier is switched off. */
export function motionMs(tier: Tier, level: MotionLevel = motionLevel()): number {
  if (level === 'off') return 0;
  if (level === 'less' && tier.startsWith('spatial')) return 0;
  return motion.duration[tier];
}

export function useMotionMs(tier: Tier): number {
  return motionMs(tier, useMotionLevel());
}

/** `scrollIntoView` behaviour: smooth, or a plain jump when animations are off. */
export function scrollBehavior(): ScrollBehavior {
  return motionLevel() === 'off' ? 'auto' : 'smooth';
}

/* ---------- view transitions (morph in place) ---------- */

type ViewTransitionDoc = Document & { startViewTransition?: (cb: () => void) => unknown };

/**
 * Run a state update inside `document.startViewTransition` so elements sharing a
 * `view-transition-name` morph in place. Plain update when motion is not full, the tab is
 * hidden or the browser has no View Transitions. Resolves once the update is in the DOM (the
 * browser first takes its "before" picture, so that is a frame later): await it before changing
 * anything else the morph depends on.
 */
export function withViewTransition(update: () => void): Promise<void> {
  const doc = typeof document !== 'undefined' ? (document as ViewTransitionDoc) : null;
  if (!doc?.startViewTransition || doc.hidden || motionLevel() !== 'full') {
    update();
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    let ran = false;
    const run = () => {
      if (ran) return;
      ran = true;
      try {
        flushSync(update);
      } finally {
        resolve();
      }
    };
    // Never let a stuck transition hold the reply back.
    const guard = window.setTimeout(run, motion.duration.spatial);
    try {
      const vt = doc.startViewTransition!(() => {
        window.clearTimeout(guard);
        run();
      }) as { ready?: Promise<unknown>; finished?: Promise<unknown> } | undefined;
      // A skipped transition still applies the update; keep its rejection quiet.
      vt?.ready?.catch(() => undefined);
      vt?.finished?.catch(() => undefined);
    } catch {
      window.clearTimeout(guard);
      run();
    }
  });
}

/* ---------- loop budget ---------- */

/** Highest first: a thinking / listening orb, an alert ring, the first critical strip card, an idle breathe. */
export const LOOP_PRIORITY = { orb: 3, alert: 2, strip: 1, idle: 0 } as const;
export type LoopPriority = keyof typeof LOOP_PRIORITY;

type Claim = { id: number; priority: number; notify: () => void };

/** Who may loop right now: the `max` highest priorities, earlier claims first on a tie. Pure. */
export function grantLoops(claims: ReadonlyArray<{ id: number; priority: number }>, max: number): Set<number> {
  const sorted = [...claims].sort((a, b) => b.priority - a.priority || a.id - b.id);
  return new Set(sorted.slice(0, Math.max(0, max)).map((c) => c.id));
}

const claims = new Map<number, Claim>();
let granted = new Set<number>();
let nextClaimId = 1;

function regrant() {
  const next = grantLoops([...claims.values()], motion.loop.maxOnScreen);
  const changed = [...claims.values()].filter((c) => next.has(c.id) !== granted.has(c.id));
  granted = next;
  changed.forEach((c) => c.notify());
}

/**
 * Ask for one of the screen's looping-animation slots (`motion.loop.maxOnScreen`). Returns true
 * while this element may loop; others show a static frame. `want` false (off screen, idle,
 * motion not full) gives the slot back.
 */
export function useLoopSlot(priority: LoopPriority, want: boolean): boolean {
  const ok = useMotionOk();
  const [has, setHas] = useState(false);
  const active = want && ok;
  useEffect(() => {
    if (!active) return;
    const id = nextClaimId++;
    claims.set(id, { id, priority: LOOP_PRIORITY[priority], notify: () => setHas(granted.has(id)) });
    regrant();
    setHas(granted.has(id));
    return () => {
      claims.delete(id);
      granted.delete(id);
      setHas(false);
      regrant();
    };
  }, [active, priority]);
  return active && has;
}

/** True while the element is in the viewport and the tab is visible. */
export function useOnScreen(ref: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(false);
  const [tab, setTab] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setSeen(true);
      return;
    }
    const io = new IntersectionObserver((entries) => setSeen(entries.some((e) => e.isIntersecting)));
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  useEffect(() => {
    const onVis = () => setTab(!document.hidden);
    onVis();
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);
  return seen && tab;
}

/* ---------- entrances: one stagger per screen ---------- */

const RISE = '.vq-rise';
const NUMBERED = 'data-vq-n';

/**
 * Per-screen entrance cap (§4.7): every `.vq-rise` under `root` gets its place in ONE stagger
 * (`--vq-i`, 0…`motion.stagger.max`) in document order, whatever section it sits in; items after
 * the cap appear with the last one. A tap, key or scroll ends all pending entrances. Items that
 * arrive later start a new stagger.
 */
export function useEntranceCap(root: HTMLElement | null) {
  const batch = useRef({ at: 0, n: 0 });
  useLayoutEffect(() => {
    if (!root) return;
    const window_ = motion.stagger.step * motion.stagger.max + motion.duration.standard;
    const number = () => {
      const fresh = root.querySelectorAll<HTMLElement>(`${RISE}:not([${NUMBERED}])`);
      if (!fresh.length) return;
      const now = performance.now();
      if (now - batch.current.at > window_) batch.current = { at: now, n: 0 };
      fresh.forEach((el) => {
        el.setAttribute(NUMBERED, '');
        el.style.setProperty('--vq-i', String(Math.min(batch.current.n++, motion.stagger.max)));
      });
    };
    number();
    const obs = new MutationObserver(number);
    obs.observe(root, { childList: true, subtree: true });

    const finish = () => {
      if (typeof root.getAnimations !== 'function') return;
      for (const a of root.getAnimations({ subtree: true })) {
        const name = (a as CSSAnimation).animationName;
        if (name === 'vq-rise' && a.playState !== 'finished') a.finish();
      }
    };
    const opts = { passive: true, capture: true } as const;
    root.addEventListener('pointerdown', finish, opts);
    root.addEventListener('keydown', finish, opts);
    window.addEventListener('wheel', finish, opts);
    window.addEventListener('touchmove', finish, opts);
    return () => {
      obs.disconnect();
      root.removeEventListener('pointerdown', finish, opts);
      root.removeEventListener('keydown', finish, opts);
      window.removeEventListener('wheel', finish, opts);
      window.removeEventListener('touchmove', finish, opts);
    };
  }, [root]);
}
