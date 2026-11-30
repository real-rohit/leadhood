import type { CatalogSessionActions, CatalogSessionProducts } from '../../core/database/schema/catalog_analytics.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VISITOR_RE = /^[A-Za-z0-9_-]{8,40}$/;
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{8,24}$/;
const DEVICES = ['mobile', 'tablet', 'desktop'];
const MAX_PRODUCTS = 500;
const MAX_TERMS = 30;
/** One visit never counts more than this much time. */
const MAX_MS = 6 * 60 * 60 * 1000;

/** A product counts as seen from this much time on screen (or when opened). */
export const PRODUCT_SEEN_MS = 2000;
/** Top products of a visit: ms + opens × this. */
export const OPEN_WEIGHT_MS = 10_000;

/** Interest score weights, in one place so they can be tuned. */
export const INTEREST_WEIGHTS = {
  seen: 1,
  perTenSeconds: 1,
  tenSecondsCap: 6,
  opened: 3,
  perMedia: 1,
  mediaCap: 5,
  leadMultiplier: 1.5,
  repeatDay: 3,
} as const;

/** A product is "seen but skipped" when seen in at least this many visits and opened in under this share. */
export const SKIPPED_MIN_SEEN = 3;
export const SKIPPED_MAX_OPEN_RATE = 0.1;
/** A product is "ignored" when seen in under this share of the catalogue's visits (needs enough visits). */
export const IGNORED_MAX_VIEW_RATE = 0.05;
export const IGNORED_MIN_VISITS = 5;

/** A cleaned beacon from the public catalogue page. */
export type CatalogBeacon = {
  sessionId: string;
  visitorId: string;
  token: string | null;
  device: string | null;
  referrer: string | null;
  activeMs: number;
  products: CatalogSessionProducts;
  searches: string[];
  categories: string[];
  actions: CatalogSessionActions;
};

const text = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '';
const int = (v: unknown, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : min;
};

function cleanTerms(v: unknown): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(v) ? v : []) {
    const t = text(raw, 80).toLowerCase();
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= MAX_TERMS) break;
  }
  return out;
}

/** Checks and trims what a visitor's browser sent; null when it can't be used. */
export function cleanCatalogBeacon(input: unknown): CatalogBeacon | null {
  if (!input || typeof input !== 'object') return null;
  const b = input as Record<string, unknown>;
  const sessionId = String(b.sessionId || '');
  const visitorId = String(b.visitorId || '');
  if (!UUID_RE.test(sessionId) || !VISITOR_RE.test(visitorId)) return null;

  const rawToken = b.token === undefined || b.token === null || b.token === '' ? null : String(b.token);
  if (rawToken !== null && !SHARE_TOKEN_RE.test(rawToken)) return null;

  const products: CatalogSessionProducts = {};
  const rawProducts = b.products && typeof b.products === 'object' ? (b.products as Record<string, unknown>) : {};
  for (const [id, v] of Object.entries(rawProducts).slice(0, MAX_PRODUCTS)) {
    if (!UUID_RE.test(id) || !v || typeof v !== 'object') continue;
    const p = v as Record<string, unknown>;
    products[id.toLowerCase()] = {
      ms: int(p.ms, 0, MAX_MS),
      opens: int(p.opens, 0, 999),
      media: int(p.media, 0, 9999),
    };
  }

  const a = b.actions && typeof b.actions === 'object' ? (b.actions as Record<string, unknown>) : {};
  const actions: CatalogSessionActions = {};
  if (int(a.share, 0, 99)) actions.share = int(a.share, 0, 99);
  if (int(a.print, 0, 99)) actions.print = int(a.print, 0, 99);

  const device = text(b.device, 16);
  return {
    sessionId,
    visitorId,
    token: rawToken,
    device: DEVICES.includes(device) ? device : null,
    referrer: text(b.referrer, 200) || null,
    activeMs: int(b.activeMs, 0, MAX_MS),
    products,
    searches: cleanTerms(b.searches),
    categories: cleanTerms(b.categories),
    actions,
  };
}

/** "45s", "2m 05s", "1h 02m". */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  if (m < 60) return `${m}m ${String(total % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export const isSeen = (p: { ms: number; opens: number }) => p.ms >= PRODUCT_SEEN_MS || p.opens > 0;

/** Product ids of a visit, most looked-at first (ms + opens × 10 s), seen products only. */
export function topProductIds(products: CatalogSessionProducts, limit = 3): string[] {
  return Object.entries(products || {})
    .filter(([, p]) => isSeen(p))
    .sort((a, b) => b[1].ms + b[1].opens * OPEN_WEIGHT_MS - (a[1].ms + a[1].opens * OPEN_WEIGHT_MS))
    .slice(0, limit)
    .map(([id]) => id);
}

/** The one timeline line of a visit. Names come from the database, never from the browser. */
export function timelineLine(catalogName: string, activeMs: number, topNames: string[]): string {
  const looked = topNames.length ? ` · looked at ${topNames.join(', ')}` : '';
  return `Opened catalogue "${catalogName}" · ${formatDuration(activeMs)}${looked}`;
}

export type SessionLite = {
  id: string;
  catalogId: string;
  shareLinkId: string | null;
  leadId: string | null;
  visitorId: string;
  device: string | null;
  activeMs: number;
  products: CatalogSessionProducts;
  searches: string[];
  categories: string[];
  actions: CatalogSessionActions;
  startedAt: Date;
  lastSeenAt: Date;
};

export type ProductMeta = { id: string; name: string; image?: string | null };

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

function topCounts(lists: string[][], limit = 20) {
  const m = new Map<string, { term: string; count: number }>();
  for (const l of lists) {
    for (const t of l || []) {
      const cur = m.get(t) ?? { term: t, count: 0 };
      cur.count += 1;
      m.set(t, cur);
    }
  }
  return [...m.values()].sort((a, b) => b.count - a.count || a.term.localeCompare(b.term)).slice(0, limit);
}

export type VisitView = {
  id: string;
  catalogId: string;
  leadId: string | null;
  senderId: string | null;
  anotherDevice: boolean;
  device: string | null;
  startedAt: Date;
  activeMs: number;
  topProducts: { id: string; name: string }[];
  searches: string[];
};

/** Visits per share link that came from more than one visitor id = the link was forwarded. */
export function forwardedLinkIds(rows: Pick<SessionLite, 'shareLinkId' | 'visitorId'>[]): Set<string> {
  const byLink = new Map<string, Set<string>>();
  for (const r of rows) {
    if (!r.shareLinkId) continue;
    const s = byLink.get(r.shareLinkId) ?? new Set<string>();
    s.add(r.visitorId);
    byLink.set(r.shareLinkId, s);
  }
  return new Set([...byLink.entries()].filter(([, s]) => s.size > 1).map(([id]) => id));
}

/** Totals, per-product attention, searches and recent visits of one catalogue (visits newest first). */
export function summarizeCatalogSessions(
  rows: SessionLite[],
  catalogProducts: ProductMeta[],
  links: { sent: number; opened: number },
  senderOf: (shareLinkId: string | null) => string | null = () => null,
  recent = 50,
) {
  const n = rows.length;
  const names = new Map(catalogProducts.map((p) => [p.id, p.name]));
  const visitors = new Set(rows.map((r) => r.visitorId));
  const leads = new Set(rows.map((r) => r.leadId).filter(Boolean));
  const totalMs = rows.reduce((t, r) => t + r.activeMs, 0);
  const forwarded = forwardedLinkIds(rows);

  const stat = new Map<string, { seen: number; ms: number; opens: number; media: number }>();
  for (const r of rows) {
    for (const [id, p] of Object.entries(r.products || {})) {
      if (!names.has(id)) continue;
      const cur = stat.get(id) ?? { seen: 0, ms: 0, opens: 0, media: 0 };
      if (isSeen(p)) cur.seen += 1;
      cur.ms += p.ms;
      cur.opens += p.opens;
      cur.media += p.media;
      stat.set(id, cur);
    }
  }
  const productRows = catalogProducts.map((p) => {
    const s = stat.get(p.id) ?? { seen: 0, ms: 0, opens: 0, media: 0 };
    return {
      id: p.id,
      name: p.name,
      image: p.image ?? null,
      visits: s.seen,
      visitsPct: pct(s.seen, n),
      avgMs: s.seen ? Math.round(s.ms / s.seen) : 0,
      opens: s.opens,
      media: s.media,
    };
  });
  productRows.sort((a, b) => b.visits - a.visits || b.opens - a.opens || a.name.localeCompare(b.name));

  return {
    totals: {
      linksSent: links.sent,
      linksOpened: links.opened,
      openRatePct: pct(links.opened, links.sent),
      visits: n,
      visitors: visitors.size,
      leadsReached: leads.size,
      totalActiveMs: totalMs,
      avgActiveMs: n ? Math.round(totalMs / n) : 0,
      shares: rows.reduce((t, r) => t + (r.actions?.share ?? 0), 0),
      prints: rows.reduce((t, r) => t + (r.actions?.print ?? 0), 0),
      lastVisitAt: rows[0]?.lastSeenAt ?? null,
    },
    products: productRows,
    unseenProducts: productRows.filter((p) => p.visits === 0).map((p) => ({ id: p.id, name: p.name })),
    searches: topCounts(rows.map((r) => r.searches)),
    categories: topCounts(rows.map((r) => r.categories)),
    visits: rows.slice(0, recent).map(
      (r): VisitView => ({
        id: r.id,
        catalogId: r.catalogId,
        leadId: r.leadId,
        senderId: senderOf(r.shareLinkId),
        anotherDevice: !!r.shareLinkId && forwarded.has(r.shareLinkId),
        device: r.device,
        startedAt: r.startedAt,
        activeMs: r.activeMs,
        topProducts: topProductIds(r.products, 3).map((id) => ({ id, name: names.get(id) ?? 'Product' })),
        searches: (r.searches || []).slice(0, 5),
      }),
    ),
  };
}

export type InterestStat = {
  productId: string;
  score: number;
  visits: number;
  leadIds: Set<string>;
  ms: number;
  opens: number;
  media: number;
  openedVisits: number;
  catalogs: Map<string, number>;
  /** leadId → { ms, last } for the "who looked most" list. */
  byLead: Map<string, { ms: number; opens: number; last: Date }>;
};

const dayKey = (d: Date) => d.toISOString().slice(0, 10);

/** Interest of every product seen in a set of visits, with the weights in INTEREST_WEIGHTS. */
export function computeProductInterest(rows: SessionLite[]): Map<string, InterestStat> {
  const W = INTEREST_WEIGHTS;
  const out = new Map<string, InterestStat>();
  // productId → visitorId → days seen
  const days = new Map<string, Map<string, Set<string>>>();

  for (const r of rows) {
    for (const [id, p] of Object.entries(r.products || {})) {
      if (!isSeen(p)) continue;
      let pts = W.seen;
      pts += Math.min(W.tenSecondsCap, Math.floor(p.ms / 10_000)) * W.perTenSeconds;
      if (p.opens > 0) pts += W.opened;
      pts += Math.min(W.mediaCap, p.media) * W.perMedia;
      if (r.leadId) pts *= W.leadMultiplier;

      const cur = out.get(id) ?? {
        productId: id,
        score: 0,
        visits: 0,
        leadIds: new Set<string>(),
        ms: 0,
        opens: 0,
        media: 0,
        openedVisits: 0,
        catalogs: new Map<string, number>(),
        byLead: new Map(),
      };
      cur.score += pts;
      cur.visits += 1;
      cur.ms += p.ms;
      cur.opens += p.opens;
      cur.media += p.media;
      if (p.opens > 0) cur.openedVisits += 1;
      cur.catalogs.set(r.catalogId, (cur.catalogs.get(r.catalogId) ?? 0) + 1);
      if (r.leadId) {
        cur.leadIds.add(r.leadId);
        const l = cur.byLead.get(r.leadId) ?? { ms: 0, opens: 0, last: r.startedAt };
        l.ms += p.ms;
        l.opens += p.opens;
        if (r.startedAt > l.last) l.last = r.startedAt;
        cur.byLead.set(r.leadId, l);
      }
      out.set(id, cur);

      const byVisitor = days.get(id) ?? new Map<string, Set<string>>();
      const set = byVisitor.get(r.visitorId) ?? new Set<string>();
      set.add(dayKey(r.startedAt));
      byVisitor.set(r.visitorId, set);
      days.set(id, byVisitor);
    }
  }
  // Seen again by the same visitor on another day.
  for (const [id, byVisitor] of days) {
    const cur = out.get(id)!;
    for (const set of byVisitor.values()) if (set.size > 1) cur.score += W.repeatDay;
  }
  return out;
}

export type ProductSort = 'score' | 'rising' | 'skipped' | 'ignored';

export type RankedProduct = {
  id: string;
  name: string;
  image: string | null;
  score: number;
  rank: number;
  trendPct: number | null;
  visits: number;
  viewRatePct: number;
  leads: number;
  avgMs: number;
  opens: number;
  media: number;
  catalogIds: string[];
};

/**
 * Ranked product interest for the current period against the previous one of the same length.
 * `totalVisits` = visits of the current period (for the view rate); `inCatalog` lists every product
 * placed in the filtered catalogues so "ignored" can include products nobody saw.
 */
export function rankProducts(
  current: SessionLite[],
  previous: SessionLite[],
  meta: ProductMeta[],
  inCatalog: Set<string>,
  sort: ProductSort = 'score',
): RankedProduct[] {
  const cur = computeProductInterest(current);
  const prev = computeProductInterest(previous);
  const metaById = new Map(meta.map((m) => [m.id, m]));
  const total = current.length;

  const toRow = (id: string, rank: number): RankedProduct | null => {
    const m = metaById.get(id);
    if (!m) return null;
    const c = cur.get(id);
    const p = prev.get(id);
    const score = c ? Math.round(c.score * 10) / 10 : 0;
    const trend = p && p.score > 0 ? Math.round(((score - p.score) / p.score) * 100) : null;
    return {
      id,
      name: m.name,
      image: m.image ?? null,
      score,
      rank,
      trendPct: trend,
      visits: c?.visits ?? 0,
      viewRatePct: pct(c?.visits ?? 0, total),
      leads: c?.leadIds.size ?? 0,
      avgMs: c?.visits ? Math.round(c.ms / c.visits) : 0,
      opens: c?.opens ?? 0,
      media: c?.media ?? 0,
      catalogIds: c ? [...c.catalogs.keys()] : [],
    };
  };

  const ranked = [...cur.entries()]
    .filter(([id]) => metaById.has(id))
    .sort((a, b) => b[1].score - a[1].score)
    .map(([id], i) => toRow(id, i + 1))
    .filter((r): r is RankedProduct => !!r);

  switch (sort) {
    case 'rising':
      return ranked
        .filter((r) => r.score > 0 && (r.trendPct === null || r.trendPct > 0))
        .sort((a, b) => (b.trendPct ?? 1000) - (a.trendPct ?? 1000) || b.score - a.score);
    case 'skipped':
      return ranked
        .filter((r) => {
          const c = cur.get(r.id)!;
          return c.visits >= SKIPPED_MIN_SEEN && c.openedVisits / c.visits < SKIPPED_MAX_OPEN_RATE;
        })
        .sort((a, b) => b.visits - a.visits);
    case 'ignored': {
      if (total < IGNORED_MIN_VISITS) return [];
      const seenRank = new Map(ranked.map((r) => [r.id, r]));
      const out: RankedProduct[] = [];
      for (const id of inCatalog) {
        const r = seenRank.get(id) ?? toRow(id, 0);
        if (r && r.viewRatePct / 100 < IGNORED_MAX_VIEW_RATE) out.push(r);
      }
      return out.sort((a, b) => a.visits - b.visits || a.name.localeCompare(b.name));
    }
    default:
      return ranked;
  }
}

/** Visits per day for the chart, oldest first, with links sent as a second line. */
export function dailySeries(
  visits: { at: Date }[],
  links: { at: Date }[],
  days: number,
  now = new Date(),
): { day: string; visits: number; linksSent: number }[] {
  const out = new Map<string, { day: string; visits: number; linksSent: number }>();
  for (let i = days - 1; i >= 0; i--) {
    const day = dayKey(new Date(now.getTime() - i * 86_400_000));
    out.set(day, { day, visits: 0, linksSent: 0 });
  }
  for (const v of visits) {
    const row = out.get(dayKey(v.at));
    if (row) row.visits += 1;
  }
  for (const l of links) {
    const row = out.get(dayKey(l.at));
    if (row) row.linksSent += 1;
  }
  return [...out.values()];
}

/** CSV of the ranked products table (cells with commas, quotes or line breaks are quoted). */
export function productsCsv(rows: RankedProduct[]): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? '' : String(v);
    // Spreadsheet formula guard: a name starting with = + - @ must not run as a formula.
    const safe = /^[=+\-@]/.test(s) && Number.isNaN(Number(s)) ? `'${s}` : s;
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
  };
  const head = ['Rank', 'Product', 'Score', 'Trend %', 'Visits', 'View rate %', 'Leads', 'Avg seconds', 'Opens', 'Media views'];
  const lines = rows.map((r) =>
    [r.rank, r.name, r.score, r.trendPct ?? '', r.visits, r.viewRatePct, r.leads, Math.round(r.avgMs / 1000), r.opens, r.media]
      .map(cell)
      .join(','),
  );
  return [head.join(','), ...lines].join('\n');
}
