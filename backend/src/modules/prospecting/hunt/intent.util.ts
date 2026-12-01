/**
 * Leadhood intent score: 0–100 per company, and every point is a stored signal with its type,
 * a short text and the source URL. Signals are built here from Scrapingdog answers, never by the
 * AI, so a score can always be traced to a page. Pure; no I/O.
 */
import type { SignalType } from '../../../core/database/schema/leadhood.js';
import type { PageFacts } from '../../website-check/page-extract.util.js';
import type { AiAnswer, CompanyProfile, JobResult, MapsReview, NewsResult, SerpResponse } from '../providers/scrapingdog.client.js';

/**
 * Score bands. Real companies rarely stack more than three or four signals, so 40+ already means
 * several independent reasons to talk now (set from the live demo hunts, 2026-11-30).
 */
export const HOT_SCORE = 40;
export const WARM_SCORE = 25;

export interface NewSignal {
  type: SignalType;
  text: string;
  sourceUrl: string | null;
  endpoint: string;
  points: number;
  /** One signal per (type, key) in a hunt. */
  dedupeKey: string;
}

/** Most points one signal type adds to a company, so one loud signal cannot fill the score. */
export const TYPE_CAP: Record<SignalType, number> = {
  hiring: 30,
  funding: 25,
  expansion: 20,
  news: 5,
  weak_website: 15,
  no_website: 15,
  not_in_search: 10,
  not_in_ai_answers: 10,
  reviews_pain: 10,
  low_rating: 10,
  growing_reviews: 5,
  company_size: 5,
  competitor_pain: 0,
};

/** Sum of points with the per-type caps, 0–100. */
export function intentScore(signals: Array<{ type: SignalType; points: number }>): number {
  const byType = new Map<SignalType, number>();
  for (const s of signals) byType.set(s.type, (byType.get(s.type) ?? 0) + Math.max(0, s.points));
  let total = 0;
  for (const [type, pts] of byType) total += Math.min(pts, TYPE_CAP[type] ?? 0);
  return Math.max(0, Math.min(100, Math.round(total)));
}

/** Lower case, no legal words or punctuation: "Glow & Co. Pvt Ltd" → "glow co". */
export function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' ')
    .replace(/\b(private|pvt|limited|ltd|llp|llc|inc|incorporated|co\.?|company|corp|corporation|gmbh|plc|the)\b\.?/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** The registrable-ish host of a URL, without www. */
export function domainOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
    return u.hostname.toLowerCase().replace(/^www\./, '') || null;
  } catch {
    return null;
  }
}

/** Does a text or URL name this company (by its name key or its domain)? */
export function mentions(haystack: string, company: { name: string; domain?: string | null }): boolean {
  const h = ` ${nameKey(haystack)} `;
  const k = nameKey(company.name);
  if (k.length >= 3 && h.includes(` ${k} `)) return true;
  const d = company.domain?.toLowerCase();
  return !!d && haystack.toLowerCase().includes(d);
}

const GROWTH_ROLE = /\b(marketing|growth|brand|digital|seo|performance|social media|content|e-?commerce|sales|business development|bd|partnerships?|crm)\b/i;

/** Open roles at the company: growth roles count more (they buy tools and services). */
export function hiringSignals(jobs: JobResult[] | undefined, company: { name: string; domain?: string | null }): NewSignal[] {
  const out: NewSignal[] = [];
  for (const j of jobs ?? []) {
    if (!j?.title || !j.company_name || !mentions(j.company_name, company)) continue;
    const growth = GROWTH_ROLE.test(j.title);
    const link = j.apply_links?.find((a) => a?.link)?.link ?? null;
    out.push({
      type: 'hiring',
      text: `Hiring: ${j.title}${j.location ? ` (${j.location})` : ''}${j.via ? `, ${j.via}` : ''}`.slice(0, 300),
      sourceUrl: link,
      endpoint: 'google_jobs',
      points: growth ? 15 : 8,
      dedupeKey: `hiring:${nameKey(j.title)}`.slice(0, 200),
    });
  }
  return out.slice(0, 5);
}

/**
 * Funding needs money or round words, not just "raises": seen live, "Maverick & Farmer Coffee
 * Raises a Cup to Rohan Bopanna" was read as a funding round.
 */
const FUNDING_ROUND = /\b(series [a-e]|seed round|seed funding|pre-?seed|pre-?series|bridge round|funding round|venture (capital|funding)|angel (round|investors?|funding)|valuation)\b/i;
const FUNDING_MONEY = /\b(raise[sd]?|raising|secures?|secured|bags?|bagged|gets?|lands?|closes?|closed)\b[^.]{0,60}?(₹|rs\.?\s?\d|inr|\$|usd|€|£|\d+(\.\d+)?\s?(crore|cr|lakh|million|mn|billion|bn|m)\b|funding|investment)/i;
const EXPANSION = /\b(expand(s|ing|ed)?|expansion|opens?|opening|new (store|outlet|plant|factory|office|branch|warehouse|cafe|café|clinic)|enters?|entering|acquires?|acquisition)\b/i;
/** Funding, expansion and other news count only when this recent. */
const RECENT_DAYS = 365;

export function isFundingTitle(title: string): boolean {
  return FUNDING_ROUND.test(title) || FUNDING_MONEY.test(title);
}

/** Days since the article; null when Google News gave no date we can read. */
export function ageInDays(date: string | null | undefined, now = new Date()): number | null {
  if (!date) return null;
  const t = Date.parse(date);
  if (Number.isFinite(t)) return Math.floor((now.getTime() - t) / 86_400_000);
  const rel = date.match(/(\d+)\s*(minute|hour|day|week|month|year)s?\s+ago/i);
  if (!rel) return null;
  const n = Number(rel[1]);
  const per: Record<string, number> = { minute: 0, hour: 0, day: 1, week: 7, month: 30, year: 365 };
  return n * (per[rel[2].toLowerCase()] ?? 0);
}

function shortDate(date: string | null | undefined): string {
  if (!date) return '';
  const t = Date.parse(date);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : date;
}

/**
 * News that names the company: funding and expansion are buying moments. Only articles from the
 * last 12 months count; an article without a date counts as plain news.
 */
export function newsSignals(news: NewsResult[] | undefined, company: { name: string; domain?: string | null }, now = new Date()): NewSignal[] {
  const out: NewSignal[] = [];
  for (const n of news ?? []) {
    const title = (n?.title || '').trim();
    if (!title || !mentions(title, company)) continue;
    const age = ageInDays(n.date, now);
    if (age != null && age > RECENT_DAYS) continue;
    const dated = age != null;
    const src = typeof n.source === 'string' ? n.source : n.source?.name;
    const type: SignalType = dated && isFundingTitle(title) ? 'funding' : dated && EXPANSION.test(title) ? 'expansion' : 'news';
    out.push({
      type,
      text: `${title}${src || n.date ? ` (${[src, shortDate(n.date)].filter(Boolean).join(', ')})` : ''}`.slice(0, 300),
      sourceUrl: n.link ?? null,
      endpoint: 'google_news',
      points: type === 'funding' ? 25 : type === 'expansion' ? 15 : 3,
      dedupeKey: `${type}:${nameKey(title).slice(0, 120)}`,
    });
  }
  return out.slice(0, 5);
}

/** What a website audit found missing. Uses the website-check page facts. */
export function auditIssues(f: PageFacts): string[] {
  const issues: string[] = [];
  if (f.status >= 400) issues.push(`the site answers ${f.status}`);
  if (!f.title) issues.push('no page title');
  if (!f.description) issues.push('no meta description');
  if (!f.viewport) issues.push('not mobile friendly (no viewport)');
  if (!f.h1.length) issues.push('no main heading');
  if (f.words < 150) issues.push(`thin home page (${f.words} words)`);
  if (!f.form && !f.whatsapp && !f.tel.length) issues.push('no contact form, WhatsApp or phone link');
  if (!f.schemaTypes.length) issues.push('no structured data');
  if (f.images > 0 && f.imagesWithoutAlt / f.images > 0.5) issues.push('most images have no alt text');
  return issues;
}

export function websiteSignals(f: PageFacts | null, website: string | null): NewSignal[] {
  if (!website) {
    return [{ type: 'no_website', text: 'No website on its Google Maps listing', sourceUrl: null, endpoint: 'google_maps', points: 15, dedupeKey: 'no_website' }];
  }
  if (!f) return [];
  const issues = auditIssues(f);
  if (issues.length < 2) return [];
  return [
    {
      type: 'weak_website',
      text: `Website audit: ${issues.slice(0, 4).join(', ')}`.slice(0, 300),
      sourceUrl: f.url,
      endpoint: 'scrape',
      points: Math.min(15, issues.length * 4),
      dedupeKey: 'weak_website',
    },
  ];
}

/** Not in the top 10 Google results for the buyer's own search. */
export function searchSignals(serp: SerpResponse | null, query: string, company: { name: string; domain?: string | null }): NewSignal[] {
  const results = serp?.organic_results ?? [];
  if (!results.length) return [];
  const found = results.some((r) => (company.domain && domainOf(r.link) === company.domain) || mentions(`${r.title ?? ''}`, company));
  if (found) return [];
  return [
    {
      type: 'not_in_search',
      text: `Not in Google's top ${results.length} for "${query}"`.slice(0, 300),
      sourceUrl: `https://www.google.com/search?q=${encodeURIComponent(query)}`,
      endpoint: 'google',
      points: 10,
      dedupeKey: `not_in_search:${nameKey(query).slice(0, 120)}`,
    },
  ];
}

/** Not named or cited in Google's AI answer (AI Overview or AI Mode) for the search. */
export function aiAnswerSignals(
  answer: AiAnswer | null,
  query: string,
  company: { name: string; domain?: string | null },
  endpoint: 'google_ai_overview' | 'google_ai_mode',
): NewSignal[] {
  if (!answer) return [];
  const text = JSON.stringify(answer.text_blocks ?? []);
  const refs = answer.references ?? [];
  if (!text.length && !refs.length) return [];
  const cited = refs.some((r) => (company.domain && domainOf(r.link) === company.domain) || mentions(`${r.title ?? ''} ${r.source ?? ''}`, company));
  if (cited || mentions(text, company)) return [];
  const where = endpoint === 'google_ai_mode' ? 'Google AI Mode' : 'Google AI Overview';
  return [
    {
      type: 'not_in_ai_answers',
      text: `Missing from ${where} for "${query}" (${refs.length} sources cited, none theirs)`.slice(0, 300),
      sourceUrl: refs[0]?.link ?? `https://www.google.com/search?q=${encodeURIComponent(query)}`,
      endpoint,
      points: 10,
      dedupeKey: `not_in_ai:${nameKey(query).slice(0, 120)}`,
    },
  ];
}

/** A low Maps rating, and the complaints in its worst recent reviews (no reviewer names kept). */
export function reviewSignals(
  place: { rating: number | null; reviews: number | null; mapsUrl: string | null },
  reviews: MapsReview[] | undefined,
): NewSignal[] {
  const out: NewSignal[] = [];
  if (place.rating != null && place.rating > 0 && place.rating < 4 && (place.reviews ?? 0) >= 5) {
    out.push({
      type: 'low_rating',
      text: `Google rating ${place.rating.toFixed(1)} from ${place.reviews} reviews`,
      sourceUrl: place.mapsUrl,
      endpoint: 'google_maps',
      points: place.rating < 3.5 ? 10 : 6,
      dedupeKey: 'low_rating',
    });
  }
  const bad = (reviews ?? []).filter((r) => typeof r?.rating === 'number' && r.rating <= 2 && (r.snippet || '').trim().length > 20);
  if (bad.length) {
    const quote = bad[0].snippet!.replace(/<br\s*\/?>/gi, ' ').trim().replace(/\s+/g, ' ').slice(0, 160);
    out.push({
      type: 'reviews_pain',
      text: `${bad.length} recent 1–2 star review${bad.length > 1 ? 's' : ''}, e.g. "${quote}${bad[0].snippet!.length > 160 ? '…' : ''}"`,
      sourceUrl: bad[0].link ?? place.mapsUrl,
      endpoint: 'google_maps_reviews',
      points: Math.min(10, 4 + bad.length * 2),
      dedupeKey: 'reviews_pain',
    });
  }
  return out;
}

/** A competitor's unhappy customers: hunt-level insight (0 points; no reviewer names kept). */
export function competitorPainSignals(competitor: string, reviews: MapsReview[] | undefined, mapsUrl: string | null): NewSignal[] {
  return (reviews ?? [])
    .filter((r) => typeof r?.rating === 'number' && r.rating <= 2 && (r.snippet || '').trim().length > 20)
    .slice(0, 5)
    .map((r) => {
      const quote = r.snippet!.replace(/<br\s*\/?>/gi, ' ').trim().replace(/\s+/g, ' ').slice(0, 200);
      return {
        type: 'competitor_pain' as const,
        text: `${competitor}, ${r.rating}★: "${quote}"`.slice(0, 300),
        sourceUrl: r.link ?? mapsUrl,
        endpoint: 'google_maps_reviews',
        points: 0,
        dedupeKey: `competitor_pain:${nameKey(competitor).slice(0, 60)}:${nameKey(quote).slice(0, 100)}`,
      };
    });
}

/** Company size from its LinkedIn profile: small-to-mid teams buy fastest. */
export function profileSignals(p: CompanyProfile | null, profileUrl: string | null): NewSignal[] {
  if (!p?.company_size) return [];
  const m = p.company_size.replace(/,/g, '').match(/(\d+)\s*-\s*(\d+)|(\d+)\+/);
  const low = m ? Number(m[1] ?? m[3]) : NaN;
  const fit = Number.isFinite(low) && low >= 2 && low <= 500;
  return [
    {
      type: 'company_size',
      text: `LinkedIn: ${p.company_size}${p.industry ? `, ${p.industry}` : ''}${p.headquarters ? `, ${p.headquarters}` : ''}`.slice(0, 300),
      sourceUrl: profileUrl,
      endpoint: 'company_profile',
      points: fit ? 5 : 0,
      dedupeKey: 'company_size',
    },
  ];
}

/** "linkedin.com/company/acme-labs/about" → "acme-labs". */
export function linkedinCompanyId(url: string | null | undefined): string | null {
  const m = (url || '').match(/linkedin\.com\/company\/([A-Za-z0-9._%-]+)/i);
  return m ? decodeURIComponent(m[1]).slice(0, 200) : null;
}

/** A decision maker from a LinkedIn search result title: "Priya Shah - Founder - Glow Co | LinkedIn". */
export function personFromLinkedinResult(r: { title?: string; link?: string }): { name: string; title: string | null; url: string } | null {
  if (!r?.link || !/linkedin\.com\/in\//i.test(r.link) || !r.title) return null;
  const parts = r.title.replace(/\s*\|\s*LinkedIn.*$/i, '').split(/\s+[-–—]\s+/);
  const name = (parts[0] || '').trim();
  if (!name || name.length > 80 || /linkedin/i.test(name)) return null;
  return { name, title: (parts[1] || '').trim().slice(0, 200) || null, url: r.link.split('?')[0] };
}

const DECIDER = /\b(founder|co-?founder|owner|ceo|chief|director|managing|md|head|vp|vice president|partner|president|cmo|cto|coo)\b/i;

/** Is this title someone who decides a purchase? */
export function isDecider(title: string | null): boolean {
  return !!title && DECIDER.test(title);
}

/**
 * Is this LinkedIn company profile the same business as the Maps listing? Seen live: a Jaipur
 * brand matched a one-person company in New York by name alone. Same website domain wins; else
 * the profile's headquarters must name a place in the Maps address; with neither known, only an
 * exact name match counts.
 */
export function profileMatches(
  company: { name: string; domain: string | null; address: string | null },
  p: { company_name?: string; website?: string; headquarters?: string } | null,
): boolean {
  if (!p) return false;
  const pd = domainOf(p.website);
  if (pd && company.domain) return pd === company.domain;
  const hq = (p.headquarters || '').toLowerCase();
  const addr = (company.address || '').toLowerCase();
  if (hq && addr) {
    const places = hq.split(/[^a-z\u0900-\u097f]+/).filter((w) => w.length >= 4 && !['india', 'state', 'pradesh', 'city'].includes(w));
    return places.some((w) => addr.includes(w));
  }
  return !!p.company_name && nameKey(p.company_name) === nameKey(company.name);
}
