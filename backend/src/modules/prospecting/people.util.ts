/**
 * AI prospect research, R2 (docs/ai-prospect-research-plan.md): finding the decision makers and
 * the purchase team at an approved company, from its own website and, when that names nobody in
 * a buyer role, a web search. Pure: fetching and AI calls live in research.service.ts.
 */
import { cleanEmail, cleanLinkedinUrl } from './prospecting.util.js';

/** People kept per company: the best role matches. */
export const PEOPLE_PER_COMPANY = 5;
/** Pages read per company besides the home page. */
export const PEOPLE_PAGES = 4;
/** Text sent to the AI per company. */
export const PEOPLE_TEXT_MAX = 14_000;
/** A role match at or above this counts as a buyer; below it the web search is tried. */
export const BUYER_MATCH = 60;

const PAGE_WORDS = /leader|team|management|board|director|people|about|contact|vendor|supplier|procure|purchas|sourcing|partner with us|reach us/;

/** Pages on the same site that name people or buying contacts, most useful first (at most 4). */
export function peopleLinks(html: string, pageUrl: string): string[] {
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return [];
  }
  const host = base.hostname.replace(/^www\./, '');
  const found: Array<{ url: string; rank: number }> = [];
  for (const m of String(html || '').matchAll(/<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const label = `${m[1]} ${m[2].replace(/<[^>]+>/g, ' ')}`.toLowerCase();
    if (!PAGE_WORDS.test(label)) continue;
    let u: URL;
    try {
      u = new URL(m[1], base);
    } catch {
      continue;
    }
    if (!/^https?:$/.test(u.protocol) || u.hostname.replace(/^www\./, '') !== host) continue;
    u.hash = '';
    const s = u.toString();
    if (found.some((f) => f.url === s) || s === base.toString()) continue;
    // Leadership and buying pages first, then contact, then about.
    const rank = /leader|management|board|director|team|people/.test(label) ? 0 : /vendor|supplier|procure|purchas|sourcing/.test(label) ? 1 : /contact|reach/.test(label) ? 2 : 3;
    found.push({ url: s, rank });
  }
  return found
    .sort((a, b) => a.rank - b.rank)
    .slice(0, PEOPLE_PAGES)
    .map((f) => f.url);
}

export const PEOPLE_SCHEMA = {
  type: 'object',
  properties: {
    people: {
      type: 'array',
      description: 'People named on these pages who work at this company, with their job title. Never invent anyone; leave out people without a name.',
      items: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Full name as written' },
          title: { type: 'string', description: 'Job title as written (empty when none)' },
          email: { type: 'string', description: 'Their own email if the page gives it, else empty' },
          linkedin: { type: 'string', description: 'Their LinkedIn profile link if the page gives it, else empty' },
        },
        required: ['name', 'title', 'email', 'linkedin'],
      },
    },
    purchaseEmail: { type: 'string', description: 'The address for purchase / procurement / vendor / supplier matters if the pages give one, else empty' },
    generalEmail: { type: 'string', description: 'The general contact address (info@, contact@…) if given, else empty' },
    phone: { type: 'string', description: "The company's main phone number as written on the pages (the purchase department's if given), else empty" },
  },
  required: ['people', 'purchaseEmail', 'generalEmail', 'phone'],
};

export const PEOPLE_SYSTEM =
  'You read pages of one company\'s own website and list the people it names and the email addresses it gives. Only what is written on the pages; never guess names or addresses.';

export function peoplePrompt(company: { name: string; domain: string | null }, pages: Array<{ url: string; text: string }>): string {
  let budget = PEOPLE_TEXT_MAX;
  const parts: string[] = [];
  for (const p of pages) {
    if (budget <= 0) break;
    const t = p.text.slice(0, budget);
    budget -= t.length;
    parts.push(`--- ${p.url}\n${t}`);
  }
  return `Company: ${company.name}${company.domain ? ` (${company.domain})` : ''}\n\nPages:\n${parts.join('\n\n')}`;
}

/** A web search for the buyers when the site names none. Gemini answers JSON in text (no JSON mode with search). */
export function buyerSearchPrompt(company: { name: string; domain: string | null; city: string | null; country: string | null }, buyerTitles: string[]): string {
  return [
    `Who at ${company.name}${company.domain ? ` (${company.domain})` : ''}${company.city ? `, ${company.city}` : ''}${company.country ? `, ${company.country}` : ''} holds one of these roles: ${buyerTitles.slice(0, 8).join(', ') || 'head of purchase, procurement manager'}?`,
    'Search the web. Only people named on real pages as working at this company now; never invent anyone.',
    'Answer with JSON only, no other text: an array (at most 5) of {"name": string, "title": string, "source_url": string (the page that names them)}. An empty array when you find nobody.',
  ].join('\n');
}

const STOP = new Set(['of', 'and', 'the', 'for', '&', '-', 'at', 'in', 'head', 'senior', 'sr', 'jr', 'deputy', 'assistant', 'asst']);
const words = (s: string) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w === 'purchasing' ? 'purchase' : w === 'procurements' ? 'procurement' : w.replace(/s$/, '')));

/** Purchase and procurement mean the same buyer here. */
const SAME: Record<string, string> = { purchase: 'buy', procurement: 'buy', sourcing: 'buy', buyer: 'buy', vp: 'vice', ceo: 'chief', cxo: 'chief' };
const norm = (w: string) => SAME[w] || w;

/**
 * How well a title matches the buyer titles, 0–100: the share of a buyer title's words found in it
 * (best buyer title wins). Owners and directors of a company always count a little.
 */
export function roleMatch(title: string | null | undefined, buyerTitles: string[]): number {
  const t = new Set(words(title || '').map(norm));
  if (!t.size) return 0;
  let best = 0;
  for (const b of buyerTitles) {
    const bw = [...new Set(words(b).map(norm))];
    if (!bw.length) continue;
    const hit = bw.filter((w) => t.has(w)).length / bw.length;
    best = Math.max(best, Math.round(hit * 100));
  }
  if (best < 40 && [...t].some((w) => ['owner', 'founder', 'director', 'md', 'chief', 'president', 'partner'].includes(w))) best = 40;
  return best;
}

export interface FoundPerson {
  name: string;
  title: string | null;
  email: string | null;
  profileUrl: string | null;
  sourceUrl: string | null;
}

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const REAL_NAME = /^[\p{L}][\p{L}.'\- ]{1,80}$/u;
/** Words that make a "name" a team, a department or a company, not a person. */
const NOT_A_PERSON = /\b(team|department|dept|office|desk|cell|division|sales|support|contact|admin|company|limited|ltd|pvt|llp|group|us)\b/i;

/** People from the AI (site reading or search): real-looking names only, one per name. */
export function cleanPeople(raw: unknown, defaultSource: string | null): FoundPerson[] {
  const out: FoundPerson[] = [];
  for (const r of Array.isArray(raw) ? raw : []) {
    if (!r || typeof r !== 'object') continue;
    const x = r as Record<string, unknown>;
    const name = clean(x.name, 200);
    if (!REAL_NAME.test(name) || name.split(' ').length > 6 || NOT_A_PERSON.test(name)) continue;
    if (out.some((o) => o.name.toLowerCase() === name.toLowerCase())) continue;
    const src = clean(x.source_url ?? x.sourceUrl, 600);
    out.push({
      name,
      title: clean(x.title, 300) || null,
      email: cleanEmail(x.email),
      profileUrl: cleanLinkedinUrl(x.linkedin ?? x.profileUrl) ?? cleanLinkedinUrl(src),
      sourceUrl: /^https?:\/\//.test(src) ? src : defaultSource,
    });
  }
  return out;
}

/** The array in a search answer (code fences and text around it are ignored). */
export function parseJsonArray(answer: string): unknown[] {
  const s = String(answer || '').replace(/```(?:json)?/gi, '');
  const start = s.indexOf('[');
  const end = s.lastIndexOf(']');
  if (start < 0 || end <= start) return [];
  try {
    const v = JSON.parse(s.slice(start, end + 1));
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** One row per person per company in a list. */
export function personRef(companyId: string, name: string): string {
  return `co:${companyId.slice(0, 8)}:${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`.slice(0, 64);
}

/** The company's purchase team as one contact of its own (its purchase@ / procurement@ address). */
export const TEAM_NAME = 'Purchase team';
export const TEAM_TITLE = 'Purchase / procurement';

export function teamRef(companyId: string): string {
  return `team:${companyId}`;
}

export function isTeamRef(ref: string | null | undefined): boolean {
  return !!ref && ref.startsWith('team:');
}

/** A phone number as written, when it has 7–15 digits; otherwise null. */
export function cleanPhone(v: unknown): string | null {
  const s = (typeof v === 'string' ? v : '').replace(/^tel:/i, '').replace(/[^\d+()\-.\s]/g, '').replace(/\s+/g, ' ').trim();
  const digits = s.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return null;
  return s.slice(0, 40);
}

/** Numbers from tel: links on a page (the most reliable place a site gives its phone). */
export function telLinks(html: string): string[] {
  const out: string[] = [];
  for (const m of (html || '').matchAll(/href\s*=\s*["']tel:([^"']+)["']/gi)) {
    let raw = m[1];
    try {
      raw = decodeURIComponent(raw);
    } catch {
      /* keep as written */
    }
    const p = cleanPhone(raw);
    if (p && !out.includes(p)) out.push(p);
  }
  return out;
}
