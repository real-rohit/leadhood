/**
 * G10.7: how the blog's posts are doing and which older posts need work — posts losing clicks
 * (content decay), posts competing for the same search (cannibalization), posts no other post
 * links to (orphans), and the links in and out of each post. Pure functions; the service reads
 * the numbers.
 */

export interface HealthPost {
  id: string;
  slug: string;
  title: string;
  bodyHtml: string;
  focusKeyphrase: string | null;
}

export interface PostLinks {
  /** Other posts that link to this one. */
  in: string[];
  /** Links to the business's own pages and posts. */
  outInternal: number;
  /** Links to other websites. */
  outExternal: number;
}

const HREF = /<a\b[^>]*\shref="([^"]+)"/gi;

/** The hrefs of a post, split into own-site paths and other sites (own hosts count as own). */
export function postHrefs(
  html: string,
  ownHosts: string[],
): { internal: string[]; external: number } {
  const internal: string[] = [];
  let external = 0;
  for (const m of html.matchAll(HREF)) {
    const href = m[1].replace(/&amp;/g, '&');
    if (href.startsWith('#') || /^(mailto|tel):/i.test(href)) continue;
    if (href.startsWith('/')) {
      internal.push(href.split(/[?#]/)[0].replace(/\/+$/, '') || '/');
      continue;
    }
    try {
      const url = new URL(href);
      // The tracked WhatsApp link (/api/r/…) is a button, not a link to read.
      if (/\/api\/r\//.test(url.pathname)) continue;
      if (ownHosts.includes(url.host.toLowerCase())) {
        internal.push(url.pathname.replace(/\/+$/, '') || '/');
      } else external += 1;
    } catch {
      /* not a link */
    }
  }
  return { internal, external };
}

/** Links in and out of every post. */
export function linkGraph(
  posts: HealthPost[],
  ownHosts: string[],
): Record<string, PostLinks> {
  const bySlugPath = new Map(posts.map((p) => [`/blog/${p.slug}`, p.id]));
  const out: Record<string, PostLinks> = {};
  for (const p of posts) out[p.id] = { in: [], outInternal: 0, outExternal: 0 };
  for (const p of posts) {
    const { internal, external } = postHrefs(p.bodyHtml, ownHosts);
    out[p.id].outInternal = internal.length;
    out[p.id].outExternal = external;
    for (const path of new Set(internal)) {
      const target = bySlugPath.get(path);
      if (target && target !== p.id && !out[target].in.includes(p.id))
        out[target].in.push(p.id);
    }
  }
  return out;
}

/** A search counts for a keyphrase when it is the keyphrase, or has all its words and little more. */
export function matchesKeyphrase(query: string, keyphrase: string): boolean {
  const words = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .split(/\s+/)
      .filter(Boolean);
  const q = words(query);
  const k = words(keyphrase);
  if (!k.length) return false;
  if (q.join(' ') === k.join(' ')) return true;
  return k.every((w) => q.includes(w)) && q.length <= k.length + 2;
}

export interface DecayingPost {
  id: string;
  title: string;
  clicksNow: number;
  clicksBefore: number;
  /** Change in percent (negative = fewer clicks). */
  change: number;
}

/**
 * Content decay: at least 10 clicks in the 28 days before, and 30% fewer in the last 28 days.
 * Biggest losses first.
 */
export function decayingPosts(
  posts: { id: string; title: string }[],
  clicks: Map<string, { now: number; before: number }>,
): DecayingPost[] {
  return posts
    .flatMap((p) => {
      const c = clicks.get(p.id);
      if (!c || c.before < 10 || c.now > c.before * 0.7) return [];
      return [
        {
          id: p.id,
          title: p.title,
          clicksNow: c.now,
          clicksBefore: c.before,
          change: Math.round(((c.now - c.before) / c.before) * 100),
        },
      ];
    })
    .sort(
      (a, b) => b.clicksBefore - b.clicksNow - (a.clicksBefore - a.clicksNow),
    );
}

/** Posts set to the same focus keyphrase (they compete for one search on Google). */
export function sameKeyphrase(
  posts: HealthPost[],
): { query: string; ids: string[] }[] {
  const groups = new Map<string, { query: string; ids: string[] }>();
  for (const p of posts) {
    const k = p.focusKeyphrase?.trim().toLowerCase().replace(/\s+/g, ' ');
    if (!k) continue;
    const g = groups.get(k) ?? { query: p.focusKeyphrase!.trim(), ids: [] };
    g.ids.push(p.id);
    groups.set(k, g);
  }
  return [...groups.values()].filter((g) => g.ids.length >= 2);
}

export interface WeekRow {
  week: string;
  query: string;
  clicks: number;
  impressions: number;
  /** Impressions × position, summed. */
  weighted: number;
}

export interface WeekPoint {
  week: string;
  clicks: number;
  impressions: number;
  position: number | null;
  /** Average position for the focus keyphrase that week (null = not shown for it). */
  keyphrasePosition: number | null;
}

/** One point per week (every week in the range, empty ones too). */
export function weeklySeries(
  rows: WeekRow[],
  weeks: string[],
  keyphrase: string | null,
): WeekPoint[] {
  const round = (n: number) => Math.round(n * 10) / 10;
  return weeks.map((week) => {
    const list = rows.filter((r) => r.week === week);
    const impressions = list.reduce((n, r) => n + r.impressions, 0);
    const weighted = list.reduce((n, r) => n + r.weighted, 0);
    const kp = keyphrase
      ? list.filter((r) => matchesKeyphrase(r.query, keyphrase))
      : [];
    const kpImpr = kp.reduce((n, r) => n + r.impressions, 0);
    return {
      week,
      clicks: list.reduce((n, r) => n + r.clicks, 0),
      impressions,
      position: impressions ? round(weighted / impressions) : null,
      keyphrasePosition: kpImpr
        ? round(kp.reduce((n, r) => n + r.weighted, 0) / kpImpr)
        : null,
    };
  });
}

/** The Mondays of the last `count` weeks up to `last` (YYYY-MM-DD), oldest first. */
export function weekStarts(last: string, count: number): string[] {
  const d = new Date(`${last}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  d.setUTCDate(d.getUTCDate() - day);
  const out: string[] = [];
  for (let i = count - 1; i >= 0; i--) {
    const w = new Date(d);
    w.setUTCDate(d.getUTCDate() - i * 7);
    out.push(w.toISOString().slice(0, 10));
  }
  return out;
}

/* ------------------------------------------------------------- G11.2 links */

const TOKEN = /(<[^>]+>)/g;
/** Text inside these is never linked: links, headings, captions, sources, FAQ questions. */
const NO_LINK = /^(a|h[1-6]|figcaption|sup|button|code|pre)$/i;

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const decodeText = (s: string) =>
  s
    .replace(/&nbsp;/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** A phrase as a whole-word, any-case pattern (works for Hindi letters too). */
function phraseRe(phrase: string) {
  return new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRe(phrase.trim()).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`,
    'iu',
  );
}

/** Walks the text parts of the HTML that may hold a link; the callback may replace one. */
function eachLinkableText(
  html: string,
  visit: (text: string) => string | null,
): { html: string; changed: boolean } {
  const parts = html.split(TOKEN);
  const open: string[] = [];
  let changed = false;
  for (let i = 0; i < parts.length && !changed; i++) {
    const part = parts[i];
    if (!part) continue;
    if (part.startsWith('<')) {
      const m = /^<\s*(\/)?\s*([a-z0-9]+)/i.exec(part);
      if (!m || /\/>$/.test(part)) continue;
      if (m[1]) {
        const at = open.lastIndexOf(m[2].toLowerCase());
        if (at >= 0) open.splice(at);
      } else if (!/^(br|hr|img|col|input)$/i.test(m[2])) {
        open.push(m[2].toLowerCase());
      }
      continue;
    }
    if (open.some((tag) => NO_LINK.test(tag))) continue;
    const next = visit(part);
    if (next !== null) {
      parts[i] = next;
      changed = true;
    }
  }
  return { html: parts.join(''), changed };
}

/** Links the first free mention of the phrase (not in a link, heading or caption). */
export function addLinkInHtml(
  html: string,
  phrase: string,
  href: string,
): { html: string; changed: boolean } {
  const re = phraseRe(phrase);
  return eachLinkableText(html, (text) => {
    const m = re.exec(text);
    if (!m) return null;
    const safeHref = href.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    return `${text.slice(0, m.index)}<a href="${safeHref}">${m[0]}</a>${text.slice(m.index + m[0].length)}`;
  });
}

/** The first sentence of the post where one of the phrases could become a link. */
export function linkPlace(
  html: string,
  phrases: string[],
): { phrase: string; sentence: string } | null {
  // The readable text without the parts that can't hold a link, one block per sentence end.
  const plain = decodeText(
    html
      .replace(/<(a|h[1-6]|figcaption|sup)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/(p|li|td|th|blockquote|div|section|aside)>/gi, ' \u2029 ')
      .replace(/<[^>]+>/g, ''),
  ).replace(/[ \t]+/g, ' ');
  for (const phrase of phrases) {
    if (!phrase.trim()) continue;
    const re = phraseRe(phrase);
    // Only where a link can really be added.
    if (
      !eachLinkableText(html, (t) => (re.test(decodeText(t)) ? t : null))
        .changed
    )
      continue;
    const m = re.exec(plain);
    if (!m) continue;
    const before = plain.slice(0, m.index);
    const start =
      Math.max(before.lastIndexOf('. '), before.lastIndexOf('\u2029')) + 1;
    const after = plain.slice(m.index);
    const stops = [after.indexOf('. '), after.indexOf('\u2029')].filter(
      (i) => i >= 0,
    );
    const end =
      m.index + (stops.length ? Math.min(...stops) + 1 : after.length);
    const sentence = plain
      .slice(start, end)
      .replace(/\u2029/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return { phrase: m[0], sentence: sentence.slice(0, 240) };
  }
  return null;
}

/** Outside links of a post (http/https, not the site's own and not the WhatsApp button). */
export function outsideLinks(html: string, ownHosts: string[]): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*\shref="(https?:[^"]+)"/gi)) {
    const href = decodeText(m[1]);
    try {
      const url = new URL(href);
      if (ownHosts.includes(url.host.toLowerCase())) continue;
      if (/\/api\/r\//.test(url.pathname)) continue;
      out.add(url.toString());
    } catch {
      /* not an address */
    }
  }
  for (const m of html.matchAll(/<sup data-source="(https?:[^"]+)"/gi))
    out.add(decodeText(m[1]));
  return [...out];
}
