'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type Ref,
  type RefCallback,
  type RefObject,
} from 'react';
import { MOTION_STORAGE_KEY } from './config';

/*
 * Marketing hooks. Every hook is SSR-safe (no window access during render).
 *
 * Observer hooks return a React 19 *callback ref with cleanup*: attach it with `ref={…}`; React
 * calls the returned cleanup when the node detaches (or when the callback identity changes).
 * Compose several on one node with `useMergedRefs(a, b, c)`.
 */

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

function mq(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

/* ─── useMergedRefs ───────────────────────────────────────────────────────── */

type AnyRef<T> = Ref<T> | undefined;

function assignRef<T>(ref: AnyRef<T>, value: T | null): void | (() => void) {
  if (typeof ref === 'function') {
    const out = ref(value);
    return typeof out === 'function' ? out : undefined;
  }
  if (ref) (ref as RefObject<T | null>).current = value;
}

/**
 * Composes up to 6 refs (object refs, callback refs, callback refs that return a cleanup) into
 * one callback ref. Pass stable refs: a new identity re-attaches all of them.
 */
export function useMergedRefs<T>(...refs: AnyRef<T>[]): RefCallback<T> {
  if (process.env.NODE_ENV !== 'production' && refs.length > 6) {
    console.warn('useMergedRefs: only the first 6 refs are merged');
  }
  const [a, b, c, d, e, f] = refs;
  return useCallback(
    (node: T | null) => {
      const cleanups = [a, b, c, d, e, f].map((r) => {
        const clean = assignRef(r, node);
        return clean ?? (() => assignRef(r, null));
      });
      return () => cleanups.forEach((fn) => fn());
    },
    [a, b, c, d, e, f],
  );
}

/* ─── useInView ───────────────────────────────────────────────────────────── */

export type InViewOptions = { threshold?: number; rootMargin?: string; once?: boolean };

/** One IntersectionObserver per call. With `once`, it disconnects after the first hit. */
export function useInView<T extends Element>(opts: InViewOptions = {}) {
  const { threshold = 0, rootMargin = '0px', once = false } = opts;
  const [inView, setInView] = useState(false);
  const ref = useCallback(
    (node: T | null) => {
      if (!node) return;
      if (typeof IntersectionObserver === 'undefined') {
        setInView(true);
        return;
      }
      const io = new IntersectionObserver(
        (entries) => {
          const e = entries[entries.length - 1];
          if (e.isIntersecting) {
            setInView(true);
            if (once) io.disconnect();
          } else if (!once) {
            setInView(false);
          }
        },
        { threshold, rootMargin },
      );
      io.observe(node);
      return () => io.disconnect();
    },
    [threshold, rootMargin, once],
  );
  return [ref, inView] as const;
}

/* ─── useRevealGroup ──────────────────────────────────────────────────────── */

/**
 * Observes every `[data-reveal]` descendant (also ones added later) and marks it revealed once:
 * adds the class `is-in` AND the attribute `data-in`. React may drop `is-in` if it re-renders the
 * element with a different className, so key your own CSS on `[data-in]`.
 */
export function useRevealGroup<T extends HTMLElement>(): RefCallback<T> {
  return useCallback((node: T | null) => {
    if (!node) return;
    const markIn = (el: Element) => {
      el.classList.add('is-in');
      el.setAttribute('data-in', '');
    };
    const pending = () => node.querySelectorAll('[data-reveal]:not([data-in])');
    if (typeof IntersectionObserver === 'undefined') {
      pending().forEach(markIn);
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            markIn(e.target);
            io.unobserve(e.target);
          }
        }
      },
      { threshold: 0.15, rootMargin: '0px 0px -10% 0px' },
    );
    const observeAll = () => pending().forEach((el) => io.observe(el));
    observeAll();
    const mo = new MutationObserver(observeAll);
    mo.observe(node, { childList: true, subtree: true });
    return () => {
      mo.disconnect();
      io.disconnect();
    };
  }, []);
}

/* ─── useSectionLive ──────────────────────────────────────────────────────── */

/** Toggles `data-live` on the node while it intersects (rootMargin 200px 0px). Drives `.mkt-loop`. */
export function useSectionLive<T extends HTMLElement>(): RefCallback<T> {
  return useCallback((node: T | null) => {
    if (!node) return;
    if (typeof IntersectionObserver === 'undefined') {
      node.setAttribute('data-live', '');
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        const e = entries[entries.length - 1];
        node.toggleAttribute('data-live', e.isIntersecting);
      },
      { rootMargin: '200px 0px' },
    );
    io.observe(node);
    return () => {
      io.disconnect();
      node.removeAttribute('data-live');
    };
  }, []);
}

/* ─── useMediaQuery ───────────────────────────────────────────────────────── */

/** `matchMedia` with a change listener. Returns `serverValue` during SSR and hydration. */
export function useMediaQuery(q: string, serverValue = false): boolean {
  const subscribe = useCallback(
    (cb: () => void) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
      const m = window.matchMedia(q);
      m.addEventListener('change', cb);
      return () => m.removeEventListener('change', cb);
    },
    [q],
  );
  return useSyncExternalStore(
    subscribe,
    () => mq(q),
    () => serverValue,
  );
}

/* ─── useIsClient (internal) ──────────────────────────────────────────────── */

const noopSubscribe = () => () => {};
/** False during SSR and the hydration render, true on every client render after that. */
export function useIsClient(): boolean {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
}

/* ─── useMotionPreference (MarketingPage only) ────────────────────────────── */

let memUserMotion: boolean | null = null; // fallback when storage is blocked
const motionListeners = new Set<() => void>();

function readUserMotion(): boolean {
  if (memUserMotion !== null) return memUserMotion;
  try {
    return window.localStorage.getItem(MOTION_STORAGE_KEY) === 'reduce';
  } catch {
    return false;
  }
}

function subscribeUserMotion(cb: () => void) {
  motionListeners.add(cb);
  const onStorage = (e: StorageEvent) => {
    if (e.key === MOTION_STORAGE_KEY) {
      memUserMotion = null;
      cb();
    }
  };
  window.addEventListener('storage', onStorage);
  return () => {
    motionListeners.delete(cb);
    window.removeEventListener('storage', onStorage);
  };
}

/**
 * `reduced = system || user`. Writes / removes `data-motion="reduce"` on the root in a layout
 * effect (skipped on the hydration render, where the boot script already wrote it) and follows
 * OS changes. `setUser(v)` persists `ventaiq.landing-motion`.
 */
export function useMotionPreference(rootRef: RefObject<HTMLElement | null>) {
  const system = useMediaQuery(REDUCED_MOTION);
  const user = useSyncExternalStore(subscribeUserMotion, readUserMotion, () => false);
  const isClient = useIsClient();
  const reduced = system || user;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !isClient) return;
    if (reduced) root.setAttribute('data-motion', 'reduce');
    else root.removeAttribute('data-motion');
  }, [rootRef, reduced, isClient]);

  const setUser = useCallback((v: boolean) => {
    memUserMotion = v;
    try {
      if (v) window.localStorage.setItem(MOTION_STORAGE_KEY, 'reduce');
      else window.localStorage.removeItem(MOTION_STORAGE_KEY);
    } catch {
      /* storage blocked: keep the in-memory value */
    }
    motionListeners.forEach((cb) => cb());
  }, []);

  return { reduced, system, setUser };
}

/* ─── useScrolled ─────────────────────────────────────────────────────────── */

/** True once the page is scrolled past `threshold` px. Passive scroll listener, rAF. */
export function useScrolled(threshold = 24): boolean {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    let raf = 0;
    const read = () => {
      raf = 0;
      setScrolled(window.scrollY > threshold);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
    };
  }, [threshold]);
  return scrolled;
}

/* ─── useBodyScrollLock ───────────────────────────────────────────────────── */

/** Sets `document.documentElement.style.overflow = 'hidden'` while locked; restores the previous value. */
export function useBodyScrollLock(locked: boolean): void {
  useEffect(() => {
    if (!locked) return;
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = 'hidden';
    return () => {
      html.style.overflow = prev;
    };
  }, [locked]);
}
