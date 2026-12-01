/**
 * Pure helpers for the website analytics: clean what the browser sends before it is stored.
 * Nothing here trusts the client: every string is clipped and checked against a small pattern.
 */

export const SITE_EVENT_TYPES = ['pageview', 'section', 'click', 'scroll'] as const;
export type SiteEventType = (typeof SITE_EVENT_TYPES)[number] | 'demo_submit' | 'register';

/** Landing section ids (`<section id>`), in page order. */
export const SITE_SECTIONS = [
  'top',
  'cost',
  'proof',
  'jobs',
  'powers',
  'promise',
  'pricing',
  'boss',
  'skills',
  'agent-film',
  'faq',
  'demo',
] as const;

/** Click names the tracker sends. */
export const SITE_CLICKS = [
  'signup',
  'book_demo',
  'whatsapp',
  'skills_job',
  'cost_role_on',
  'cost_role_off',
  'cost_salary_edit',
  'faq_open',
  'language',
] as const;

export const MAX_EVENTS_PER_BATCH = 60;
const ID_RE = /^[A-Za-z0-9_-]{8,40}$/;
const NAME_RE = /^[A-Za-z0-9_.:@-]{1,80}$/;

export type RawSiteBatch = {
  visitorId?: unknown;
  sessionId?: unknown;
  path?: unknown;
  referrer?: unknown;
  utmSource?: unknown;
  utmMedium?: unknown;
  utmCampaign?: unknown;
  device?: unknown;
  lang?: unknown;
  /** Visitor's Do Not Track: the tracker never sends then, and the server drops it too. */
  dnt?: unknown;
  events?: unknown;
};

export type CleanSiteContext = {
  visitorId: string;
  sessionId: string;
  path: string | null;
  referrerDomain: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  device: string | null;
  lang: string | null;
};

export type CleanSiteEvent = {
  type: SiteEventType;
  name: string | null;
  detail: string | null;
  section: string | null;
  value: number | null;
};

const str = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.trim().slice(0, max);
  return s || null;
};

/** Lowercase tag-like text (UTM values): letters, digits and - _ . + only. */
export const cleanTag = (v: unknown, max = 100): string | null => {
  const s = str(v, max * 2);
  if (!s) return null;
  const out = s
    .toLowerCase()
    .replace(/[^a-z0-9_.+\- ]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, max);
  return out || null;
};

/** The host of a referrer URL, without www. Null for our own site or a bad URL. */
export function referrerDomain(v: unknown, ownHosts: string[] = []): string | null {
  const s = str(v, 500);
  if (!s) return null;
  try {
    const host = new URL(s).hostname.toLowerCase().replace(/^www\./, '');
    if (!host || host.length > 120) return null;
    if (ownHosts.some((h) => host === h || host.endsWith(`.${h}`))) return null;
    return host;
  } catch {
    return null;
  }
}

/** Only the path of the page (no query string: it can carry personal data). */
export function cleanPath(v: unknown): string | null {
  const s = str(v, 400);
  if (!s || !s.startsWith('/')) return null;
  const path = s.split(/[?#]/)[0].replace(/[^A-Za-z0-9/_.\-]/g, '').slice(0, 200);
  return path || '/';
}

export function cleanContext(b: RawSiteBatch, ownHosts: string[]): CleanSiteContext | null {
  const visitorId = typeof b.visitorId === 'string' && ID_RE.test(b.visitorId) ? b.visitorId : null;
  const sessionId = typeof b.sessionId === 'string' && ID_RE.test(b.sessionId) ? b.sessionId : null;
  if (!visitorId || !sessionId) return null;
  const device = ['phone', 'tablet', 'desktop'].includes(String(b.device)) ? String(b.device) : null;
  const lang = typeof b.lang === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(b.lang) ? b.lang : null;
  return {
    visitorId,
    sessionId,
    path: cleanPath(b.path),
    referrerDomain: referrerDomain(b.referrer, ownHosts),
    utmSource: cleanTag(b.utmSource),
    utmMedium: cleanTag(b.utmMedium),
    utmCampaign: cleanTag(b.utmCampaign),
    device,
    lang,
  };
}

/** Keep the events we know, with clipped names and sane numbers; drop the rest. */
export function cleanEvents(raw: unknown): CleanSiteEvent[] {
  if (!Array.isArray(raw)) return [];
  const out: CleanSiteEvent[] = [];
  for (const e of raw.slice(0, MAX_EVENTS_PER_BATCH)) {
    if (!e || typeof e !== 'object') continue;
    const r = e as Record<string, unknown>;
    const type = String(r.type ?? '');
    const pick = (v: unknown) => (typeof v === 'string' && NAME_RE.test(v) ? v : null);
    const name = pick(r.name);
    const detail = pick(r.detail);
    const section = pick(r.section);
    const num = typeof r.value === 'number' && Number.isFinite(r.value) ? Math.round(r.value) : null;
    if (type === 'pageview') {
      out.push({ type, name: null, detail: null, section: null, value: null });
    } else if (type === 'section') {
      if (!name || !(SITE_SECTIONS as readonly string[]).includes(name)) continue;
      // Time seen, capped at 30 minutes (a tab left open).
      const ms = num == null ? 0 : Math.max(0, Math.min(num, 30 * 60_000));
      out.push({ type, name, detail: null, section: null, value: ms });
    } else if (type === 'click') {
      if (!name || !(SITE_CLICKS as readonly string[]).includes(name)) continue;
      const sec = section && (SITE_SECTIONS as readonly string[]).includes(section) ? section : null;
      out.push({ type, name, detail: detail?.slice(0, 80) ?? null, section: sec, value: null });
    } else if (type === 'scroll') {
      if (num == null) continue;
      out.push({ type, name: null, detail: null, section: null, value: Math.max(0, Math.min(num, 100)) });
    } else if (type === 'register') {
      out.push({ type, name: null, detail: detail?.slice(0, 80) ?? null, section: null, value: null });
    }
  }
  return out;
}

