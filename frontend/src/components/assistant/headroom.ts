'use client';

/**
 * Top bar of the AI Agent page (greeting, quick actions, AI team): it stays sticky under the app
 * header, slides away while the member scrolls down a long chat and slides back on any scroll up,
 * so its buttons are always one flick away (owner, 2026-11-11). The slide reads the --motion-*
 * tokens in assistant.css, so reduced motion and `html[data-vq-motion]` make it an instant swap.
 */
import { useEffect, useRef, useState, type RefObject } from 'react';

export type HeadroomState = {
  /** Slid away (scrolling down past the bar). */
  hidden: boolean;
  /** Scrolled past its own place: it floats over the thread (gets a shadow). */
  pinned: boolean;
};

/** Ignore jitter: a direction change counts after this many px. */
export const HEADROOM_SLACK = 8;

/**
 * Next state for one scroll step (pure; tested in tests/agent-headroom.unit.spec.ts).
 * `y` / `lastY` = scroll offsets, `barH` = the bar's height, `focused` = focus is inside the bar.
 */
export function nextHeadroom(
  prev: HeadroomState,
  y: number,
  lastY: number,
  barH: number,
  focused = false,
): HeadroomState {
  const pinned = y > barH;
  // At the top, or while a keyboard user is in the bar, it is always shown.
  if (!pinned || focused) return prev.hidden || prev.pinned !== pinned ? { hidden: false, pinned } : prev;
  const dy = y - lastY;
  let hidden = prev.hidden;
  if (dy > HEADROOM_SLACK) hidden = true;
  else if (dy < -HEADROOM_SLACK) hidden = false;
  return hidden === prev.hidden && pinned === prev.pinned ? prev : { hidden, pinned };
}

/** Window-scroll headroom for `ref` (one passive listener, one rAF per frame). */
export function useHeadroom(ref: RefObject<HTMLElement | null>): HeadroomState {
  const [state, setState] = useState<HeadroomState>({ hidden: false, pinned: false });
  const stateRef = useRef(state);
  useEffect(() => {
    let lastY = window.scrollY;
    let frame = 0;
    const update = () => {
      frame = 0;
      const el = ref.current;
      const y = window.scrollY;
      // Small moves accumulate until they pass the slack; a direction flip resets the base.
      if (Math.abs(y - lastY) <= HEADROOM_SLACK && y > (el?.offsetHeight ?? 0)) return;
      const focused = Boolean(el && document.activeElement && el.contains(document.activeElement));
      const next = nextHeadroom(stateRef.current, y, lastY, el?.offsetHeight ?? 0, focused);
      lastY = y;
      if (next !== stateRef.current) {
        stateRef.current = next;
        setState(next);
      }
    };
    const onScroll = () => {
      if (!frame) frame = window.requestAnimationFrame(update);
    };
    const onFocusIn = () => {
      const el = ref.current;
      if (!el || !el.contains(document.activeElement)) return;
      if (stateRef.current.hidden) {
        stateRef.current = { ...stateRef.current, hidden: false };
        setState(stateRef.current);
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('focusin', onFocusIn);
    return () => {
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('focusin', onFocusIn);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, [ref]);
  return state;
}
