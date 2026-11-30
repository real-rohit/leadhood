import type { PitchSessionClick, PitchSessionSections } from '../../core/database/schema/pitches.js';

/** Max size of a pitch's own HTML page. */
export const PITCH_MAX_HTML = 3 * 1024 * 1024;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VISITOR_RE = /^[A-Za-z0-9_-]{8,40}$/;
const DEVICES = ['mobile', 'tablet', 'desktop'];
const MAX_SECTIONS = 60;
const MAX_CLICKS = 200;
/** One visit never counts more than this much reading time. */
const MAX_MS = 6 * 60 * 60 * 1000;
/** A section counts as read from this much time on screen. */
export const SECTION_SEEN_MS = 3000;

/** A cleaned beacon from the public page. */
export type PitchBeacon = {
  sessionId: string;
  visitorId: string;
  device: string | null;
  referrer: string | null;
  activeMs: number;
  maxScroll: number;
  sections: PitchSessionSections;
  clicks: PitchSessionClick[];
};

const text = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const int = (v: unknown, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
};

/** Checks and trims what a visitor's browser sent; null when it can't be used. */
export function cleanPitchBeacon(input: unknown): PitchBeacon | null {
  if (!input || typeof input !== 'object') return null;
  const b = input as Record<string, unknown>;
  const sessionId = String(b.sessionId || '');
  const visitorId = String(b.visitorId || '');
  if (!UUID_RE.test(sessionId) || !VISITOR_RE.test(visitorId)) return null;

  const sections: PitchSessionSections = {};
  const rawSections = b.sections && typeof b.sections === 'object' ? (b.sections as Record<string, unknown>) : {};
  for (const [rawKey, v] of Object.entries(rawSections).slice(0, MAX_SECTIONS)) {
    const key = text(rawKey, 60);
    if (!key || !v || typeof v !== 'object') continue;
    const s = v as Record<string, unknown>;
    sections[key] = { label: text(s.label, 80) || key, ms: int(s.ms, 0, MAX_MS), o: int(s.o, 0, 999) };
  }

  const clicks: PitchSessionClick[] = [];
  for (const c of Array.isArray(b.clicks) ? b.clicks.slice(0, MAX_CLICKS) : []) {
    if (!c || typeof c !== 'object') continue;
    const r = c as Record<string, unknown>;
    const label = text(r.label, 80);
    if (!label) continue;
    clicks.push({ label, section: text(r.section, 60) || null, t: int(r.t, 0, MAX_MS) });
  }

  const device = text(b.device, 16);
  return {
    sessionId,
    visitorId,
    device: DEVICES.includes(device) ? device : null,
    referrer: text(b.referrer, 200) || null,
    activeMs: int(b.activeMs, 0, MAX_MS),
    maxScroll: int(b.maxScroll, 0, 100),
    sections,
    clicks,
  };
}

type SessionRow = {
  id: string;
  visitorId: string;
  device: string | null;
  referrer: string | null;
  activeMs: number;
  maxScroll: number;
  sections: PitchSessionSections;
  clicks: PitchSessionClick[];
  startedAt: Date;
  lastSeenAt: Date;
};

/** Totals, per-section reading and clicks over a set of visits (newest first). */
export function summarizePitchSessions(rows: SessionRow[], recent = 50) {
  const visitors = new Set(rows.map((r) => r.visitorId));
  const totalMs = rows.reduce((n, r) => n + r.activeMs, 0);

  const sec = new Map<string, { key: string; label: string; o: number; reached: number; totalMs: number }>();
  const clicks = new Map<string, { label: string; section: string | null; count: number; visits: number }>();
  for (const r of rows) {
    for (const [key, s] of Object.entries(r.sections || {})) {
      const cur = sec.get(key) ?? { key, label: s.label, o: s.o, reached: 0, totalMs: 0 };
      cur.label = s.label || cur.label;
      cur.o = Math.min(cur.o, s.o);
      cur.totalMs += s.ms;
      if (s.ms >= SECTION_SEEN_MS) cur.reached += 1;
      sec.set(key, cur);
    }
    const seen = new Set<string>();
    for (const c of r.clicks || []) {
      const k = `${c.section ?? ''}\u0000${c.label}`;
      const cur = clicks.get(k) ?? { label: c.label, section: c.section, count: 0, visits: 0 };
      cur.count += 1;
      if (!seen.has(k)) cur.visits += 1;
      seen.add(k);
      clicks.set(k, cur);
    }
  }
  const sectionLabel = (key: string | null) => (key ? sec.get(key)?.label ?? key : null);
  const n = rows.length;

  return {
    totals: {
      visits: n,
      visitors: visitors.size,
      totalActiveMs: totalMs,
      avgActiveMs: n ? Math.round(totalMs / n) : 0,
      avgScroll: n ? Math.round(rows.reduce((t, r) => t + r.maxScroll, 0) / n) : 0,
      lastVisitAt: rows[0]?.lastSeenAt ?? null,
    },
    sections: [...sec.values()]
      .sort((a, b) => a.o - b.o)
      .map((s) => ({
        key: s.key,
        label: s.label,
        reached: s.reached,
        reachedPct: n ? Math.round((s.reached / n) * 100) : 0,
        totalMs: s.totalMs,
        avgMs: s.reached ? Math.round(s.totalMs / s.reached) : 0,
      })),
    clicks: [...clicks.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 30)
      .map((c) => ({ ...c, sectionLabel: sectionLabel(c.section) })),
    visits: rows.slice(0, recent).map((r) => {
      const top = Object.entries(r.sections || {}).sort((a, b) => b[1].ms - a[1].ms)[0];
      return {
        id: r.id,
        visitorId: r.visitorId,
        device: r.device,
        referrer: r.referrer,
        startedAt: r.startedAt,
        lastSeenAt: r.lastSeenAt,
        activeMs: r.activeMs,
        maxScroll: r.maxScroll,
        topSection: top && top[1].ms >= SECTION_SEEN_MS ? top[1].label : null,
        sectionsRead: Object.values(r.sections || {}).filter((s) => s.ms >= SECTION_SEEN_MS).length,
        clicks: (r.clicks || []).slice(-20).map((c) => ({ label: c.label, section: sectionLabel(c.section), t: c.t })),
      };
    }),
  };
}
