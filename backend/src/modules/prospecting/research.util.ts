/**
 * AI prospect research, R1 (docs/ai-prospect-research-plan.md): the target profile, the web
 * searches that find companies, and reading the AI's answer. Pure.
 */
import type { ResearchBrief } from '../../core/database/schema/prospecting.js';
import { companyTokens } from './email-finder.util.js';
import { cleanDomain } from './prospecting.util.js';

export const RESEARCH_DEFAULT_COMPANIES = 30;
export const RESEARCH_MAX_COMPANIES = 100;
/** Companies asked for in one search step. */
export const RESEARCH_PER_QUERY = 10;
/** Search steps at most per list (city × industry pairs). */
export const RESEARCH_MAX_QUERIES = 20;
export const GOAL_MAX = 2000;

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const list = (v: unknown, maxItems = 12, maxLen = 120): string[] => {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\n,;]+/) : [];
  const out: string[] = [];
  for (const item of raw) {
    const s = text(item, maxLen);
    if (s && !out.some((o) => o.toLowerCase() === s.toLowerCase())) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
};

/** The brief as given (by the AI or edited by the owner), kept to sane sizes. */
export function cleanBrief(raw: unknown): ResearchBrief {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  return {
    goal: text(r.goal, GOAL_MAX),
    country: text(r.country, 80) || 'India',
    industries: list(r.industries),
    companyTypes: list(r.companyTypes),
    companySize: text(r.companySize, 120),
    cities: list(r.cities, 15, 80),
    buyerTitles: list(r.buyerTitles, 12, 100),
    keywords: list(r.keywords, 15, 80),
    exclude: list(r.exclude, 15, 120),
  };
}

export const TARGET_SCHEMA = {
  type: 'object',
  properties: {
    country: { type: 'string', description: 'The country the buyers are in.' },
    industries: { type: 'array', items: { type: 'string' }, description: '3-8 industries whose companies would buy this, most likely first.' },
    companyTypes: { type: 'array', items: { type: 'string' }, description: 'Kinds of company (e.g. manufacturer, EPC contractor, hospital chain, distributor).' },
    companySize: { type: 'string', description: 'Size that fits, e.g. "100-5000 staff" or "mid-size and large".' },
    cities: { type: 'array', items: { type: 'string' }, description: 'Up to 8 cities or industrial regions in that country where such buyers cluster.' },
    buyerTitles: { type: 'array', items: { type: 'string' }, description: 'Job titles of the people who decide or buy this, e.g. Head of Procurement, Purchase Manager, VP Operations, Plant Head.' },
    keywords: { type: 'array', items: { type: 'string' }, description: 'Words that show a company needs this.' },
    exclude: { type: 'array', items: { type: 'string' }, description: 'Who to leave out: competitors, resellers of the same product, too small.' },
  },
  required: ['country', 'industries', 'companyTypes', 'companySize', 'cities', 'buyerTitles', 'keywords', 'exclude'],
};

export const TARGET_SYSTEM =
  'You are a B2B sales researcher. From what a seller offers and wants, describe the companies that would buy it and the people there who decide. Be concrete and realistic for the target country. Answer in English.';

export function targetPrompt(goal: string, seller: { name?: string | null; industry?: string | null; description?: string | null; products?: string[] }): string {
  return [
    `What the seller wants: ${goal}`,
    seller.name ? `Seller: ${seller.name}${seller.industry ? ` (${seller.industry})` : ''}` : '',
    seller.description ? `About the seller: ${seller.description.slice(0, 1200)}` : '',
    seller.products?.length ? `Some of their products: ${seller.products.slice(0, 15).join('; ')}` : '',
    'Describe the target buyers.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** The search steps: one per city × industry (country-wide when no city), at most 20. */
export function discoveryQueries(brief: ResearchBrief): Array<{ industry: string; place: string }> {
  const industries = brief.industries.length ? brief.industries : brief.companyTypes.length ? brief.companyTypes : ['companies'];
  const places = brief.cities.length ? brief.cities : [brief.country];
  const out: Array<{ industry: string; place: string }> = [];
  // Industry first, so the most likely industries are searched in every city before the next one.
  for (const industry of industries) for (const place of places) out.push({ industry, place });
  return out.slice(0, RESEARCH_MAX_QUERIES);
}

/** One grounded search step. Gemini cannot use JSON mode with search, so the prompt asks for it. */
export function discoveryPrompt(brief: ResearchBrief, q: { industry: string; place: string }, known: string[]): string {
  return [
    `Find up to ${RESEARCH_PER_QUERY} real companies in ${q.place}${q.place === brief.country ? '' : `, ${brief.country}`} in "${q.industry}" that would buy this:`,
    brief.goal,
    brief.companyTypes.length ? `Kinds of company: ${brief.companyTypes.join(', ')}.` : '',
    brief.companySize ? `Size: ${brief.companySize}.` : '',
    brief.keywords.length ? `Signs of need: ${brief.keywords.join(', ')}.` : '',
    brief.exclude.length ? `Leave out: ${brief.exclude.join(', ')}.` : '',
    known.length ? `Already found (do not repeat): ${known.slice(0, 60).join('; ')}.` : '',
    'Search the web. Only companies you found on real web pages; never invent one.',
    'Answer with JSON only, no other text: an array of objects',
    '{"name": string, "website": string (domain), "city": string, "industry": string, "fit": number 0-100, "reason": string (one sentence: why they would buy, from what you found)}.',
  ]
    .filter(Boolean)
    .join('\n');
}

export interface FoundCompany {
  name: string;
  nameKey: string;
  domain: string | null;
  city: string | null;
  industry: string | null;
  fitScore: number;
  fitReason: string | null;
}

/** The company list in the AI's answer (code fences and text around it are ignored). */
export function parseCompanies(answer: string): FoundCompany[] {
  const s = String(answer || '').replace(/```(?:json)?/gi, '');
  const start = s.indexOf('[');
  const end = s.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(s.slice(start, end + 1));
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: FoundCompany[] = [];
  for (const item of raw.slice(0, RESEARCH_PER_QUERY * 2)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const name = text(r.name, 300);
    const nameKey = companyKey(name);
    if (!name || !nameKey || out.some((o) => o.nameKey === nameKey)) continue;
    const fit = Math.round(Number(r.fit ?? r.fitScore ?? r.score));
    out.push({
      name,
      nameKey,
      domain: cleanDomain(r.website ?? r.domain ?? r.url),
      city: text(r.city, 120) || null,
      industry: text(r.industry, 200) || null,
      fitScore: Number.isFinite(fit) ? Math.min(100, Math.max(0, fit)) : 50,
      fitReason: text(r.reason, 600) || null,
    });
  }
  return out;
}

/** One row per company: lower-case name without legal words ("ABC Pvt. Ltd." = "abc"). */
export function companyKey(name: string): string {
  return companyTokens(name).join(' ').slice(0, 300);
}

/** The search's sources that are about this company: its own site, or pages naming it (at most 4). */
export function evidenceFor(c: { name: string; domain: string | null }, sources: Array<{ title: string; url: string }>) {
  const words = companyTokens(c.name).filter((w) => w.length >= 4);
  const hits = sources.filter((s) => {
    const host = (() => {
      try {
        return new URL(s.url).hostname.replace(/^www\./, '');
      } catch {
        return '';
      }
    })();
    if (c.domain && host.endsWith(c.domain)) return true;
    const t = s.title.toLowerCase();
    return words.length > 0 && words.every((w) => t.includes(w));
  });
  const own = c.domain ? [{ title: c.domain, url: `https://${c.domain}/` }] : [];
  const seen = new Set<string>();
  return [...own, ...hits].filter((e) => !seen.has(e.url) && !!seen.add(e.url)).slice(0, 4);
}
