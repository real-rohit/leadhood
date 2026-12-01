import type {
  AiAnswerSource,
  AiQuestionSource,
} from '../../core/database/schema/sites.js';

/**
 * G12.4: how often AI answers name the business. Pure helpers: the prompt that asks a question
 * the way a customer would, reading the answer (was the business named, where, was its website
 * cited, who else was named, which sites were cited) and suggesting questions to track.
 */

/** Most questions a business tracks; each is asked once a week. */
export const MAX_AI_QUESTIONS = 20;

const BUSINESSES_LINE = /^\s*\**\s*BUSINESSES\s*\**\s*:\s*(.*)$/im;

/**
 * The question as a customer would ask it. The business is never named, so the answer is the
 * one a real customer gets. The last line lists the businesses named, for counting.
 */
export function aiQuestionPrompt(question: string): string {
  return [
    question.trim(),
    '',
    'Answer as you would for a customer in India who asked this, using what you find on the web. Name specific businesses, shops, makers or brands where that helps them decide.',
    'After the answer, write one last line that starts with "BUSINESSES:" and lists the businesses, shops or brands you named, in the order you named them, separated by " | ". Write "BUSINESSES: none" if you named none.',
  ].join('\n');
}

/** The answer text and the businesses listed on its last line. */
export function parseAiAnswer(text: string): {
  answer: string;
  businesses: string[];
} {
  const m = text.match(BUSINESSES_LINE);
  if (!m) return { answer: text.trim(), businesses: [] };
  const answer = text.replace(BUSINESSES_LINE, '').trim();
  const list = m[1].trim();
  if (!list || /^none\.?$/i.test(list)) return { answer, businesses: [] };
  const seen = new Set<string>();
  const businesses = list
    .split(/\s*\|\s*|\s*;\s*/)
    .map((b) => b.replace(/[*_`"]/g, '').trim())
    .filter((b) => b && b.length <= 120)
    .filter((b) => {
      const key = normalizeName(b);
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, 20);
  return { answer, businesses };
}

const COMPANY_WORDS =
  /\b(private|pvt|limited|ltd|llp|inc|co|company|corporation|corp|enterprises?|industries|group|the|and)\b/g;

/** A business name for comparing: lower case, no company words or punctuation. */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(COMPANY_WORDS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A site's domain without www (null when it isn't one). */
export function cleanHost(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim().toLowerCase();
  let host = v;
  try {
    host = new URL(/^https?:\/\//.test(v) ? v : `https://${v}`).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, '');
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host) ? host : null;
}

/**
 * The domain of a cited page. Gemini's links go through a Google redirect, and its titles are
 * the cited site's domain, so the title is tried first, then the link.
 */
export function sourceDomain(title: string, url: string): string {
  const fromTitle = /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(title.trim())
    ? cleanHost(title)
    : null;
  if (fromTitle) return fromTitle;
  const fromUrl = cleanHost(url);
  return fromUrl &&
    !/(^|\.)(vertexaisearch\.cloud\.google\.com|google\.com)$/.test(fromUrl)
    ? fromUrl
    : title.trim().toLowerCase().slice(0, 120) || 'unknown';
}

const sameSite = (domain: string, host: string) =>
  domain === host || domain.endsWith(`.${host}`) || host.endsWith(`.${domain}`);

export interface Ours {
  /** The business's names (company name, site name). */
  names: string[];
  /** The business's website hosts (Leadhood address, own domain, connected website). */
  hosts: string[];
}

export interface AnswerRead {
  mentioned: boolean;
  /** 1 = named first among the businesses; null = not in the list. */
  rank: number | null;
  cited: boolean;
  competitors: string[];
  sources: AiAnswerSource[];
}

function isOurs(candidate: string, ours: Ours): boolean {
  const c = normalizeName(candidate);
  if (!c) return false;
  if (ours.hosts.some((h) => candidate.toLowerCase().includes(h))) return true;
  return ours.names.some((n) => {
    const name = normalizeName(n);
    if (name.length < 3) return false;
    return (
      c === name ||
      (name.length >= 5 &&
        (c.includes(name) || (c.length >= 5 && name.includes(c))))
    );
  });
}

/** What one AI answer says about the business. */
export function readAnswer(
  parsed: { answer: string; businesses: string[] },
  sources: { title: string; url: string }[],
  ours: Ours,
): AnswerRead {
  const index = parsed.businesses.findIndex((b) => isOurs(b, ours));
  const text = ` ${normalizeName(parsed.answer)} `;
  const lowerAnswer = parsed.answer.toLowerCase();
  const inText =
    ours.names.some((n) => {
      const name = normalizeName(n);
      return name.length >= 4 && text.includes(` ${name} `);
    }) || ours.hosts.some((h) => lowerAnswer.includes(h));
  const cleanSources = sources.map((s) => ({
    title: s.title.slice(0, 160),
    url: s.url,
    domain: sourceDomain(s.title, s.url),
  }));
  return {
    mentioned: index >= 0 || inText,
    rank: index >= 0 ? index + 1 : null,
    cited: cleanSources.some((s) =>
      ours.hosts.some((h) => sameSite(s.domain, h)),
    ),
    competitors: parsed.businesses.filter((b) => !isOurs(b, ours)).slice(0, 10),
    sources: cleanSources,
  };
}

// ---------------------------------------------------------------- suggestions

const STATES = new Set([
  'india',
  'rajasthan',
  'gujarat',
  'maharashtra',
  'karnataka',
  'tamil nadu',
  'kerala',
  'telangana',
  'andhra pradesh',
  'uttar pradesh',
  'madhya pradesh',
  'delhi',
  'new delhi',
  'haryana',
  'punjab',
  'west bengal',
  'bihar',
  'odisha',
  'goa',
  'assam',
  'jharkhand',
  'chhattisgarh',
  'uttarakhand',
  'himachal pradesh',
  'jammu and kashmir',
]);

/** The city in a postal address ("12 MI Road, Jaipur, Rajasthan 302001" → "Jaipur"). */
export function cityFromAddress(
  address: string | null | undefined,
): string | null {
  if (!address) return null;
  const parts = address
    .split(/[,\n]/)
    .map((p) =>
      p
        .replace(/\b\d{6}\b/g, '')
        .replace(/[\s\-–]+$/, '')
        .trim(),
    )
    .filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (/\d/.test(p) || STATES.has(p.toLowerCase())) continue;
    if (/^[\p{L} .'-]{3,40}$/u.test(p)) return p;
  }
  return null;
}

export interface Suggestion {
  question: string;
  source: AiQuestionSource;
}

/**
 * Questions worth tracking, without the business's own name (people asking an AI for a
 * recommendation don't know it yet): Google searches the site shows up for, what customers ask
 * on WhatsApp and Instagram, and the usual "best … in <city>" questions for the trade.
 */
export function suggestQuestions(input: {
  businessNames: string[];
  industry: string | null;
  cities: string[];
  products: string[];
  searches: string[];
  inbox: string[];
  existing: string[];
  limit?: number;
}): Suggestion[] {
  const have = new Set(input.existing.map((q) => q.trim().toLowerCase()));
  const brand = input.businessNames
    .map(normalizeName)
    .filter((n) => n.length >= 4);
  const out: Suggestion[] = [];
  const add = (question: string, source: AiQuestionSource) => {
    const q = question.replace(/\s+/g, ' ').trim().slice(0, 300);
    if (q.length < 8 || have.has(q.toLowerCase())) return;
    const norm = ` ${normalizeName(q)} `;
    if (brand.some((b) => norm.includes(` ${b} `))) return; // already names the business
    have.add(q.toLowerCase());
    out.push({ question: q, source });
  };
  const city = input.cities[0] ?? null;
  const trade = (input.industry || '').trim().toLowerCase();
  if (trade && city) add(`Best ${trade} supplier in ${city}`, 'suggested');
  for (const product of input.products.slice(0, 3)) {
    if (city) add(`Where to buy ${product} in ${city}`, 'suggested');
    add(`${product} price in India`, 'suggested');
  }
  for (const s of input.searches.slice(0, 8)) add(s, 'search');
  for (const q of input.inbox.slice(0, 6)) add(q, 'inbox');
  for (const other of input.cities.slice(1, 3))
    if (trade) add(`Best ${trade} supplier in ${other}`, 'suggested');
  return out.slice(0, input.limit ?? 12);
}
