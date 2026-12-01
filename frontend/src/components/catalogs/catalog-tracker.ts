'use client';

import { useCallback, useEffect, useRef } from 'react';
import { browserApiBase } from '@/lib/site-public';
import { readMetaClick } from '@/lib/meta-click';

const VISITOR_KEY = 'viqCatalogVisitor';
const SEEN_BEACON_MS = 3000;
const EVERY_MS = 10_000;
const MAX_TERMS = 30;

type ProductTotals = { ms: number; opens: number; media: number };

/** Team members signed in to Leadhood on this browser are not counted. */
function signedIn(): boolean {
  try {
    return !!window.localStorage.getItem('accessToken');
  } catch {
    return false;
  }
}

/** Random id kept in this browser, so repeat visits by the same person group together. */
function visitorId(): string {
  const fresh = `v_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  try {
    const saved = window.localStorage.getItem(VISITOR_KEY);
    if (saved && /^[A-Za-z0-9_-]{8,40}$/.test(saved)) return saved;
    window.localStorage.setItem(VISITOR_KEY, fresh);
  } catch {
    // Storage blocked: one id per page load.
  }
  return fresh;
}

const device = () => (window.innerWidth < 640 ? 'mobile' : window.innerWidth < 1024 ? 'tablet' : 'desktop');

export type CatalogTracker = {
  /** Starts or stops measuring a product card's time on screen (≥50% visible). */
  observe: (productId: string, el: Element | null) => void;
  opened: (productId: string) => void;
  media: (productId: string) => void;
  searched: (term: string) => void;
  category: (label: string) => void;
  action: (name: 'share' | 'print') => void;
};

const NOOP: CatalogTracker = {
  observe: () => undefined,
  opened: () => undefined,
  media: () => undefined,
  searched: () => undefined,
  category: () => undefined,
  action: () => undefined,
};

/**
 * Tracks one visit of a public catalogue and sends running totals to
 * POST /catalogs/share/:slug/track: 3 s after load, every 10 s, and when the tab is hidden.
 * Counts only while the tab is visible and the visitor was active in the last 30 s.
 * Does nothing when `enabled` is false or a team member is signed in.
 */
export function useCatalogTracker(slug: string, enabled: boolean) {
  const api = useRef<CatalogTracker>(NOOP);
  // Cards register here even before the tracker starts (refs run before effects).
  const els = useRef(new Map<string, Element>());
  const refs = useRef(new Map<string, (el: Element | null) => void>());

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || signedIn()) {
      api.current = NOOP;
      return;
    }
    const token = new URLSearchParams(window.location.search).get('r') || '';
    const sessionId = crypto.randomUUID();
    const vid = visitorId();
    const dev = device();
    const referrer = document.referrer.slice(0, 200);
    // Opened from a Meta ad (fbclid / UTM): the click goes with the visit's first beacon.
    const click = readMetaClick();

    let activeMs = 0;
    const products: Record<string, ProductTotals> = {};
    const searches: string[] = [];
    const categories: string[] = [];
    const actions: { share?: number; print?: number } = {};
    const visible = new Set<string>();
    const elToId = new Map<Element, string>();
    let lastAct = Date.now();
    let lastTick = lastAct;
    let lastSent = '';
    let searchTimer: ReturnType<typeof setTimeout> | undefined;

    const row = (id: string) => (products[id] ??= { ms: 0, opens: 0, media: 0 });
    const addTerm = (list: string[], raw: string) => {
      const t = raw.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 80);
      if (t.length < 2 || list.includes(t) || list.length >= MAX_TERMS) return;
      list.push(t);
    };

    const tick = () => {
      const now = Date.now();
      const dt = Math.min(now - lastTick, 2000);
      lastTick = now;
      if (document.visibilityState === 'hidden' || now - lastAct > 30_000) return;
      activeMs += dt;
      visible.forEach((id) => {
        row(id).ms += dt;
      });
    };

    const flush = () => {
      tick();
      const body = {
        sessionId,
        visitorId: vid,
        token: token || undefined,
        device: dev,
        referrer,
        ...(click ? { click } : {}),
        activeMs: Math.round(activeMs),
        products: Object.fromEntries(
          Object.entries(products).map(([id, p]) => [id, { ms: Math.round(p.ms), opens: p.opens, media: p.media }]),
        ),
        searches,
        categories,
        actions,
      };
      const key = JSON.stringify({ ...body, referrer: '' });
      if (key === lastSent) return;
      lastSent = key;
      fetch(`${browserApiBase()}/catalogs/share/${encodeURIComponent(slug)}/track`, {
        method: 'POST',
        credentials: 'omit',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }).catch(() => undefined);
    };

    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            (entries) => {
              tick();
              for (const e of entries) {
                const id = elToId.get(e.target);
                if (!id) continue;
                if (e.isIntersecting && e.intersectionRatio >= 0.5) visible.add(id);
                else visible.delete(id);
              }
            },
            { threshold: [0, 0.5, 1] },
          );

    const touch = () => {
      lastAct = Date.now();
    };
    const events = ['scroll', 'wheel', 'mousemove', 'keydown', 'touchstart', 'pointerdown'] as const;
    events.forEach((ev) => window.addEventListener(ev, touch, { passive: true, capture: true }));
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);

    const clock = setInterval(tick, 1000);
    const first = setTimeout(flush, SEEN_BEACON_MS);
    const every = setInterval(flush, EVERY_MS);

    api.current = {
      observe: (productId, el) => {
        for (const [node, id] of elToId) {
          if (id === productId && node !== el) {
            observer?.unobserve(node);
            elToId.delete(node);
            visible.delete(productId);
          }
        }
        if (el) {
          elToId.set(el, productId);
          observer?.observe(el);
        }
      },
      opened: (id) => {
        touch();
        row(id).opens += 1;
      },
      media: (id) => {
        touch();
        row(id).media += 1;
      },
      searched: (term) => {
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => addTerm(searches, term), 1000);
      },
      category: (label) => addTerm(categories, label),
      action: (name) => {
        touch();
        actions[name] = (actions[name] ?? 0) + 1;
      },
    };

    els.current.forEach((el, id) => api.current.observe(id, el));

    return () => {
      flush();
      api.current = NOOP;
      clearTimeout(first);
      clearTimeout(searchTimer);
      clearInterval(every);
      clearInterval(clock);
      observer?.disconnect();
      events.forEach((ev) => window.removeEventListener(ev, touch, { capture: true }));
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
    };
  }, [slug, enabled]);

  // Stable wrappers: the real functions are swapped in by the effect above.
  const watch = useCallback((id: string) => {
    let cb = refs.current.get(id);
    if (!cb) {
      cb = (el) => {
        if (el) els.current.set(id, el);
        else els.current.delete(id);
        api.current.observe(id, el);
      };
      refs.current.set(id, cb);
    }
    return cb;
  }, []);
  const opened = useCallback((id: string) => api.current.opened(id), []);
  const media = useCallback((id: string) => api.current.media(id), []);
  const searched = useCallback((t: string) => api.current.searched(t), []);
  const category = useCallback((l: string) => api.current.category(l), []);
  const action = useCallback((n: 'share' | 'print') => api.current.action(n), []);
  return { watch, opened, media, searched, category, action };
}
