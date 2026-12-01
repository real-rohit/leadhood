'use client';

/**
 * First-party website analytics (ventaiq.ai → POST /public/site-events, read on the Leadhood
 * workspace's Website analytics page). No cookies, no third parties, no personal data: a random
 * visitor id in localStorage, a random visit id in sessionStorage (new after 30 minutes idle),
 * the page path (no query string), the referrer's host, UTM tags, device class and language.
 * Nothing is sent when the browser asks not to be tracked (Do Not Track / Global Privacy Control).
 */
import { useEffect } from 'react';
import { resolveBaseUrl } from '@/utils/api';

const VISITOR_KEY = 'viq.site.vid';
const SESSION_KEY = 'viq.site.sid';
const SOURCE_KEY = 'viq.site.src';
const IDLE_MS = 30 * 60_000;
const FLUSH_MS = 10_000;

/** Landing section ids the page has (`<section id>`); others are ignored. */
const SECTIONS = ['top', 'cost', 'proof', 'jobs', 'powers', 'promise', 'pricing', 'boss', 'skills', 'agent-film', 'faq'];

type SiteEvent = { type: string; name?: string; detail?: string; section?: string; value?: number };
export type SiteSource = {
  path?: string;
  referrer?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  device?: string;
  lang?: string;
};

const queue: SiteEvent[] = [];
let currentLang = 'en';

const safe = <T,>(fn: () => T, fallback: T): T => {
  try {
    return fn();
  } catch {
    return fallback;
  }
};

const randomId = (prefix: string) =>
  `${prefix}_${safe(
    () => crypto.randomUUID().replace(/-/g, '').slice(0, 24),
    Math.random().toString(36).slice(2) + Date.now().toString(36),
  )}`;

/** Do Not Track / Global Privacy Control, or not a browser: no tracking. */
export function trackingAllowed(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean; msDoNotTrack?: string };
  const w = window as Window & { doNotTrack?: string };
  const dnt = nav.doNotTrack ?? w.doNotTrack ?? nav.msDoNotTrack;
  if (dnt === '1' || dnt === 'yes' || nav.globalPrivacyControl === true) return false;
  // Preview builds and bots that announce themselves.
  if (/bot|crawler|spider|headless|lighthouse/i.test(nav.userAgent)) return false;
  return true;
}

function visitorId(): string {
  return safe(() => {
    let id = localStorage.getItem(VISITOR_KEY);
    if (!id) {
      id = randomId('v');
      localStorage.setItem(VISITOR_KEY, id);
    }
    return id;
  }, randomId('v'));
}

/** The visit id; a new visit after 30 minutes without activity. Returns whether it is new. */
function session(): { id: string; fresh: boolean } {
  return safe(
    () => {
      const raw = sessionStorage.getItem(SESSION_KEY);
      const now = Date.now();
      const saved = raw ? (JSON.parse(raw) as { id: string; at: number }) : null;
      const fresh = !saved || now - saved.at > IDLE_MS;
      const id = fresh ? randomId('s') : saved!.id;
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ id, at: now }));
      return { id, fresh };
    },
    { id: randomId('s'), fresh: true },
  );
}

function device(): string {
  const w = window.innerWidth;
  const touch = safe(() => window.matchMedia('(pointer: coarse)').matches, false);
  if (touch && w < 768) return 'phone';
  if (touch && w < 1200) return 'tablet';
  return w < 768 ? 'phone' : 'desktop';
}

/** Where this visit came from: kept for the whole visit (the first page's referrer and UTM tags). */
function source(fresh: boolean): SiteSource {
  const saved = !fresh ? safe(() => JSON.parse(sessionStorage.getItem(SOURCE_KEY) || 'null') as SiteSource | null, null) : null;
  if (saved) return { ...saved, device: device(), lang: currentLang };
  const q = new URLSearchParams(window.location.search);
  const ref = document.referrer && !document.referrer.startsWith(window.location.origin) ? document.referrer : '';
  const src: SiteSource = {
    path: window.location.pathname,
    referrer: ref || undefined,
    utmSource: q.get('utm_source') || undefined,
    utmMedium: q.get('utm_medium') || undefined,
    utmCampaign: q.get('utm_campaign') || undefined,
  };
  safe(() => sessionStorage.setItem(SOURCE_KEY, JSON.stringify(src)), undefined);
  return { ...src, device: device(), lang: currentLang };
}

export function trackSiteEvent(e: SiteEvent) {
  if (!trackingAllowed()) return;
  queue.push(e);
  if (queue.length >= 40) flushSiteEvents();
}

/** Send what is queued. keepalive lets it finish while the page closes or navigates. */
export function flushSiteEvents() {
  if (!queue.length || !trackingAllowed()) return;
  const events = queue.splice(0, 60);
  const s = session();
  const body = JSON.stringify({ visitorId: visitorId(), sessionId: s.id, ...source(s.fresh), events });
  safe(
    () =>
      void fetch(`${resolveBaseUrl()}/public/site-events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
        credentials: 'omit',
      }).catch(() => undefined),
    undefined,
  );
  if (queue.length) flushSiteEvents();
}

/** Which click this is: sign-up, WhatsApp, or a `data-track` element. Null = not tracked. */
function classify(el: Element): { name: string; detail?: string } | null {
  const tracked = el.closest<HTMLElement>('[data-track]');
  if (tracked?.dataset.track) return { name: tracked.dataset.track, detail: tracked.dataset.trackDetail };
  const link = el.closest<HTMLAnchorElement>('a[href]');
  if (!link) return null;
  const href = link.getAttribute('href') || '';
  if (/\/register(\?|$)/.test(href)) {
    const plan = safe(() => new URL(href, window.location.origin).searchParams.get('plan') || undefined, undefined);
    return { name: 'signup', detail: plan };
  }
  if (/wa\.me|whatsapp\.com/.test(href)) return { name: 'whatsapp' };
  return null;
}

const sectionOf = (el: Element) => {
  const id = el.closest('section[id]')?.id;
  return id && SECTIONS.includes(id) ? id : undefined;
};

/**
 * Landing tracker: one page view, section time (IntersectionObserver), key clicks, cost-table
 * edits, FAQ opens and scroll depth. Batches every 10 s and when the tab hides or closes.
 */
export function useSiteAnalytics(lang: string) {
  useEffect(() => {
    currentLang = lang;
  }, [lang]);

  useEffect(() => {
    if (!trackingAllowed()) return;
    trackSiteEvent({ type: 'pageview' });

    // ── sections: time while at least 35% is on screen and the tab is visible ──
    const visibleSince = new Map<string, number>();
    const pending = new Map<string, number>();
    const settle = (id: string, now: number) => {
      const since = visibleSince.get(id);
      if (since != null) {
        pending.set(id, (pending.get(id) ?? 0) + (now - since));
        visibleSince.set(id, now);
      }
    };
    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              const now = Date.now();
              for (const e of entries) {
                const id = (e.target as HTMLElement).id;
                if (e.isIntersecting && document.visibilityState === 'visible') {
                  if (!visibleSince.has(id)) visibleSince.set(id, now);
                  if (!pending.has(id)) pending.set(id, 0);
                } else {
                  settle(id, now);
                  visibleSince.delete(id);
                }
              }
            },
            { threshold: 0.35 },
          )
        : null;
    const observed = new Set<Element>();
    const observeAll = () => {
      for (const id of SECTIONS) {
        const el = document.getElementById(id);
        if (el && !observed.has(el)) {
          observed.add(el);
          io?.observe(el);
        }
      }
    };
    observeAll();
    // Sections mount late on some pages (lazy film): look again once.
    const late = window.setTimeout(observeAll, 3000);

    // ── scroll depth ──
    let maxDepth = 0;
    let sentDepth = 0;
    const onScroll = () => {
      const doc = document.documentElement;
      const total = doc.scrollHeight - window.innerHeight;
      const d = total > 0 ? Math.round(((window.scrollY || doc.scrollTop) / total) * 100) : 100;
      if (d > maxDepth) maxDepth = Math.min(100, d);
    };

    const collect = () => {
      const now = Date.now();
      for (const id of visibleSince.keys()) settle(id, now);
      for (const [id, ms] of pending) {
        trackSiteEvent({ type: 'section', name: id, value: ms });
      }
      pending.clear();
      // Keep visible sections counted on the next round.
      for (const id of visibleSince.keys()) pending.set(id, 0);
      const bucket = Math.floor(maxDepth / 25) * 25;
      if (bucket > sentDepth) {
        sentDepth = bucket;
        trackSiteEvent({ type: 'scroll', value: bucket });
      }
      flushSiteEvents();
    };
    const timer = window.setInterval(collect, FLUSH_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        collect();
        visibleSince.clear();
      } else {
        // Back to the tab: sections still on screen start counting again.
        const now = Date.now();
        for (const el of observed) {
          const r = el.getBoundingClientRect();
          if (r.top < window.innerHeight && r.bottom > 0) visibleSince.set((el as HTMLElement).id, now);
        }
      }
    };

    // ── clicks / edits / FAQ ──
    const onClick = (ev: MouseEvent) => {
      const el = ev.target instanceof Element ? ev.target : null;
      if (!el) return;
      // FAQ: a click on a closed question's summary opens it.
      const det = el.closest('summary')?.parentElement;
      if (det instanceof HTMLDetailsElement && !det.open && det.dataset.trackDetail && det.closest('#faq')) {
        trackSiteEvent({ type: 'click', name: 'faq_open', detail: det.dataset.trackDetail, section: 'faq' });
        return;
      }
      const c = classify(el);
      if (c) trackSiteEvent({ type: 'click', name: c.name, detail: c.detail, section: sectionOf(el) });
    };
    const editedSalaries = new Set<string>();
    const onChange = (ev: Event) => {
      const el = ev.target instanceof HTMLInputElement ? ev.target : null;
      if (!el || !el.closest('#cost')) return;
      const role = el.dataset.trackDetail;
      if (el.type === 'checkbox') {
        trackSiteEvent({ type: 'click', name: el.checked ? 'cost_role_on' : 'cost_role_off', detail: role, section: 'cost' });
      } else if (role && !editedSalaries.has(role)) {
        editedSalaries.add(role);
        trackSiteEvent({ type: 'click', name: 'cost_salary_edit', detail: role, section: 'cost' });
      }
    };

    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('click', onClick, true);
    document.addEventListener('change', onChange, true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', collect);
    return () => {
      collect();
      window.clearInterval(timer);
      window.clearTimeout(late);
      io?.disconnect();
      window.removeEventListener('scroll', onScroll);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('change', onChange, true);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', collect);
    };
  }, []);
}
